import { AlertDialog as BAlert } from "@base-ui/react/alert-dialog";
import { ContextMenu as BContextMenu } from "@base-ui/react/context-menu";
import { Dialog as BDialog } from "@base-ui/react/dialog";
import { Drawer as BDrawer } from "@base-ui/react/drawer";
import { Menu as BMenu } from "@base-ui/react/menu";
import { Toast as BToast } from "@base-ui/react/toast";
import { ArrowLeft, Check, X } from "lucide-react";
import {
  createContext,
  type FocusEvent,
  isValidElement,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useIsWide } from "../lib/engine";
import { describeError } from "../lib/errors";
import type { GuidePage } from "../lib/guidePages";
import { isSyncOn } from "../lib/sync";
import { dimPage } from "../lib/theme";
import { Button, cx, IconButton } from "./controls";
import { Guide } from "./Guide";
import { Glass } from "./glass";
import { SlidingPill } from "./motion";

/** Asked wherever something typed would be lost. */
export const LOSE_CHANGES = {
  title: "Discard your changes?",
  text: "What you wrote here isn't saved.",
  yes: "Discard changes",
  no: "Keep editing",
  isDanger: true,
} as const;

/** What was typed into the fields of a sheet since it opened. */
function useTyped() {
  const before = useRef(new Map<HTMLInputElement | HTMLTextAreaElement, string>());
  const forget = useCallback(() => before.current.clear(), []);
  const keeps = useRef(false);
  return {
    keeps,
    onFocusCapture: ({ target }: FocusEvent) => {
      const isField =
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLInputElement &&
          ["text", "url", "password", "number", "email"].includes(target.type));
      if (isField && !before.current.has(target)) before.current.set(target, target.value);
    },
    hasTyped: () =>
      keeps.current ||
      [...before.current].some(([field, value]) => field.isConnected && field.value !== value),
    forget,
  };
}

type Page = {
  /** As its Back button, so it asks when typed text would be lost. */
  close: () => void;
  /** Without asking, as the whole sheet closes. */
  drop: () => void;
  isStuck: () => boolean;
  losesText: () => boolean;
};
/** The sheet that something opens from. Another sheet shows as a page inside it. */
const SheetHost = createContext<{
  element: HTMLElement | null;
  add: (page: Page) => () => void;
} | null>(null);

const SheetLeave = createContext<() => void>(() => {});
const SheetKeeps = createContext<RefObject<boolean> | null>(null);

/** Tells the sheet that a form in it still holds typed text whose fields aren't on screen. */
export function useKeepsText(keeps: boolean): void {
  const holder = useContext(SheetKeeps);
  useEffect(() => {
    if (!holder || !keeps) return;
    holder.current = true;
    return () => {
      holder.current = false;
    };
  }, [holder, keeps]);
}

/** The Cancel button of a sheet. Like every other way out, it asks when typed text would be lost. */
export function CancelButton({
  size,
  disabled,
  children = "Cancel",
}: {
  size?: "sm";
  disabled?: boolean;
  children?: ReactNode;
}) {
  const leave = useContext(SheetLeave);
  return (
    <Button look="quiet" size={size} disabled={disabled} onClick={leave}>
      {children}
    </Button>
  );
}

/**
 * The latest value from while something was open. What it shows often goes the moment it is told to
 * close, and it would empty and change size on its way out.
 */
export function useWhileOpen<T>(isOpen: boolean, value: T): T {
  const kept = useRef(value);
  if (isOpen) kept.current = value;
  return kept.current;
}

/** Set while a sheet that is only drawn when it is open leaves the screen. */
const SheetLeaving = createContext<(() => void) | null>(null);

/**
 * For a sheet that starts afresh each time, so it is only drawn while it is open. Keeps it until it
 * has slid away.
 */
export function SheetPresence({ children }: { children: ReactNode }) {
  const isHere = Boolean(children);
  const kept = useWhileOpen(isHere, children);
  const [state, setState] = useState({ isHere, isGone: !isHere, opened: 0 });
  if (state.isHere !== isHere) {
    setState({ isHere, isGone: false, opened: state.opened + Number(isHere) });
  }
  const gone = useCallback(
    () => setState((now) => (now.isHere ? now : { ...now, isGone: true })),
    [],
  );
  if (!isHere && state.isGone) return null;
  return (
    <SheetLeaving key={state.opened} value={isHere ? null : gone}>
      {kept}
    </SheetLeaving>
  );
}

type SheetProps = {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  /** The page of the online guide about this. */
  guide?: GuidePage;
  side?: boolean;
  isWide?: boolean;
  isTall?: boolean;
  /** False while something has to finish: no close button, swipe, backdrop tap or Escape. */
  isDismissible?: boolean;
  /** Has the keyboard's focus when it opens on a wide window, instead of the close button. */
  firstFocus?: RefObject<HTMLElement | null>;
  /** Holds text that isn't kept until it is saved, so closing it by accident asks first. */
  asksFirst?: boolean;
  /** Something other than text was changed too, such as a color. */
  isChanged?: boolean;
  footer?: ReactNode;
  children?: ReactNode;
};

export function Sheet(props: SheetProps) {
  return useContext(SheetHost) ? <SheetPage {...props} /> : <RootSheet {...props} />;
}

/** A sheet opened from a sheet: a page in its place, with a way back. */
function SheetPage({
  isOpen,
  onClose,
  title,
  description,
  guide,
  isDismissible = true,
  firstFocus,
  asksFirst = false,
  isChanged = false,
  footer,
  children,
}: SheetProps) {
  const host = useContext(SheetHost);
  const { confirm } = useFeedback();
  const titleId = useId();
  const back = useRef<HTMLButtonElement>(null);
  const { hasTyped, keeps, forget, onFocusCapture } = useTyped();
  const losesText = () => asksFirst && (isChanged || hasTyped());
  const leave = () => {
    if (!isDismissible) return;
    if (!losesText()) return onClose();
    void confirm(LOSE_CHANGES).then((yes) => yes && onClose());
  };
  const page: Page = { close: leave, drop: onClose, isStuck: () => !isDismissible, losesText };
  const latest = useRef(page);
  latest.current = page;
  const section = useRef<HTMLElement>(null);
  // Read before its fields are there, because one of them may take the focus.
  const opener = useRef<Element>(null);
  if (!isOpen) opener.current = null;
  else opener.current ??= document.activeElement;
  const add = host?.add;
  useEffect(() => {
    if (!isOpen || !add) return;
    const before = opener.current;
    const remove = add({
      close: () => latest.current.close(),
      drop: () => latest.current.drop(),
      isStuck: () => latest.current.isStuck(),
      losesText: () => latest.current.losesText(),
    });
    if (!section.current?.contains(document.activeElement))
      (firstFocus?.current ?? back.current)?.focus({ preventScroll: true });
    return () => {
      forget();
      remove();
      // The page below shows again only after this one is gone.
      requestAnimationFrame(() => {
        if (before instanceof HTMLElement && before.isConnected)
          before.focus({ preventScroll: true });
      });
    };
  }, [isOpen, add, firstFocus, forget]);
  const leaving = useContext(SheetLeaving);
  useEffect(() => leaving?.(), [leaving]);
  if (!isOpen || leaving || !host?.element) return null;
  return createPortal(
    <SheetLeave value={leave}>
      <SheetKeeps value={keeps}>
        <section
          ref={section}
          aria-labelledby={titleId}
          data-sheet-page
          onFocusCapture={onFocusCapture}
          className="inn-sheet-page flex min-h-0 flex-1 flex-col"
        >
          <header className="flex items-center gap-1.5 py-2 pr-4 pl-2 md:border-b md:border-hairline md:py-3">
            {isDismissible && (
              <IconButton ref={back} label="Back" size="sm" onClick={leave}>
                <ArrowLeft />
              </IconButton>
            )}
            <h2 id={titleId} className={SHEET_TITLE}>
              {title}
            </h2>
            {guide && <Guide page={guide} about={title} />}
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-6 touch:px-5 md:px-6 md:py-4">
            {description && <p className="mb-4 text-sm text-muted">{description}</p>}
            {children}
          </div>
          {footer && (
            <footer className="flex flex-wrap justify-end gap-2 border-t border-hairline p-3.5 touch:border-0 touch:p-4 touch:[&>button]:min-h-12 touch:max-md:[&>button]:flex-1">
              {footer}
            </footer>
          )}
        </section>
      </SheetKeeps>
    </SheetLeave>,
    host.element,
  );
}

const SHEET_TITLE =
  "min-w-0 flex-1 text-base leading-snug font-semibold tracking-tight text-pretty wrap-anywhere";

/**
 * Responsive surface: swipe-to-dismiss bottom drawer on phones (with Android virtual keyboard
 * awareness via Base UI Drawer), centered modal or right drawer on wide windows.
 */
function RootSheet({
  isOpen: wantsOpen,
  onClose,
  side = false,
  isWide: wideModal = false,
  isTall = false,
  isDismissible = true,
  firstFocus,
  asksFirst = false,
  isChanged = false,
  ...contents
}: SheetProps) {
  const leaving = useContext(SheetLeaving);
  const isOpen = wantsOpen && !leaving;
  const { title, description, guide, footer, children } = useWhileOpen(isOpen, contents);
  const isDesktop = useIsWide();
  // A sheet that mounts already open would otherwise skip its entry animation.
  const [isMounted, setIsMounted] = useState(false);
  useEffect(() => setIsMounted(true), []);
  const open = isOpen && isMounted;
  useEffect(() => (open ? dimPage() : undefined), [open]);

  const feedback = useContext(FeedbackContext);
  const { hasTyped, keeps, forget, onFocusCapture } = useTyped();
  useEffect(() => {
    if (!open) forget();
  }, [open, forget]);
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [pages, setPages] = useState<readonly Page[]>([]);
  const add = useCallback((page: Page) => {
    setPages((all) => [...all, page]);
    return () => setPages((all) => all.filter((one) => one !== page));
  }, []);
  const host = useMemo(() => ({ element, add }), [element, add]);
  const isAsking = useRef(false);
  const leave = (reason: string) => {
    if (!isDismissible || isAsking.current) return;
    const page = pages.at(-1);
    if (page && reason === "escape-key") return page.close();
    if (pages.some((one) => one.isStuck())) return;
    const close = () => {
      for (const one of pages.toReversed()) one.drop();
      onClose();
    };
    const losesText =
      (asksFirst && (isChanged || hasTyped())) || pages.some((one) => one.losesText());
    if (!losesText || !feedback) return close();
    isAsking.current = true;
    void feedback.confirm(LOSE_CHANGES).then((yes) => {
      isAsking.current = false;
      if (yes) close();
    });
  };
  const cancel = () => leave("close-press");
  // Hidden rather than gone, so it is as it was when the page over it closes.
  const main = pages.length > 0 ? "hidden" : "contents";

  if (!isDesktop) {
    return (
      <BDrawer.Root
        open={open}
        onOpenChange={(open, details) => !open && leave(details.reason)}
        onOpenChangeComplete={(open) => !open && leaving?.()}
        swipeDirection="down"
      >
        <BDrawer.VirtualKeyboardProvider>
          <BDrawer.Portal>
            <BDrawer.Backdrop className="inn-backdrop fixed inset-0 z-40 bg-scrim" />
            <BDrawer.Viewport className="fixed inset-0 z-40 flex items-end">
              <BDrawer.Popup
                render={
                  <Glass
                    isPanel
                    plain="rounded-t-sheet border-t border-hairline bg-card shadow-[var(--shadow-float)]"
                  />
                }
                className={cx(
                  "inn-drawer-popup flex w-full flex-col pb-[env(safe-area-inset-bottom)] outline-none",
                  isTall
                    ? "h-[92dvh]"
                    : "max-h-[90dvh] touch:mx-2 touch:mb-[var(--inn-sheet-gap)] touch:w-[calc(100%-1rem)] touch:rounded-sheet touch:border touch:pb-0",
                )}
                onFocusCapture={onFocusCapture}
                onTouchStartCapture={(event) => {
                  event.currentTarget.dataset.held = "";
                }}
              >
                <SheetLeave value={cancel}>
                  <SheetKeeps value={keeps}>
                    <SheetHost value={host}>
                      <SheetLeaving value={null}>
                        <div className="flex justify-center pt-2.5 pb-1" aria-hidden>
                          {isDismissible && (
                            <span className="h-1 w-9 rounded-full bg-line touch:h-1.25 touch:bg-text/20" />
                          )}
                        </div>
                        <div className={main}>
                          <header className="flex items-center gap-2 py-1 pr-2 pl-4 touch:pr-3 touch:pl-5">
                            <BDrawer.Title className={SHEET_TITLE}>{title}</BDrawer.Title>
                            {guide && <Guide page={guide} about={title} />}
                            {isDismissible && (
                              <BDrawer.Close
                                render={
                                  <IconButton label="Close" size="sm">
                                    <X />
                                  </IconButton>
                                }
                              />
                            )}
                          </header>
                          <BDrawer.Content className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-6 touch:px-5">
                            {description && (
                              <BDrawer.Description className="mb-4 text-sm text-muted">
                                {description}
                              </BDrawer.Description>
                            )}
                            {children}
                          </BDrawer.Content>
                          {footer && (
                            <footer className="flex flex-wrap justify-end gap-2 border-t border-hairline px-4 py-3 touch:border-0 touch:px-4 touch:pb-4 touch:[&>button]:min-h-12 touch:[&>button]:flex-1">
                              {footer}
                            </footer>
                          )}
                        </div>
                        <div ref={setElement} className="contents" />
                      </SheetLeaving>
                    </SheetHost>
                  </SheetKeeps>
                </SheetLeave>
              </BDrawer.Popup>
            </BDrawer.Viewport>
          </BDrawer.Portal>
        </BDrawer.VirtualKeyboardProvider>
      </BDrawer.Root>
    );
  }

  return (
    <BDialog.Root
      open={open}
      onOpenChange={(next, details) => !next && leave(details.reason)}
      onOpenChangeComplete={(next) => !next && leaving?.()}
    >
      <BDialog.Portal>
        <BDialog.Backdrop className="inn-backdrop fixed inset-0 z-40 bg-scrim" />
        <BDialog.Popup
          initialFocus={firstFocus}
          render={
            <Glass isPanel plain="border border-hairline bg-card shadow-[var(--shadow-float)]" />
          }
          className={cx(
            "fixed z-40 flex flex-col outline-none",
            side ? "inn-dialog-side" : "inn-dialog",
            side
              ? "inset-y-0 right-0 w-[24rem] rounded-none border-y-0 border-r-0"
              : cx(
                  "top-1/2 left-1/2 max-h-[85dvh] w-[calc(100vw-3rem)] -translate-x-1/2 -translate-y-1/2 rounded-sheet",
                  wideModal ? "max-w-3xl" : "max-w-lg",
                ),
          )}
          onFocusCapture={onFocusCapture}
        >
          <SheetLeave value={cancel}>
            <SheetKeeps value={keeps}>
              <SheetHost value={host}>
                <SheetLeaving value={null}>
                  <div className={main}>
                    <header className="flex items-center gap-2 border-b border-hairline py-3 pr-3 pl-6">
                      <BDialog.Title className={SHEET_TITLE}>{title}</BDialog.Title>
                      {guide && <Guide page={guide} about={title} />}
                      {isDismissible && (
                        <BDialog.Close
                          render={
                            <IconButton label="Close" size="sm">
                              <X />
                            </IconButton>
                          }
                        />
                      )}
                    </header>
                    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-4">
                      {description && (
                        <BDialog.Description className="mb-4 text-sm text-muted">
                          {description}
                        </BDialog.Description>
                      )}
                      {children}
                    </div>
                    {footer && (
                      <footer className="flex flex-wrap justify-end gap-2 border-t border-hairline p-3.5 touch:border-0 touch:p-4 touch:[&>button]:min-h-12">
                        {footer}
                      </footer>
                    )}
                  </div>
                  <div ref={setElement} className="contents" />
                </SheetLeaving>
              </SheetHost>
            </SheetKeeps>
          </SheetLeave>
        </BDialog.Popup>
      </BDialog.Portal>
    </BDialog.Root>
  );
}

export type MenuItem =
  | {
      label: string;
      icon?: ReactNode;
      onSelect: () => void;
      isDanger?: boolean;
      isDisabled?: boolean;
      /** Leads to a setting that has to be chosen first. */
      needsSetup?: boolean;
      /** The one in use, among choices. */
      isChecked?: boolean;
      hint?: string;
    }
  | "line"
  | false
  | null
  | undefined;

/** Without the items that aren't offered, and without lines that separate nothing. */
export function menuGroups(items: readonly MenuItem[]) {
  const groups: Exclude<MenuItem, "line" | false | null | undefined>[][] = [[]];
  for (const item of items) {
    if (item === "line") groups.push([]);
    else if (item) groups.at(-1)?.push(item);
  }
  return groups.filter((group) => group.length > 0);
}

export const MENU_ITEM =
  "relative flex min-h-11 cursor-pointer items-center gap-2.5 rounded-control px-2.5 py-1.5 text-sm outline-none select-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40 pointer-fine:min-h-8 pointer-fine:text-label touch:min-h-12 touch:gap-3 touch:px-3.5 [&_svg]:size-4 [&_svg]:shrink-0 touch:[&_svg]:size-5";

/** What every menu shows, whatever opened it. */
function MenuList({ items }: { items: readonly MenuItem[] }) {
  const highlightId = useId();
  return (
    <BMenu.Popup
      render={<Glass isPanel plain="border border-hairline bg-card shadow-[var(--shadow-float)]" />}
      className="inn-holdable inn-popover isolate max-h-(--available-height) min-w-50 max-w-[min(20rem,calc(100vw-1rem))] overflow-y-auto rounded-card p-1 outline-none touch:min-w-60 touch:p-1.5"
    >
      {menuGroups(items).map((group, index) => (
        <BMenu.Group key={group[0]?.label}>
          {index > 0 && <BMenu.Separator className="my-1 h-px bg-hairline" />}
          {group.map((item) => (
            <BMenu.Item
              key={item.label}
              disabled={item.isDisabled}
              onClick={item.onSelect}
              className={cx(
                MENU_ITEM,
                item.isDanger ? "text-danger" : "text-text [&_svg]:text-muted",
              )}
              aria-current={item.isChecked || undefined}
              render={(props, state) => (
                <div {...props}>
                  {state.highlighted && <SlidingPill layoutId={highlightId} className="-z-10" />}
                  {props.children}
                </div>
              )}
            >
              {item.icon}
              <span className="min-w-0 flex-1">
                {item.label}
                {item.hint && (
                  <span className="block text-xs leading-normal text-muted">{item.hint}</span>
                )}
              </span>
              {item.isChecked && <Check className="text-primary!" aria-hidden />}
            </BMenu.Item>
          ))}
        </BMenu.Group>
      ))}
    </BMenu.Popup>
  );
}

/** A popover menu anchored to a trigger element. `children` must be a single interactive element. */
export function Menu({
  children,
  items,
  align = "end",
}: {
  children: ReactNode;
  items: readonly MenuItem[];
  align?: "start" | "end";
}) {
  const trigger = isValidElement(children) ? (children as ReactElement) : undefined;
  return (
    <BMenu.Root>
      <BMenu.Trigger render={trigger}>{!trigger ? children : undefined}</BMenu.Trigger>
      <BMenu.Portal>
        <BMenu.Positioner align={align} sideOffset={4} collisionPadding={8} className="z-50">
          <MenuList items={items} />
        </BMenu.Positioner>
      </BMenu.Portal>
    </BMenu.Root>
  );
}

/**
 * The same menu as the More button of a row or card, for a right click or a long press anywhere on
 * it. `children` is one element, whose own links and buttons keep working.
 */
export function HoldForMenu({
  children,
  items,
}: {
  children: ReactElement;
  items: readonly MenuItem[];
}) {
  const [isOpen, setOpen] = useState(false);
  const closedAt = useRef(0);
  return (
    <BContextMenu.Root
      open={isOpen}
      onOpenChange={(next) => {
        if (!next) closedAt.current = performance.now();
        setOpen(next);
      }}
    >
      <BContextMenu.Trigger
        className="inn-holdable"
        render={children}
        // Lifting the finger that opened the menu must not also open the row.
        onClickCapture={(event) => {
          if (!isOpen && performance.now() - closedAt.current > 80) return;
          event.preventDefault();
          event.stopPropagation();
        }}
      />
      <BContextMenu.Portal>
        <BContextMenu.Positioner collisionPadding={8} className="z-50">
          <MenuList items={items} />
        </BContextMenu.Positioner>
      </BContextMenu.Portal>
    </BContextMenu.Root>
  );
}

export type Point = { x: number; y: number };

/** A menu where the mouse is. */
export function PointMenu({
  at,
  items,
  onClose,
}: {
  at: Point | null;
  items: readonly MenuItem[];
  onClose: () => void;
}) {
  const [last, setLast] = useState(at);
  if (at && at !== last) setLast(at);
  const anchor = useMemo(
    () => ({ getBoundingClientRect: () => new DOMRect(last?.x ?? 0, last?.y ?? 0, 0, 0) }),
    [last],
  );
  if (!last) return null;
  return (
    <BMenu.Root open={at !== null} onOpenChange={(open) => !open && onClose()}>
      <BMenu.Portal>
        <BMenu.Positioner
          anchor={anchor}
          align="start"
          sideOffset={2}
          collisionPadding={8}
          className="z-50"
        >
          <MenuList items={items} />
        </BMenu.Positioner>
      </BMenu.Portal>
    </BMenu.Root>
  );
}

type Question = {
  title: string;
  text: string;
  yes: string;
  /** "Cancel" when left out. */
  no?: string;
  isDanger?: boolean;
  /** Deletes something that syncs, so it goes from the other devices too. */
  isShared?: boolean;
};
type ToastAction = { label: string; onPress: () => void };
type ToastOptions = { action?: ToastAction; timeout?: number; onGone?: () => void };
type Feedback = {
  /** Asks a yes-or-no question. Always use it before deleting. */
  confirm: (question: Question) => Promise<boolean>;
  /**
   * `onGone` runs once the notice has left the screen, whether or not its button was pressed.
   * What it returns takes the notice away.
   */
  toast: (text: string, options?: ToastOptions) => () => void;
  showError: (error: unknown) => void;
  /** Runs something the user pressed, and shows the error when it fails. */
  attempt: (work: () => Promise<unknown>) => Promise<boolean>;
};
const FeedbackContext = createContext<Feedback | undefined>(undefined);

export function useFeedback(): Feedback {
  const feedback = useContext(FeedbackContext);
  if (!feedback) throw new Error("useFeedback needs a FeedbackProvider");
  return feedback;
}

const toastManager = BToast.createToastManager();

function ToastList() {
  const { toasts } = BToast.useToastManager();
  return (
    <BToast.Portal>
      <BToast.Viewport className="pointer-events-none fixed inset-x-4 top-[calc(3.75rem+env(safe-area-inset-top))] z-50 mx-auto flex max-w-md flex-col gap-2 outline-none">
        {toasts.map((toast) => {
          const isError = toast.type === "error";
          return (
            <BToast.Root
              key={toast.id}
              toast={toast}
              swipeDirection="up"
              render={
                <Glass
                  isPanel
                  plain={cx(
                    "border bg-card shadow-[var(--shadow-float)]",
                    !isError && "border-hairline",
                  )}
                />
              }
              data-danger={isError || undefined}
              className={cx(
                "inn-toast pointer-events-auto flex items-start gap-2 rounded-card py-2 pr-1.5 pl-3.5 touch:py-2.5 touch:pr-2.5 touch:pl-4.5 text-sm",
                isError && "border border-danger/45",
              )}
            >
              <BToast.Content className="min-w-0 flex-1 py-1">
                {toast.title && <BToast.Title className="font-medium text-text" />}
                {toast.description && (
                  <BToast.Description className="mt-0.5 break-words text-label text-muted" />
                )}
              </BToast.Content>
              {toast.actionProps?.children && (
                <BToast.Action render={<Button size="xs" className="mt-0.5 shrink-0" />} />
              )}
              <BToast.Close
                render={
                  <IconButton label="Dismiss" size="xs" className="mt-0.5">
                    <X />
                  </IconButton>
                }
              />
            </BToast.Root>
          );
        })}
      </BToast.Viewport>
    </BToast.Portal>
  );
}

/** A question that has to be answered before anything else. */
function Alert({
  question,
  onAnswer,
}: {
  question: Question | undefined;
  onAnswer: (yes: boolean) => void;
}) {
  const no = useRef<HTMLButtonElement>(null);
  const yes = useRef<HTMLButtonElement>(null);
  // Its words stay while it fades out.
  const [last, setLast] = useState(question);
  if (question && question !== last) setLast(question);
  const isOpen = question !== undefined;
  useEffect(() => (isOpen ? dimPage() : undefined), [isOpen]);
  return (
    <BAlert.Root open={isOpen} onOpenChange={(open) => !open && onAnswer(false)}>
      <BAlert.Portal>
        <BAlert.Backdrop className="inn-backdrop fixed inset-0 z-50 bg-scrim" />
        <BAlert.Popup
          initialFocus={last?.isDanger ? no : yes}
          render={
            <Glass isPanel plain="border border-hairline bg-card shadow-[var(--shadow-float)]" />
          }
          className="inn-dialog fixed top-1/2 left-1/2 z-50 flex max-h-[85dvh] w-[min(22rem,calc(100vw-2.5rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-sheet p-5 outline-none"
        >
          <div>
            <BAlert.Title className="text-base leading-snug font-semibold tracking-tight text-balance wrap-anywhere">
              {last?.title}
            </BAlert.Title>
            <BAlert.Description className="mt-1.5 text-sm text-muted text-pretty wrap-anywhere">
              {last?.text}
            </BAlert.Description>
          </div>
          <div className="flex flex-wrap justify-end gap-2 *:flex-1 touch:*:min-h-12">
            <Button ref={no} onClick={() => onAnswer(false)}>
              {last?.no ?? "Cancel"}
            </Button>
            <Button
              ref={yes}
              look={last?.isDanger ? "danger" : "primary"}
              onClick={() => onAnswer(true)}
            >
              {last?.yes}
            </Button>
          </div>
        </BAlert.Popup>
      </BAlert.Portal>
    </BAlert.Root>
  );
}

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [question, setQuestion] = useState<Question>();
  const answer = useRef<(yes: boolean) => void>(undefined);

  const feedback = useMemo<Feedback>(() => {
    const showError = (error: unknown) => {
      const { title, help, service } = describeError(error);
      const detail = [help, service].filter(Boolean).join(" ");
      toastManager.add({
        title,
        description: detail || undefined,
        type: "error",
        priority: "high",
        timeout: 9000,
      });
    };
    return {
      confirm: (next) =>
        new Promise((resolve) => {
          // One that takes the place of another answers it with no.
          answer.current?.(false);
          answer.current = resolve;
          const everywhere = next.isShared && isSyncOn();
          setQuestion(
            everywhere
              ? { ...next, text: `${next.text} This deletes it from all your devices.` }
              : next,
          );
        }),
      toast: (text, options) => {
        const action = options?.action;
        const id = toastManager.add({
          title: text,
          type: "info",
          timeout: options?.timeout ?? (action ? 9000 : 3600),
          onRemove: options?.onGone,
          ...(action && {
            actionProps: {
              children: action.label,
              onClick: () => {
                toastManager.close(id);
                action.onPress();
              },
            },
          }),
        });
        return () => toastManager.close(id);
      },
      showError,
      attempt: async (work) => {
        try {
          await work();
          return true;
        } catch (error) {
          showError(error);
          return false;
        }
      },
    };
  }, []);

  const reply = (yes: boolean) => {
    answer.current?.(yes);
    answer.current = undefined;
    setQuestion(undefined);
  };

  return (
    <BToast.Provider toastManager={toastManager} limit={3}>
      <FeedbackContext value={feedback}>
        {children}
        <Alert question={question} onAnswer={reply} />
        <ToastList />
      </FeedbackContext>
    </BToast.Provider>
  );
}
