import { ChevronRight, MoreHorizontal } from "lucide-react";
import type { ReactNode } from "react";
import { IconButton } from "./controls";
import { HoldForMenu, Menu, type MenuItem } from "./overlays";

/** For a name in a list: cut to one line where the mouse can show the rest, else two lines. */
export const ONE_NAME = "truncate touch:line-clamp-2 touch:whitespace-normal";

/** One thing in a list that opens a page of its own. Every such list looks and works like this. */
export function ListRow({
  href,
  icon,
  title,
  text,
  badges,
  items,
}: {
  href: string;
  icon?: ReactNode;
  title: string;
  text?: ReactNode;
  badges?: ReactNode;
  /** What can be done to it: behind its More button, a right click and a long press. */
  items: readonly MenuItem[];
}) {
  return (
    <HoldForMenu items={items}>
      <li className="group relative">
        <a
          href={href}
          className="flex min-h-16 items-center gap-3 rounded-card border border-hairline bg-card p-3 pr-12 shadow-[var(--shadow-card)] transition-[background-color,border-color] hover:border-primary active:bg-accent touch:p-4 touch:pr-3"
        >
          {icon && (
            <span className="flex shrink-0 text-muted [&>svg]:size-5" aria-hidden>
              {icon}
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className={`block text-sm font-medium ${ONE_NAME}`} title={title}>
              {title}
            </span>
            {text && <span className="line-clamp-2 text-xs text-muted">{text}</span>}
            {badges && <span className="mt-1.5 flex flex-wrap gap-1.5 empty:hidden">{badges}</span>}
          </span>
          <ChevronRight className="hidden size-4 shrink-0 text-muted touch:block" aria-hidden />
        </a>
        <div className="absolute top-1/2 right-2 -translate-y-1/2 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 has-[[data-popup-open]]:opacity-100 touch:hidden">
          <Menu items={items}>
            <IconButton label={`More for ${title}`} size="sm">
              <MoreHorizontal />
            </IconButton>
          </Menu>
        </div>
      </li>
    </HoldForMenu>
  );
}

export const Badge = ({ children, isQuiet }: { children: ReactNode; isQuiet?: boolean }) => (
  <span
    className={`shrink-0 rounded-part px-2 py-0.5 text-xs ${isQuiet ? "border border-hairline text-muted" : "bg-second/16 text-text"}`}
  >
    {children}
  </span>
);
