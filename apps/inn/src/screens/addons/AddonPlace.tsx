import type { AddonAction } from "@thelazyinn/sdk";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ask, type RequestResult, toError, useEngineEvent } from "../../lib/engine";
import { describeError } from "../../lib/errors";
import { Button } from "../../ui/controls";
import { useFeedback } from "../../ui/overlays";
import { AddonView } from "./AddonView";
import { type AddonInfo, isRunning, useAddonList } from "./addonStore";

type View = RequestResult<"addons.card">;
type Place = "composer.above" | "message.footer";

function AddonCard({
  addon,
  cardId,
  chatId,
  messageId,
  isVisible,
}: {
  addon: AddonInfo;
  cardId: string;
  chatId: string;
  messageId: string | undefined;
  isVisible: boolean;
}) {
  const [state, setState] = useState<{ view?: View; error?: unknown }>({});
  const run = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const input = { addonId: addon.id, cardId, chatId, ...(messageId && { messageId }) };

  const load = useCallback(async () => {
    run.current += 1;
    const mine = run.current;
    try {
      const view = await ask("addons.card", {
        addonId: addon.id,
        cardId,
        chatId,
        ...(messageId && { messageId }),
      });
      if (mine === run.current) setState({ view });
    } catch (error) {
      if (mine === run.current) setState({ error });
    }
  }, [addon.id, cardId, chatId, messageId]);

  const later = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void load(), 300);
  }, [load]);

  useEffect(() => {
    if (isVisible) void load();
    return () => {
      run.current += 1;
      clearTimeout(timer.current);
    };
  }, [isVisible, load]);

  useEngineEvent("addon", (event) => {
    if (isVisible && event.addonId === addon.id && event.kind === "refresh") later();
  });
  useEngineEvent("changed", ({ what, ids }) => {
    if (isVisible && what === "messages" && ids.includes(chatId)) later();
  });

  if (state.error) {
    return (
      <p className="flex items-center gap-2 text-xs text-muted">
        {addon.name} couldn't draw this. {describeError(toError(state.error)).help}
        <Button look="quiet" className="min-h-8 px-2" onClick={() => void load()}>
          Try again
        </Button>
      </p>
    );
  }
  if (!state.view) return null;
  const onAction = async (action: AddonAction) => {
    await ask("addons.cardAction", { ...input, action });
    await load();
  };
  return (
    <div className="rounded-xl border border-line bg-card p-2.5">
      <p className="mb-1.5 text-[11px] font-medium text-muted">{addon.name}</p>
      <AddonView addonId={addon.id} view={state.view} onAction={onAction} />
    </div>
  );
}

function Lazy({ children }: { children: (isVisible: boolean) => React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [isVisible, setIsVisible] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || isVisible) return;
    const watcher = new IntersectionObserver(
      ([entry]) => entry?.isIntersecting && setIsVisible(true),
    );
    watcher.observe(element);
    return () => watcher.disconnect();
  }, [isVisible]);
  return <div ref={ref}>{children(isVisible)}</div>;
}

/** Everything the enabled addons draw in one spot. A card without a view shows nothing. */
export function AddonPlace({
  place,
  chatId,
  messageId,
}: {
  place: Place;
  chatId: string;
  messageId?: string;
}) {
  const { list } = useAddonList();
  const cards = (list ?? [])
    .filter(isRunning)
    .flatMap((addon) =>
      addon.cards.filter((card) => card.place === place).map((card) => ({ addon, card })),
    );
  if (cards.length === 0) return null;
  const draw = (isVisible: boolean) =>
    cards.map(({ addon, card }) => (
      <AddonCard
        key={`${addon.id}:${card.id}`}
        addon={addon}
        cardId={card.id}
        chatId={chatId}
        messageId={messageId}
        isVisible={isVisible}
      />
    ));
  return (
    <div className="flex flex-col gap-2">
      {place === "message.footer" ? <Lazy>{draw}</Lazy> : draw(true)}
    </div>
  );
}

type ButtonPlace =
  | "message.menu"
  | "message.footer"
  | "composer.menu"
  | "story.menu"
  | "composer.above";

export type AddonButtonItem = {
  key: string;
  label: string;
  addonName: string;
  icon: string | undefined;
  press(chatId: string, messageId?: string): Promise<boolean>;
};

export function useAddonButtons(place: ButtonPlace): AddonButtonItem[] {
  const { list } = useAddonList();
  const { attempt } = useFeedback();
  return useMemo(
    () =>
      (list ?? []).filter(isRunning).flatMap((addon) =>
        addon.buttons
          .filter((button) => button.place === place)
          .map((button) => ({
            key: `${addon.id}:${button.id}`,
            label: button.label,
            addonName: addon.name,
            icon: button.icon,
            press: (chatId: string, messageId?: string) =>
              attempt(() =>
                ask("addons.press", {
                  addonId: addon.id,
                  buttonId: button.id,
                  chatId,
                  ...(messageId && { messageId }),
                }),
              ),
          })),
      ),
    [list, place, attempt],
  );
}

export type AddonCommandItem = {
  key: string;
  name: string;
  description: string;
  usage: string | undefined;
  addonId: string;
  addonName: string;
};

export function useAddonCommands(): AddonCommandItem[] {
  const { list } = useAddonList();
  return useMemo(
    () =>
      (list ?? []).filter(isRunning).flatMap((addon) =>
        addon.commands.map((command) => ({
          key: `${addon.id}:${command.name}`,
          name: command.name,
          description: command.description,
          usage: command.usage,
          addonId: addon.id,
          addonName: addon.name,
        })),
      ),
    [list],
  );
}
