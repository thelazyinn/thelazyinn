import type { OpenWindowInfo } from "@thelazyinn/core";
import type { JsonValue } from "@thelazyinn/sdk";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ask, useEngineEvent } from "../../lib/engine";
import { go } from "../../lib/nav";
import { Button, cx } from "../../ui/controls";
import { Glass } from "../../ui/glass";
import { Sheet, useFeedback } from "../../ui/overlays";
import { AddonStrip } from "./AddonStrip";
import { reloadAddons, useAddonList } from "./addonStore";
import { makeAnnouncer } from "./announce";
import { FloatingWindows } from "./FloatingWindows";
import { noticeText, Throttle } from "./notices";
import { currentScreen, OPEN_NOTE, OwnPanel, themeColours } from "./OwnPanel";
import { blocked, isUserTyping, type OpenPanel, PanelBody, WindowContent } from "./WindowContent";
import { WindowHeader } from "./WindowFrame";
import { markSeen, setStoryWindows, useWindowSlot } from "./windowSlots";

const APP_OVERLAYS = ".inn-dialog, .inn-drawer-popup, .inn-popover";

type Open =
  | ({ kind: "panel" } & OpenPanel)
  | { kind: "frame"; addonId: string; frameId: string; chatId: string | null; data?: JsonValue };

let current: Open | null = null;
const listeners = new Set<() => void>();
const set = (next: Open | null) => {
  current = next;
  for (const listener of listeners) listener();
};

/** Opens an addon's view panel in a side sheet. `chatId` is the open story, if any. */
export function openAddonPanel(addonId: string, panelId: string, chatId: string | null): void {
  set({ kind: "panel", addonId, panelId, chatId });
}

/** Opens one of an addon's declared frames in a side sheet. */
export function openAddonFrame(addonId: string, frameId: string, chatId: string | null): void {
  set({ kind: "frame", addonId, frameId, chatId });
}

function WindowBody({ win, className }: { win: OpenWindowInfo; className: string }) {
  return (
    <div className={cx("min-h-0 flex-1", win.kind !== "frame" && cx("overflow-auto", className))}>
      <WindowContent win={win} fill />
    </div>
  );
}

/** Mount once in the app shell. Opens panels, `ui.open` windows, and shows what addons ask of the screen. */
export function AddonPanelHost() {
  const open = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
  const { list } = useAddonList();
  const { toast, confirm, showError } = useFeedback();
  const throttle = useRef(new Throttle());
  const questions = useRef<Promise<unknown>>(Promise.resolve());
  const noted = useRef(false);
  const [windows, setWindows] = useState<OpenWindowInfo[]>([]);
  const [deferredPopups, setDeferredPopups] = useState<Set<string>>(() => new Set());
  const [screen, setScreen] = useState(() => currentScreen());
  const dock = useWindowSlot("dock");
  const strip = useWindowSlot("strip");

  const loadWindows = useCallback(async () => {
    const next = await ask("addons.windows", undefined).catch(() => [] as OpenWindowInfo[]);
    setWindows((prev) => {
      const prevKeys = new Set(prev.map((w) => w.key));
      if (isUserTyping()) {
        const newlyAdded = next.filter(
          (w) => !prevKeys.has(w.key) && w.as === "popup" && w.isAutoOpened && !w.pendingNotice,
        );
        if (newlyAdded.length > 0) {
          setDeferredPopups((setNow) => {
            const copy = new Set(setNow);
            for (const w of newlyAdded) copy.add(w.key);
            return copy;
          });
        }
      }
      return next;
    });
  }, []);

  useEffect(() => {
    void loadWindows();
  }, [loadWindows]);

  useEffect(() => {
    const report = (error: unknown) => console.error("Couldn't tell addons of a change", error);
    const size = makeAnnouncer(currentScreen, (now) => {
      ask("addons.notifyScreen", now).catch(report);
    });
    const colors = makeAnnouncer(themeColours, () => {
      ask("addons.notifyTheme", undefined).catch(report);
    });
    const onResize = () => {
      setScreen(currentScreen());
      size.check();
    };
    const observer = new MutationObserver(colors.check);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["style", "data-mode"],
    });
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      observer.disconnect();
      size.stop();
      colors.stop();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const top = windows.findLast((w) => !w.pendingNotice && !deferredPopups.has(w.key));
      // The app's own sheets, menus and questions lie above these windows and close first.
      if (e.key !== "Escape" || !top || document.querySelector(APP_OVERLAYS)) return;
      const isBeside = top.as === "side" || top.as === "floating";
      if (isBeside && (isUserTyping() || (top.as === "side" && dock?.offsetWidth === 0))) return;
      // Anything else on the screen that closes with Escape waits for the next press.
      e.preventDefault();
      e.stopPropagation();
      void ask("addons.closeWindow", { addonId: top.addonId, id: top.id });
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [windows, deferredPopups, dock]);

  const queue = useCallback(<T,>(work: () => Promise<T>): Promise<T> => {
    const next = questions.current.then(work, work);
    questions.current = next.catch(() => undefined);
    return next;
  }, []);

  useEffect(() => {
    if (noted.current || !list) return;
    noted.current = true;
    const id = localStorage.getItem(OPEN_NOTE);
    if (!id) return;
    localStorage.removeItem(OPEN_NOTE);
    blocked.add(id);
    const name = list.find((addon) => addon.id === id)?.name;
    if (!name) return;
    void queue(async () => {
      const yes = await confirm({
        title: `${name}'s panel didn't open last time`,
        text: "It may have frozen the app, so it stays closed. Turn the addon off?",
        yes: "Turn it off",
      });
      if (yes) {
        await ask("addons.setEnabled", { id, isEnabled: false }).catch(showError);
        await reloadAddons();
      }
    });
  }, [list, queue, confirm, showError]);

  useEngineEvent("addon", (event) => {
    if (event.kind === "toast") toast(`${event.name}: ${event.text}`);
    else if (event.kind === "windows") void loadWindows();
    else if (event.kind === "keep") {
      void queue(async () => {
        const yes = await confirm({
          title: `Keep this ${event.what}?`,
          text: `Keep the ${event.what} “${event.itemName}” made by ${event.name}?`,
          yes: "Keep it",
        });
        await ask("addons.answer", { askId: event.askId, yes }).catch(showError);
      });
    }
  });

  useEngineEvent("notice", (event) => {
    if (!event.addonId && !event.code.startsWith("ADDON_")) return;
    const name =
      event.details?.name ?? list?.find((addon) => addon.id === event.addonId)?.name ?? "An addon";
    if (event.code === "ADDON_DELETED_MESSAGE") {
      const chatId = event.details?.chatId ?? event.chatId;
      const messageId = event.details?.messageId;
      if (chatId && messageId) {
        toast(`${name} deleted a message`, {
          action: {
            label: "Put back the original",
            onPress: () => void ask("messages.restore", { chatId, messageId }).catch(showError),
          },
        });
      }
      return;
    }
    if (!throttle.current.allows(`${event.addonId ?? ""}:${event.code}`)) return;
    if (event.code === "ADDON_LIMIT") {
      void queue(async () => {
        const yes = await confirm({
          title: `${name} used up its AI requests`,
          text: "It reached the limit set for it. You can raise the limit, or leave it as it is.",
          yes: "Raise the limit",
        });
        if (yes && event.addonId) go("addons", event.addonId);
      });
      return;
    }
    const text = noticeText(event.code, event.details?.name ?? name, event.details?.message);
    if (text) toast(text);
  });

  const addon = list?.find((a) => a.id === open?.addonId);
  const title = !open
    ? ""
    : open.kind === "frame"
      ? (addon?.name ?? open.frameId)
      : (addon?.panels.find((p) => p.id === open.panelId)?.title ?? "Panel");

  const isPhone = screen.size === "phone";
  const isDesktop = screen.size === "desktop";

  const closeWindow = (win: OpenWindowInfo) =>
    void ask("addons.closeWindow", { addonId: win.addonId, id: win.id });
  const floating = windows.filter(
    (win) => win.as === "floating" && !win.pendingNotice && !deferredPopups.has(win.key),
  );

  const docked = isPhone ? [] : windows.filter((win) => win.as === "side" && !win.pendingNotice);
  useEffect(() => {
    setStoryWindows([...floating, ...docked]);
    if (!isPhone) markSeen(floating);
  });

  return (
    <>
      <Sheet
        isOpen={open !== null}
        onClose={() => set(null)}
        title={title}
        description={addon ? `From ${addon.name}` : undefined}
        side={!isPhone}
      >
        {open && !addon && list && (
          <p className="text-sm text-muted">This addon isn't installed any more.</p>
        )}
        {open && addon && open.kind === "frame" && blocked.has(addon.id) && (
          <p className="text-sm text-muted">
            This panel didn't open last time, so it stays closed until you restart the app.
          </p>
        )}
        {open && addon && open.kind === "frame" && !blocked.has(addon.id) && (
          <OwnPanel addonId={addon.id} frameId={open.frameId} />
        )}
        {open && addon && open.kind === "panel" && <PanelBody open={open} />}
      </Sheet>

      {!isPhone && (
        <FloatingWindows windows={floating} app={screen} onClose={closeWindow}>
          {(win) => <WindowBody win={win} className="px-3.5 py-3" />}
        </FloatingWindows>
      )}

      {/* Where there is no message box to stand on, such as on an addon's own page. */}
      {isPhone && !strip && floating.length > 0 && (
        <div className="fixed inset-x-3 bottom-[calc(var(--inn-safe-bottom)+5.25rem)] z-40">
          <AddonStrip />
        </div>
      )}

      {windows.map((win) => {
        const close = () => closeWindow(win);
        const asNotice = win.pendingNotice || deferredPopups.has(win.key);
        if (asNotice) {
          return (
            <Glass
              key={win.key}
              role="status"
              isPanel
              plain="border border-line bg-card shadow-[var(--shadow-float)]"
              className="fixed top-4 right-4 z-50 flex max-w-sm items-center gap-3 rounded-card px-4 py-3"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {win.addonName} wants to open {win.title}
                </p>
              </div>
              <Button
                size="sm"
                look="primary"
                onClick={() => {
                  setDeferredPopups((prev) => {
                    const next = new Set(prev);
                    next.delete(win.key);
                    return next;
                  });
                  if (win.pendingNotice) {
                    void ask("addons.acceptWindowNotice", { addonId: win.addonId, id: win.id });
                  }
                }}
              >
                Open
              </Button>
              <Button size="sm" look="quiet" onClick={close}>
                Dismiss
              </Button>
            </Glass>
          );
        }

        if (win.as === "floating") {
          return null;
        }

        if (win.as === "full") {
          return (
            <div
              key={win.key}
              role="dialog"
              aria-modal="true"
              aria-label={`${win.title}, from ${win.addonName}`}
              className="fixed inset-0 z-50 flex flex-col bg-bg"
            >
              <WindowHeader
                win={win}
                onClose={close}
                className="bg-surface pt-[max(0.25rem,var(--inn-safe-top))] pr-[max(0.375rem,var(--inn-win-controls-right))] pl-[max(0.75rem,var(--inn-mac-controls-left))]"
              />
              <WindowBody win={win} className="px-3.5 py-3" />
            </div>
          );
        }

        if (win.as === "popup") {
          if (isPhone) {
            return (
              <Sheet
                key={win.key}
                isOpen
                onClose={close}
                title={win.title}
                description={`From ${win.addonName}`}
              >
                <WindowContent win={win} />
              </Sheet>
            );
          }
          return (
            <div key={win.key} className="fixed inset-0 z-50 flex items-center justify-center p-4">
              <button
                type="button"
                aria-label={`Close ${win.title}`}
                onClick={close}
                className="fixed inset-0 bg-scrim"
              />
              <Glass
                isPanel
                plain="border border-line bg-card shadow-[var(--shadow-float)]"
                role="dialog"
                aria-modal="true"
                aria-label={`${win.title}, from ${win.addonName}`}
                style={{
                  width: win.width ?? 480,
                  height: win.height ?? (win.kind === "frame" ? 480 : undefined),
                  maxWidth: "92vw",
                  maxHeight: "85dvh",
                }}
                className="relative z-10 flex flex-col rounded-card"
              >
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-card">
                  <WindowHeader win={win} onClose={close} />
                  <WindowBody win={win} className="px-3.5 py-3" />
                </div>
              </Glass>
            </div>
          );
        }

        // `side`: docked beside the chat on desktop, side sheet on tablet, bottom sheet on phone.
        if (isDesktop && dock) {
          return createPortal(
            <aside
              aria-label={`${win.title}, from ${win.addonName}`}
              style={{ width: win.width ?? 360 }}
              className="flex min-h-0 min-w-full max-w-[40vw] flex-1 flex-col border-b border-l border-hairline bg-surface last:border-b-0"
            >
              <WindowHeader win={win} onClose={close} className="min-h-13" />
              <WindowBody win={win} className="px-3.5 py-3" />
            </aside>,
            dock,
            win.key,
          );
        }
        return (
          <Sheet
            key={win.key}
            isOpen
            onClose={close}
            title={win.title}
            description={`From ${win.addonName}`}
            side={!isPhone}
          >
            <WindowContent win={win} />
          </Sheet>
        );
      })}
    </>
  );
}
