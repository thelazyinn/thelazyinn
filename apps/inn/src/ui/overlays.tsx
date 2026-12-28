import { Dialog as BDialog } from "@base-ui/react/dialog";
import { Drawer as BDrawer } from "@base-ui/react/drawer";
import { Menu as BMenu } from "@base-ui/react/menu";
import { Toast as BToast } from "@base-ui/react/toast";
import { X } from "lucide-react";
import {
  createContext,
  isValidElement,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useIsWide } from "../lib/engine";
import { describeError } from "../lib/errors";
import type { GuidePage } from "../lib/guidePages";
import { isSyncOn } from "../lib/sync";
import { dimPage } from "../lib/theme";
import { Button, cx, IconButton } from "./controls";
import { Guide } from "./Guide";
import { Glass } from "./glass";
import { SlidingPill } from "./motion";

/**
 * Responsive surface: swipe-to-dismiss bottom drawer on phones (with Android virtual keyboard
 * awareness via Base UI Drawer), centered modal or right drawer on wide windows.
 */
export function Sheet({
  isOpen,
  onClose,
  title,
  description,
  guide,
  side = false,
  isWide: wideModal = false,
  isTall = false,
  isDismissible = true,
  firstFocus,
  footer,
  children,
}: {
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
  footer?: ReactNode;
  children?: ReactNode;
}) {
  const isDesktop = useIsWide();
  // A sheet that mounts already open would otherwise skip its entry animation.
  const [isMounted, setIsMounted] = useState(false);
  useEffect(() => setIsMounted(true), []);
  const open = isOpen && isMounted;
  useEffect(() => (open ? dimPage() : undefined), [open]);

  if (!isDesktop) {
    return (
      <BDrawer.Root
        open={open}
        onOpenChange={(open) => !open && isDismissible && onClose()}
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
              >
                <div className="flex justify-center pt-2.5 pb-1" aria-hidden>
                  {isDismissible && (
                    <span className="h-1 w-9 rounded-full bg-line touch:h-1.25 touch:bg-text/20" />
                  )}
                </div>
                <header className="flex items-center gap-2 py-1 pr-2 pl-4 touch:pr-5 touch:pl-5">
                  <BDrawer.Title className="min-w-0 flex-1 truncate text-base font-semibold tracking-tight">
                    {title}
                  </BDrawer.Title>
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
              </BDrawer.Popup>
            </BDrawer.Viewport>
          </BDrawer.Portal>
        </BDrawer.VirtualKeyboardProvider>
      </BDrawer.Root>
    );
  }

  return (
    <BDialog.Root open={open} onOpenChange={(next) => !next && isDismissible && onClose()}>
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
        >
          <header className="flex items-center gap-2 border-b border-hairline py-3 pr-3 pl-6">
            <BDialog.Title className="min-w-0 flex-1 truncate text-base font-semibold tracking-tight">
              {title}
            </BDialog.Title>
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
      hint?: string;
    }
  | "line"
  | false
  | null
  | undefined;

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
  const highlightId = useId();
  const trigger = isValidElement(children) ? (children as ReactElement) : undefined;
  return (
    <BMenu.Root>
      <BMenu.Trigger render={trigger}>{!trigger ? children : undefined}</BMenu.Trigger>
      <BMenu.Portal>
        <BMenu.Positioner align={align} sideOffset={4} collisionPadding={8} className="z-50">
          <BMenu.Popup
            render={
              <Glass isPanel plain="border border-hairline bg-card shadow-[var(--shadow-float)]" />
            }
            className="inn-popover isolate max-h-(--available-height) min-w-50 max-w-[min(20rem,calc(100vw-1rem))] overflow-y-auto rounded-card p-1 outline-none touch:min-w-60 touch:p-1.5"
          >
            {items.map((item, index) => {
              if (!item) return null;
              if (item === "line") {
                return (
                  // biome-ignore lint/suspicious/noArrayIndexKey: separators have no identity
                  <BMenu.Separator key={`line-${index}`} className="my-1 h-px bg-hairline" />
                );
              }
              return (
                <BMenu.Item
                  key={item.label}
                  disabled={item.isDisabled}
                  onClick={item.onSelect}
                  className={cx(
                    "relative flex min-h-10 cursor-pointer items-center gap-2.5 rounded-control px-2.5 py-1.5 text-sm outline-none select-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40 pointer-fine:min-h-8 pointer-fine:text-label touch:min-h-12 touch:gap-3 touch:px-3.5 [&_svg]:size-4 [&_svg]:shrink-0 touch:[&_svg]:size-5",
                    item.isDanger ? "text-danger" : "text-text [&_svg]:text-muted",
                  )}
                  render={(props, state) => (
                    <div {...props}>
                      {state.highlighted && (
                        <SlidingPill layoutId={highlightId} className="-z-10" />
                      )}
                      {props.children}
                    </div>
                  )}
                >
                  {item.icon}
                  <span className="min-w-0 flex-1">
                    {item.label}
                    {item.hint && (
                      <span className="block text-xs leading-snug text-muted">{item.hint}</span>
                    )}
                  </span>
                </BMenu.Item>
              );
            })}
          </BMenu.Popup>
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
type Feedback = {
  /** Asks a yes-or-no question. Always use it before deleting. */
  confirm: (question: Question) => Promise<boolean>;
  toast: (text: string, options?: { action?: ToastAction; timeout?: number }) => void;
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
        <Sheet
          isOpen={question !== undefined}
          onClose={() => reply(false)}
          title={question?.title ?? ""}
          description={question?.text}
          footer={
            <>
              <Button look="quiet" size="sm" onClick={() => reply(false)}>
                {question?.no ?? "Cancel"}
              </Button>
              <Button
                look={question?.isDanger ? "danger" : "primary"}
                size="sm"
                onClick={() => reply(true)}
              >
                {question?.yes}
              </Button>
            </>
          }
        />
        <ToastList />
      </FeedbackContext>
    </BToast.Provider>
  );
}
