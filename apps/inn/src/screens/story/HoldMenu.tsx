import { TextSelect } from "lucide-react";
import { useIsPresent } from "motion/react";
import * as m from "motion/react-m";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cx } from "../../ui/controls";
import { Glass } from "../../ui/glass";
import { fade, settle } from "../../ui/motion";
import { MENU_ITEM, type MenuItem, menuGroups } from "../../ui/overlays";

export type Held = { element: HTMLElement; rect: DOMRect; alignEnd: boolean };

const EDGE = 12;
const GAP = 8;
const MENU_WIDTH = 256;

/** What a long press on a message opens: the message lifted out of a dimmed chat, with its actions. */
export function HoldMenu({
  held,
  items,
  onSelectText,
  onClose,
}: {
  held: Held;
  items: readonly MenuItem[];
  onSelectText?: () => void;
  onClose: () => void;
}) {
  const copy = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  // False while it fades out, when it must not keep the keyboard or the focus.
  const isPresent = useIsPresent();
  const openedAt = useRef(performance.now());
  const [place, setPlace] = useState({ top: held.rect.top, height: held.rect.height });

  useLayoutEffect(() => {
    const clone = held.element.cloneNode(true) as HTMLElement;
    clone.style.margin = "0";
    clone.style.width = "100%";
    for (const element of clone.querySelectorAll("[id]")) element.removeAttribute("id");
    // A cloned frame would load the addon a second time.
    for (const frame of clone.querySelectorAll("iframe")) frame.remove();
    copy.current?.replaceChildren(clone);
    const screen = window.innerHeight;
    const menuHeight = Math.min(menu.current?.offsetHeight ?? 0, screen * 0.7);
    const height = Math.min(held.rect.height, screen - menuHeight - GAP - EDGE * 4);
    const lowest = screen - menuHeight - height - GAP - EDGE * 2;
    setPlace({ top: Math.max(EDGE * 3, Math.min(held.rect.top, lowest)), height });
  }, [held]);

  useEffect(() => {
    if (!isPresent) return;
    const before = document.activeElement;
    menu.current?.querySelector<HTMLElement>("button")?.focus({
      preventScroll: true,
    });
    return () => {
      if (before instanceof HTMLElement && before.isConnected)
        before.focus({ preventScroll: true });
    };
  }, [isPresent]);

  useEffect(() => {
    if (!isPresent) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") return onClose();
      const all = [...(menu.current?.querySelectorAll<HTMLElement>("button") ?? [])];
      const at = all.indexOf(document.activeElement as HTMLElement);
      const next = {
        ArrowDown: at + 1,
        ArrowUp: at - 1,
        Home: 0,
        End: all.length - 1,
        Tab: at + (event.shiftKey ? -1 : 1),
      }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      all.at(next % all.length)?.focus();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose, isPresent]);

  const groups = menuGroups(items);
  if (onSelectText) {
    groups[0]?.splice(1, 0, {
      label: "Select text",
      icon: <TextSelect />,
      onSelect: onSelectText,
    });
  }
  const within = (offset: number) =>
    Math.max(EDGE, Math.min(offset, window.innerWidth - MENU_WIDTH - EDGE));
  const side = held.alignEnd
    ? { right: within(window.innerWidth - held.rect.right) }
    : { left: within(held.rect.left) };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Message actions"
      className={cx("inn-holdable fixed inset-0 z-50", !isPresent && "pointer-events-none")}
    >
      <m.button
        type="button"
        aria-label="Close"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={fade}
        className="absolute inset-0 bg-scrim"
        // The finger that opened this is still down; its release must not close it.
        onClick={() => performance.now() - openedAt.current > 450 && onClose()}
      />
      <m.div
        ref={copy}
        aria-hidden
        initial={{ scale: 1, y: 0 }}
        animate={{ scale: 1.02, y: place.top - held.rect.top }}
        exit={{ scale: 1, y: 0, opacity: 0 }}
        transition={settle}
        className="pointer-events-none absolute overflow-hidden rounded-card shadow-[var(--shadow-float)]"
        style={{
          top: held.rect.top,
          left: held.rect.left,
          width: held.rect.width,
          height: place.height,
        }}
      />
      <m.div
        ref={menu}
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.94 }}
        transition={settle}
        className={cx(
          "absolute w-[16rem] font-sans",
          held.alignEnd ? "origin-top-right" : "origin-top-left",
        )}
        style={{ top: place.top + place.height + GAP, ...side }}
      >
        <Glass
          isPanel
          plain="rounded-card border border-hairline bg-card shadow-[var(--shadow-float)]"
        >
          <div
            role="menu"
            aria-label="Message actions"
            className="max-h-[70dvh] overflow-y-auto overscroll-contain rounded-card p-1.5"
          >
            {groups.map((group, index) => (
              // biome-ignore lint/a11y/useSemanticElements: a fieldset is for forms, not menus
              <div role="group" key={group[0]?.label}>
                {index > 0 && <hr className="my-1 h-px border-0 bg-hairline" />}
                {group.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onClose();
                      item.onSelect();
                    }}
                    className={cx(
                      MENU_ITEM,
                      "w-full text-left active:bg-accent",
                      item.isDanger ? "text-danger" : "text-text [&_svg]:text-muted",
                    )}
                  >
                    {item.icon}
                    <span className="min-w-0 flex-1">
                      {item.label}
                      {item.hint && (
                        <span className="block text-xs leading-normal text-muted">{item.hint}</span>
                      )}
                    </span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </Glass>
      </m.div>
    </div>,
    document.body,
  );
}
