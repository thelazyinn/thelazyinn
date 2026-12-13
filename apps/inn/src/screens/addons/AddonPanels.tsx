import type { AddonAction, View } from "@thelazyinn/sdk";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ask, useEngineEvent, useIsWide } from "../../lib/engine";
import { describeError } from "../../lib/errors";
import { go, parsePlace } from "../../lib/nav";
import { Button } from "../../ui/controls";
import { Loading } from "../../ui/layout";
import { Sheet, useFeedback } from "../../ui/overlays";
import { AddonView } from "./AddonView";
import { reloadAddons, useAddonList } from "./addonStore";
import { noticeText, Throttle } from "./notices";
import { OPEN_NOTE, OwnPanel } from "./OwnPanel";

export const OWN_PANEL = "$own";
type Open = { addonId: string; panelId: string; chatId: string | null };

let current: Open | null = null;
const listeners = new Set<() => void>();
const blocked = new Set<string>();
const set = (next: Open | null) => {
  current = next;
  for (const listener of listeners) listener();
};

/** Opens an addon's panel in a side sheet. `chatId` is the open story, if any. */
export function openAddonPanel(addonId: string, panelId: string, chatId: string | null): void {
  set({ addonId, panelId, chatId });
}

const currentStory = (): string | null => {
  const place = parsePlace(window.location.hash);
  return place.tab === "story" ? (place.rest[0] ?? null) : null;
};

function PanelBody({ open }: { open: Open }) {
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
      });
      if (mine === run.current) setState({ view });
    } catch (error) {
      if (mine === run.current) setState({ error });
    }
  }, [open]);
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
  const onAction = async (action: AddonAction) => {
    await ask("addons.panelAction", { ...open, action });
    await load();
  };
  if (state.error) {
    const { title, help } = describeError(state.error);
    return (
      <div className="flex flex-col items-start gap-2">
        <p className="font-medium">{title}</p>
        {help && <p className="text-sm text-muted">{help}</p>}
        <Button onClick={() => void load()}>Try again</Button>
      </div>
    );
  }
  if (state.view === undefined) return <Loading />;
  if (state.view === null) return <p className="text-sm text-muted">Nothing to show right now.</p>;
  return <AddonView addonId={open.addonId} view={state.view} onAction={onAction} />;
}

/** Mount once in the app shell. Opens panels, and shows what addons ask of the screen. */
export function AddonPanelHost() {
  const open = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
  const { list } = useAddonList();
  const isWide = useIsWide();
  const { toast, confirm, showError } = useFeedback();
  const throttle = useRef(new Throttle());
  const questions = useRef<Promise<unknown>>(Promise.resolve());
  const noted = useRef(false);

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
    else if (event.kind === "openPanel")
      openAddonPanel(event.addonId, event.panelId, currentStory());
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
    if (!throttle.current.allows(`${event.addonId ?? ""}:${event.code}`)) return;
    if (event.code === "ADDON_LIMIT") {
      void queue(async () => {
        const yes = await confirm({
          title: `${name} used up its AI requests`,
          text: "It reached the limit set for it. You can raise the limit, or leave it as it is.",
          yes: "Raise the limit",
        });
        if (yes && event.addonId) go("settings", "addons", event.addonId);
      });
      return;
    }
    const text = noticeText(event.code, name, event.details?.message);
    if (text) toast(text);
  });

  const addon = list?.find((a) => a.id === open?.addonId);
  const ownPanel = open?.panelId === OWN_PANEL;
  const title = !open
    ? ""
    : ownPanel
      ? (addon?.manifest.panel?.title ?? "Panel")
      : (addon?.panels.find((p) => p.id === open.panelId)?.title ?? "Panel");
  return (
    <Sheet
      isOpen={open !== null}
      onClose={() => set(null)}
      title={title}
      description={addon ? `From ${addon.name}` : undefined}
      side
    >
      {open && !addon && list && (
        <p className="text-sm text-muted">This addon isn't installed any more.</p>
      )}
      {open && addon && ownPanel && blocked.has(addon.id) && (
        <p className="text-sm text-muted">
          This panel didn't open last time, so it stays closed until you restart the app.
        </p>
      )}
      {open && addon && ownPanel && !blocked.has(addon.id) && (
        <OwnPanel
          addonId={addon.id}
          fitsPhone={addon.manifest.panel?.fitsPhone ?? false}
          isWide={isWide}
        />
      )}
      {open && addon && !ownPanel && <PanelBody open={open} />}
    </Sheet>
  );
}
