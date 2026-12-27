import { Puzzle } from "lucide-react";
import { useEffect, useState } from "react";
import { ask, useIsWide } from "../../lib/engine";
import { Button, IconButton } from "../../ui/controls";
import { Menu, type MenuItem, Sheet } from "../../ui/overlays";
import { useStoryDraw } from "../addons/AddonDraw";
import { type AddonButtonItem, useAddonButtons, useAddonCommands } from "../addons/AddonPlace";
import { AddonIcon } from "../addons/addonIcon";
import { listCommands, registerCommand } from "./commands";

const asItem = (
  button: AddonButtonItem,
  chatId: string,
  messageId?: string,
  onPick?: () => void,
): MenuItem => ({
  label: button.badge ? `${button.label} (${button.badge})` : button.label,
  hint: button.addonName,
  icon: <AddonIcon icon={button.icon} />,
  onSelect: () => {
    onPick?.();
    void button.press(chatId, messageId);
  },
});

export function useAddonItems(place: "message.menu", chatId: string, messageId: string) {
  const disabled = useStoryDraw()?.drawData?.disabledAddonIds;
  return useAddonButtons(place, disabled).map((button) => asItem(button, chatId, messageId));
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
  const disabled = useStoryDraw()?.drawData?.disabledAddonIds;
  const buttons = useAddonButtons(place, disabled);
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

/** Story tray in the composer: small menu on tablet/desktop, bottom sheet on phone. */
export function AddonTray({ chatId, onPick }: { chatId: string; onPick?: () => void }) {
  const isWide = useIsWide();
  const [isOpen, setOpen] = useState(false);
  const disabled = useStoryDraw()?.drawData?.disabledAddonIds;
  const buttons = useAddonButtons("composer.menu", disabled);
  if (buttons.length === 0) return null;

  if (isWide) {
    return (
      <Menu items={buttons.map((button) => asItem(button, chatId, undefined, onPick))}>
        <IconButton label="Story addons" size="sm">
          <Puzzle />
        </IconButton>
      </Menu>
    );
  }

  return (
    <>
      <IconButton label="Story addons" size="sm" onClick={() => setOpen(true)}>
        <Puzzle />
      </IconButton>
      <Sheet isOpen={isOpen} onClose={() => setOpen(false)} title="Addons">
        <ul className="flex flex-col gap-1.5">
          {buttons.map((button) => (
            <li key={button.key}>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onPick?.();
                  void button.press(chatId);
                }}
                className="flex min-h-12 w-full items-center gap-3 rounded-control border border-hairline bg-surface/60 px-3.5 py-2.5 text-left transition-colors hover:bg-accent [&_svg]:size-4.5 [&_svg]:shrink-0 [&_svg]:text-muted touch:px-4 touch:py-3"
              >
                <AddonIcon icon={button.icon} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-text">
                    {button.label}
                  </span>
                  <span className="block truncate text-xs text-muted">{button.addonName}</span>
                </span>
                {button.badge && (
                  <span className="shrink-0 rounded-part bg-accent px-2 py-0.5 text-xs font-medium text-text tabular-nums">
                    {button.badge}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
    </>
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
