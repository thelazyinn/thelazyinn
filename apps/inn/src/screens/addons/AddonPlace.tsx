import { useMemo } from "react";
import { ask } from "../../lib/engine";
import { useFeedback } from "../../ui/overlays";
import { isRunning, useAddonList } from "./addonStore";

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
  badge: string | undefined;
  press(chatId: string, messageId?: string): Promise<boolean>;
};

export function useAddonButtons(
  place: ButtonPlace,
  disabledAddonIds: readonly string[] = [],
): AddonButtonItem[] {
  const { list } = useAddonList();
  const { attempt } = useFeedback();
  const mapped: "tray" | "message.menu" | null =
    place === "message.menu"
      ? "message.menu"
      : place === "story.menu" || place === "composer.menu"
        ? "tray"
        : null;
  const disabledKey = disabledAddonIds.join("\n");
  return useMemo(() => {
    if (mapped === null) return [];
    const disabled = new Set(disabledKey ? disabledKey.split("\n") : []);
    return (list ?? [])
      .filter(
        (addon) =>
          isRunning(addon) && addon.manifest.worksIn.includes("story") && !disabled.has(addon.id),
      )
      .flatMap((addon) =>
        addon.buttons
          .filter((button) => button.place === mapped)
          .map((button) => ({
            key: `${addon.id}:${button.id}`,
            label: button.label,
            addonName: addon.name,
            icon: button.icon,
            badge: button.badge,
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
      );
  }, [list, mapped, disabledKey, attempt]);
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
