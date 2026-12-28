import type { OpenWindowInfo } from "@thelazyinn/core";
import type { Action, JsonValue, View } from "@thelazyinn/sdk";
import { useCallback, useEffect, useRef, useState } from "react";
import { ask, useEngineEvent } from "../../lib/engine";
import { describeError } from "../../lib/errors";
import { Button } from "../../ui/controls";
import { Loading } from "../../ui/layout";
import { AddonView } from "./AddonView";
import { OwnPanel } from "./OwnPanel";

/** Addons whose frame didn't open last time. They stay closed until the app starts again. */
export const blocked = new Set<string>();

export type OpenPanel = {
  addonId: string;
  panelId: string;
  chatId: string | null;
  data?: JsonValue;
};

export function isUserTyping(): boolean {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "TEXTAREA" || tag === "INPUT" || (el as HTMLElement).isContentEditable;
}

export function PanelBody({ open }: { open: OpenPanel }) {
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
  useEngineEvent("changed", ({ what, ids }) => {
    // Undo, swipes and branches bring back what the addon kept at that point.
    if (what === "messages" && open.chatId && ids.includes(open.chatId)) void load();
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

/** `fill`: the window has its own size, and a frame takes all of it. Else it can have a `height`. */
export function WindowContent({
  win,
  fill = false,
  height,
}: {
  win: OpenWindowInfo;
  fill?: boolean;
  height?: number;
}) {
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
        {...(height !== undefined && { height })}
        onAnswer={(value) => close(value)}
        onClose={() => close()}
      />
    );
  }
  return (
    <PanelBody
      open={{
        addonId: win.addonId,
        panelId: win.id,
        chatId: win.chatId,
        data: win.data,
      }}
    />
  );
}
