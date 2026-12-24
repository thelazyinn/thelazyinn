import { X } from "lucide-react";
import type { ReactNode } from "react";
import { cx, IconButton } from "../../ui/controls";

/**
 * The top of every addon window, whatever kind it is: whose it is, what it's called and how to
 * close it belong to the app. What is under it is the addon's own.
 */
export function WindowHeader({
  win,
  onClose,
  children,
  className,
  ...rest
}: {
  win: { addonId: string; addonName: string; title: string };
  onClose: () => void;
  /** Buttons before the one that closes it. */
  children?: ReactNode;
} & Omit<React.ComponentProps<"header">, "children">) {
  return (
    <header
      {...rest}
      className={cx(
        "flex min-h-11 shrink-0 items-center gap-2 border-b border-hairline py-1 pr-1.5 pl-3.5 font-sans",
        className,
      )}
    >
      <h2 className="min-w-0 flex-1 truncate text-[13px] font-semibold">
        {win.title}
        {win.title !== win.addonName && (
          <span className="ml-1.5 text-xs font-normal text-muted">{win.addonName}</span>
        )}
      </h2>
      {children}
      <IconButton label={`Close ${win.title}`} size="sm" onClick={onClose}>
        <X />
      </IconButton>
    </header>
  );
}
