import { Puzzle } from "lucide-react";
import { useEffect } from "react";
import { ask } from "../../lib/engine";
import { Button, IconButton } from "../../ui/controls";
import { Menu, type MenuItem } from "../../ui/overlays";
import { OWN_PANEL, openAddonPanel } from "../addons/AddonPanels";
import { type AddonButtonItem, useAddonButtons, useAddonCommands } from "../addons/AddonPlace";
import { AddonIcon } from "../addons/addonIcon";
import { isRunning, useAddonList } from "../addons/addonStore";
import { listCommands, registerCommand } from "./commands";

const asItem = (button: AddonButtonItem, chatId: string, messageId?: string): MenuItem => ({
  label: button.label,
  hint: button.addonName,
  icon: <AddonIcon icon={button.icon} />,
  onSelect: () => void button.press(chatId, messageId),
});

export function useAddonItems(place: "message.menu", chatId: string, messageId: string) {
  return useAddonButtons(place).map((button) => asItem(button, chatId, messageId));
}

/** Buttons addons put in a row of their own. */
export function AddonButtons({
  place,
  chatId,
  messageId,
}: {
  place: "message.footer" | "composer.above";
  chatId: string;
  messageId?: string;
}) {
  const buttons = useAddonButtons(place);
  if (buttons.length === 0) return null;
  return (
    <div className="my-2 flex flex-wrap gap-2 font-sans">
      {buttons.map((button) => (
        <Button
          key={button.key}
          title={button.addonName}
          onClick={() => void button.press(chatId, messageId)}
        >
          <AddonIcon icon={button.icon} />
          {button.label}
        </Button>
      ))}
    </div>
  );
}

/** The open story's addon menu: their panels and buttons. Hidden when there are none. */
export function AddonMenu({
  place,
  chatId,
}: {
  place: "story.menu" | "composer.menu";
  chatId: string;
}) {
  const buttons = useAddonButtons(place);
  const { list } = useAddonList();
  const panels =
    place === "story.menu"
      ? (list ?? []).filter(isRunning).flatMap((addon) =>
          [
            ...addon.panels,
            ...(addon.hasOwnPanel
              ? [
                  {
                    id: OWN_PANEL,
                    title: addon.manifest.panel?.title ?? addon.name,
                    icon: undefined,
                  },
                ]
              : []),
          ].map(
            (panel): MenuItem => ({
              label: panel.title,
              hint: addon.name,
              icon: <AddonIcon icon={panel.icon} />,
              onSelect: () => openAddonPanel(addon.id, panel.id, chatId),
            }),
          ),
        )
      : [];
  const items = [...panels, ...buttons.map((button) => asItem(button, chatId))];
  if (items.length === 0) return null;
  return (
    <Menu items={items}>
      <IconButton label="Addons">
        <Puzzle />
      </IconButton>
    </Menu>
  );
}

/** Puts addon commands in the `/` list. The app's own commands keep their names. */
export function useCommandsFromAddons(): void {
  const commands = useAddonCommands();
  useEffect(() => {
    const taken = new Set(listCommands().map((command) => command.name));
    const removers = commands
      .filter((command) => !taken.has(command.name))
      .map((command) =>
        registerCommand({
          name: command.name,
          hint: `${command.description} (${command.addonName})`,
          ...(command.usage && { argument: command.usage }),
          run: async ({ chatId }, args) => {
            await ask("addons.command", {
              addonId: command.addonId,
              name: command.name,
              args,
              chatId,
            });
          },
        }),
      );
    return () => {
      for (const remove of removers) remove();
    };
  }, [commands]);
}
