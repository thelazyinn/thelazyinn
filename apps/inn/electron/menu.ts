import type { MenuCommand } from "@thelazyinn/platform";
import type { MenuItemConstructorOptions } from "electron";

const GUIDE = "https://thelazyinn.app/docs/";

/** The menu bar of a Mac: what the app can do, with its shortcuts, beside the usual system items. */
export function menuTemplate(
  run: (command: MenuCommand) => void,
  open: (url: string) => void,
): MenuItemConstructorOptions[] {
  const item = (label: string, command: MenuCommand, accelerator?: string) => ({
    label,
    ...(accelerator && { accelerator }),
    click: () => run(command),
  });
  const line = { type: "separator" } as const;
  return [
    {
      role: "appMenu",
      submenu: [
        { role: "about" },
        line,
        item("Settings…", "settings", "Cmd+,"),
        line,
        { role: "services" },
        line,
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        line,
        { role: "quit" },
      ],
    },
    {
      role: "fileMenu",
      submenu: [
        item("New Story…", "newStory", "Cmd+N"),
        item("New Character", "newCharacter", "Cmd+Shift+N"),
        line,
        { role: "close" },
      ],
    },
    { role: "editMenu" },
    {
      role: "viewMenu",
      submenu: [
        item("Stories", "stories", "Cmd+1"),
        item("Library", "library", "Cmd+2"),
        item("Discover", "discover", "Cmd+3"),
        item("Addons", "addons", "Cmd+4"),
        line,
        item("Find Anything…", "search", "Cmd+K"),
        item("Show or Hide Story List", "storyList", "Cmd+B"),
        item("Show or Hide Story Details", "storyDetails", "Cmd+\\"),
        line,
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        line,
        { role: "togglefullscreen" },
      ],
    },
    { role: "windowMenu" },
    { role: "help", submenu: [{ label: "The Lazy Inn Guide", click: () => open(GUIDE) }] },
  ];
}
