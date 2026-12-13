import { X } from "lucide-react";
import { Dialog, DropdownMenu } from "radix-ui";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import { describeError } from "../lib/errors";
import { Button, cx, IconButton } from "./controls";

/**
 * One surface for everything that opens over the page: it slides up from the bottom on phones. On
 * wide windows it is a centred window, or a drawer at the side with `side`.
 */
export function Sheet({
  isOpen,
  onClose,
  title,
  description,
  side = false,
  isWide = false,
  footer,
  children,
}: {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  side?: boolean;
  isWide?: boolean;
  footer?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Dialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="inn-fade fixed inset-0 z-40 bg-black/50" />
        <Dialog.Content
          {...(!description && { "aria-describedby": undefined })}
          className={cx(
            "inn-sheet fixed inset-x-0 bottom-0 z-40 flex max-h-[90dvh] flex-col rounded-t-2xl border border-line bg-card pb-[env(safe-area-inset-bottom)] shadow-2xl outline-none",
            side
              ? "inn-side md:inset-y-0 md:right-0 md:left-auto md:max-h-none md:w-104 md:rounded-none md:border-y-0 md:border-r-0"
              : cx(
                  "md:inset-x-auto md:top-1/2 md:bottom-auto md:left-1/2 md:max-h-[85dvh] md:w-[calc(100vw-3rem)] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl",
                  isWide ? "md:max-w-3xl" : "md:max-w-lg",
                ),
          )}
        >
          <header className="flex items-center gap-2 py-2 pr-2 pl-5">
            <Dialog.Title className="min-w-0 flex-1 truncate text-base font-semibold">
              {title}
            </Dialog.Title>
            <Dialog.Close asChild>
              <IconButton label="Close">
                <X />
              </IconButton>
            </Dialog.Close>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5">
            {description && (
              <Dialog.Description className="mb-4 text-sm text-muted">
                {description}
              </Dialog.Description>
            )}
            {children}
          </div>
          {footer && (
            <footer className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">
              {footer}
            </footer>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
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

/** A small menu under a button. `children` is the button. */
export function Menu({ children, items }: { children: ReactNode; items: readonly MenuItem[] }) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{children}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          collisionPadding={8}
          className="inn-fade z-50 max-h-(--radix-dropdown-menu-content-available-height) min-w-52 overflow-y-auto rounded-xl border border-line bg-card p-1 shadow-xl"
        >
          {items.map((item, index) => {
            if (!item) return null;
            if (item === "line") {
              return (
                // biome-ignore lint/suspicious/noArrayIndexKey: lines have nothing else to go by
                <DropdownMenu.Separator key={`line-${index}`} className="my-1 h-px bg-line" />
              );
            }
            return (
              <DropdownMenu.Item
                key={item.label}
                disabled={item.isDisabled}
                onSelect={item.onSelect}
                className={cx(
                  "flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 text-sm outline-none select-none data-disabled:cursor-not-allowed data-disabled:opacity-40 data-highlighted:bg-accent md:min-h-9 [&_svg]:size-4",
                  item.isDanger && "text-danger",
                )}
              >
                {item.icon}
                <span className="flex-1">
                  {item.label}
                  {item.hint && <span className="block text-xs text-muted">{item.hint}</span>}
                </span>
              </DropdownMenu.Item>
            );
          })}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

type Question = { title: string; text: string; yes: string; isDanger?: boolean };
type Toast = { id: number; text: string; detail?: string; isError: boolean };
type Feedback = {
  /** Asks a yes-or-no question. Always use it before deleting. */
  confirm: (question: Question) => Promise<boolean>;
  toast: (text: string) => void;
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

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [question, setQuestion] = useState<Question>();
  const [toasts, setToasts] = useState<Toast[]>([]);
  const answer = useRef<(yes: boolean) => void>(undefined);
  const count = useRef(0);

  const add = useCallback((toast: Omit<Toast, "id">) => {
    count.current += 1;
    const id = count.current;
    setToasts((all) => [...all.slice(-2), { ...toast, id }]);
    setTimeout(
      () => setToasts((all) => all.filter((t) => t.id !== id)),
      toast.isError ? 10_000 : 4_000,
    );
  }, []);

  const feedback = useMemo<Feedback>(() => {
    const showError = (error: unknown) => {
      const { title, help, service } = describeError(error);
      add({ text: title, detail: [help, service].filter(Boolean).join(" "), isError: true });
    };
    return {
      confirm: (next) =>
        new Promise((resolve) => {
          answer.current = resolve;
          setQuestion(next);
        }),
      toast: (text) => add({ text, isError: false }),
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
  }, [add]);

  const reply = (yes: boolean) => {
    answer.current?.(yes);
    answer.current = undefined;
    setQuestion(undefined);
  };

  return (
    <FeedbackContext value={feedback}>
      {children}
      <Sheet
        isOpen={question !== undefined}
        onClose={() => reply(false)}
        title={question?.title ?? ""}
        description={question?.text}
        footer={
          <>
            <Button look="quiet" onClick={() => reply(false)}>
              Cancel
            </Button>
            <Button look={question?.isDanger ? "danger" : "primary"} onClick={() => reply(true)}>
              {question?.yes}
            </Button>
          </>
        }
      />
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-50 mx-auto flex max-w-md flex-col gap-2 md:bottom-6"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role={toast.isError ? "alert" : "status"}
            className={cx(
              "pointer-events-auto flex items-start gap-2 rounded-xl border bg-card py-2 pr-1 pl-4 text-sm shadow-xl",
              toast.isError ? "border-danger/50" : "border-line",
            )}
          >
            <div className="min-w-0 flex-1 py-1.5">
              <p className="font-medium">{toast.text}</p>
              {toast.detail && <p className="mt-0.5 break-words text-muted">{toast.detail}</p>}
            </div>
            <IconButton
              label="Dismiss"
              onClick={() => setToasts((all) => all.filter((t) => t.id !== toast.id))}
            >
              <X />
            </IconButton>
          </div>
        ))}
      </div>
    </FeedbackContext>
  );
}
