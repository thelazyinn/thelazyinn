import type { OpenWindowInfo } from "@thelazyinn/core";
import type { Action, JsonValue, View } from "@thelazyinn/sdk";
import { X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ask, useEngineEvent } from "../../lib/engine";
import { describeError } from "../../lib/errors";
import { go } from "../../lib/nav";
import { Button, cx, IconButton } from "../../ui/controls";
import { Loading } from "../../ui/layout";
import { Sheet, useFeedback } from "../../ui/overlays";
import { AddonView } from "./AddonView";
import { reloadAddons, useAddonList } from "./addonStore";
import { noticeText, Throttle } from "./notices";
import { currentScreen, OPEN_NOTE, OwnPanel } from "./OwnPanel";
import { fitRect } from "./windowLogic";
import { useWindowSlot } from "./windowSlots";

const APP_OVERLAYS = ".inn-dialog, .inn-drawer-popup, .inn-popover";

type Open =
  | { kind: "panel"; addonId: string; panelId: string; chatId: string | null; data?: JsonValue }
  | { kind: "frame"; addonId: string; frameId: string; chatId: string | null; data?: JsonValue };

let current: Open | null = null;
const listeners = new Set<() => void>();
const blocked = new Set<string>();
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

function PanelBody({ open }: { open: Extract<Open, { kind: "panel" }> }) {
  const [state, setState] = useState<{ view?: View | null; error?: unknown }>({});
  const run = useRef(0);
  const load = useCallback(async () => {
    run.current += 1;
    const mine = run.current;
    try {
      const view = await ask("addons.panel", {
        addonId: open.addonId,
        panelId: open.panelId,
        chatId: open.chatId,
        ...(open.data !== undefined && { data: open.data }),
      });
      if (mine === run.current) setState({ view });
    } catch (error) {
      if (mine === run.current) setState({ error });
    }
  }, [open.addonId, open.panelId, open.chatId, open.data]);
  useEffect(() => {
    setState({});
    void load();
    return () => {
      run.current += 1;
    };
  }, [load]);
  useEngineEvent("addon", (event) => {
    if (event.addonId === open.addonId && event.kind === "refresh") void load();
  });
  const onAction = async (action: Action) => {
    await ask("addons.panelAction", {
      addonId: open.addonId,
      panelId: open.panelId,
      chatId: open.chatId,
      action,
    });
    await load();
  };
  if (state.error) {
    const { title, help } = describeError(state.error);
    return (
      <div className="flex flex-col items-start gap-2">
        <p className="text-sm font-medium">{title}</p>
        {help && <p className="text-sm text-muted">{help}</p>}
        <Button onClick={() => void load()}>Try again</Button>
      </div>
    );
  }
  if (state.view === undefined) return <Loading />;
  if (state.view === null) return <p className="text-sm text-muted">Nothing to show right now.</p>;
  return <AddonView addonId={open.addonId} view={state.view} onAction={onAction} />;
}

/** `fill`: the window has its own size, and a frame takes all of it. */
function WindowContent({ win, fill = false }: { win: OpenWindowInfo; fill?: boolean }) {
  const close = (answer?: JsonValue) =>
    void ask("addons.closeWindow", {
      addonId: win.addonId,
      id: win.id,
      ...(answer !== undefined && { answer }),
    });
  if (win.kind === "frame") {
    if (blocked.has(win.addonId)) {
      return (
        <p className="text-sm text-muted">
          This panel didn't open last time, so it stays closed until you restart the app.
        </p>
      );
    }
    return (
      <OwnPanel
        addonId={win.addonId}
        frameId={win.id}
        data={win.data}
        fill={fill}
        onAnswer={(value) => close(value)}
        onClose={() => close()}
      />
    );
  }
  return (
    <PanelBody
      open={{
        kind: "panel",
        addonId: win.addonId,
        panelId: win.id,
        chatId: win.chatId,
        data: win.data,
      }}
    />
  );
}

function WindowBody({ win, className }: { win: OpenWindowInfo; className: string }) {
  return (
    <div className={cx("min-h-0 flex-1", win.kind !== "frame" && cx("overflow-auto", className))}>
      <WindowContent win={win} fill />
    </div>
  );
}

function FloatingWindow({
  win,
  isPhone,
  app,
  onClose,
}: {
  win: OpenWindowInfo;
  isPhone: boolean;
  app: { width: number; height: number };
  onClose: () => void;
}) {
  const bubbles = useWindowSlot("bubbles");
  const [phoneExpanded, setPhoneExpanded] = useState(false);
  const [wanted, setRect] = useState(() => ({
    x: win.rect?.x ?? Math.max(24, window.innerWidth - (win.width ?? 360) - 32),
    y: win.rect?.y ?? 72,
    width: win.rect?.width ?? win.width ?? 360,
    height: win.rect?.height ?? win.height ?? 380,
  }));
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null,
  );
  const resizeRef = useRef<{
    startX: number;
    startY: number;
    origW: number;
    origH: number;
  } | null>(null);
  const rect = fitRect(wanted, app);
  const rectRef = useRef(rect);
  rectRef.current = rect;

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      const resize = resizeRef.current;
      if (drag) {
        const dx = e.clientX - drag.startX;
        const dy = e.clientY - drag.startY;
        setRect({ ...rectRef.current, x: drag.origX + dx, y: drag.origY + dy });
      } else if (resize) {
        const dx = e.clientX - resize.startX;
        const dy = e.clientY - resize.startY;
        const { x, y } = rectRef.current;
        setRect({
          x,
          y,
          width: Math.max(240, Math.min(window.innerWidth - x - 8, resize.origW + dx)),
          height: Math.max(200, Math.min(window.innerHeight - y - 8, resize.origH + dy)),
        });
      }
    };
    const onUp = () => {
      if (dragRef.current || resizeRef.current) {
        dragRef.current = null;
        resizeRef.current = null;
        void ask("addons.saveWindowRect", {
          addonId: win.addonId,
          id: win.id,
          rect: rectRef.current,
        });
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [win.addonId, win.id]);

  if (isPhone) {
    const bubble = !phoneExpanded && (
      <button
        type="button"
        onClick={() => setPhoneExpanded(true)}
        className={cx(
          "pointer-events-auto flex max-w-[70vw] items-center gap-2 rounded-full border border-line bg-surface px-4 py-2 text-sm font-medium shadow-lg",
          !bubbles && "fixed right-4 bottom-20 z-40",
        )}
      >
        <span className="truncate">{win.title}</span>
        {win.title !== win.addonName && (
          <span className="truncate text-xs text-muted">{win.addonName}</span>
        )}
      </button>
    );
    return (
      <>
        {bubble && bubbles ? createPortal(bubble, bubbles) : bubble}
        <Sheet
          isOpen={phoneExpanded}
          onClose={() => {
            setPhoneExpanded(false);
            onClose();
          }}
          title={win.title}
          description={`From ${win.addonName}`}
        >
          <WindowContent win={win} />
        </Sheet>
      </>
    );
  }

  return (
    <div
      role="dialog"
      aria-label={`${win.title}, from ${win.addonName}`}
      style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
      className="fixed z-40 flex flex-col overflow-hidden rounded-2xl border border-line bg-card shadow-[var(--shadow-float)]"
    >
      <div
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest("button")) return;
          dragRef.current = { startX: e.clientX, startY: e.clientY, origX: rect.x, origY: rect.y };
        }}
        className="flex cursor-move select-none items-center justify-between gap-2 border-b border-hairline px-3 py-2"
      >
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{win.title}</p>
          <p className="truncate text-[11px] text-muted">From {win.addonName}</p>
        </div>
        <IconButton label={`Close ${win.title}`} onClick={onClose}>
          <X className="size-4" />
        </IconButton>
      </div>
      <WindowBody win={win} className="p-3" />
      <div
        aria-hidden
        onPointerDown={(e) => {
          e.stopPropagation();
          resizeRef.current = {
            startX: e.clientX,
            startY: e.clientY,
            origW: rect.width,
            origH: rect.height,
          };
        }}
        className="absolute right-0 bottom-0 size-4 cursor-nwse-resize"
      />
    </div>
  );
}

function isUserTyping(): boolean {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "TEXTAREA" || tag === "INPUT" || (el as HTMLElement).isContentEditable;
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
    const onResize = () => setScreen(currentScreen());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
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

      {windows.map((win) => {
        const close = () => void ask("addons.closeWindow", { addonId: win.addonId, id: win.id });
        const asNotice = win.pendingNotice || deferredPopups.has(win.key);
        if (asNotice) {
          return (
            <div
              key={win.key}
              role="status"
              className="fixed top-4 right-4 z-50 flex max-w-sm items-center gap-3 rounded-2xl border border-line bg-card px-4 py-3 shadow-[var(--shadow-float)]"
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
            </div>
          );
        }

        if (win.as === "floating") {
          return (
            <FloatingWindow
              key={win.key}
              win={win}
              isPhone={isPhone}
              app={screen}
              onClose={close}
            />
          );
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
              <div className="flex items-center justify-between gap-3 border-b border-hairline bg-surface px-4 py-3">
                <div className="min-w-0">
                  <h2 className="truncate text-base font-semibold">{win.title}</h2>
                  <p className="truncate text-xs text-muted">From {win.addonName}</p>
                </div>
                <IconButton label={`Close ${win.title}`} onClick={close}>
                  <X className="size-4" />
                </IconButton>
              </div>
              <WindowBody win={win} className="p-4" />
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
              <div
                role="dialog"
                aria-modal="true"
                aria-label={`${win.title}, from ${win.addonName}`}
                style={{
                  width: win.width ?? 480,
                  height: win.height ?? (win.kind === "frame" ? 480 : undefined),
                  maxWidth: "92vw",
                  maxHeight: "85dvh",
                }}
                className="relative z-10 flex flex-col overflow-hidden rounded-2xl border border-line bg-card shadow-[var(--shadow-float)]"
              >
                <div className="flex items-center justify-between gap-2 border-b border-hairline px-4 py-3">
                  <div className="min-w-0">
                    <h2 className="truncate text-base font-semibold">{win.title}</h2>
                    <p className="truncate text-xs text-muted">From {win.addonName}</p>
                  </div>
                  <IconButton label={`Close ${win.title}`} onClick={close}>
                    <X className="size-4" />
                  </IconButton>
                </div>
                <WindowBody win={win} className="p-4" />
              </div>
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
              <div className="flex min-h-13 items-center justify-between gap-2 border-b border-hairline py-1.5 pr-2.5 pl-4">
                <div className="min-w-0">
                  <h2 className="truncate text-sm font-semibold">{win.title}</h2>
                  <p className="truncate text-xs text-muted">From {win.addonName}</p>
                </div>
                <IconButton label={`Close ${win.title}`} size="sm" onClick={close}>
                  <X />
                </IconButton>
              </div>
              <WindowBody win={win} className="p-4" />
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
