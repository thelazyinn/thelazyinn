import type { MenuCommand } from "@thelazyinn/platform";
import { platform } from "./engine";
import { go, isCovered } from "./nav";

/** These already have a shortcut that the screens listen for, so the menu uses the same way in. */
const press = (key: string) =>
  window.dispatchEvent(new KeyboardEvent("keydown", { key, metaKey: true, cancelable: true }));

/** An open sheet or question may hold typed text, so the page under it stays. */
const open =
  (...path: Parameters<typeof go>) =>
  () => {
    if (!isCovered()) go(...path);
  };

const COMMANDS: Record<MenuCommand, () => void> = {
  newStory: open("stories", "new"),
  newCharacter: open("library", "characters", "new"),
  settings: open("settings"),
  stories: open("stories"),
  library: open("library"),
  discover: open("discover"),
  addons: open("addons"),
  storyList: () => press("b"),
  storyDetails: () => press("\\"),
  search: () => press("k"),
};

/** Does what is chosen in the menu bar of a Mac. */
export const watchMenu = (): (() => void) =>
  platform.desktop?.onMenuCommand((command) => COMMANDS[command]()) ?? (() => {});
