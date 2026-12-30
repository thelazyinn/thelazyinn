import type { MenuItemConstructorOptions } from "electron";
import { describe, expect, it, vi } from "vitest";
import { menuTemplate } from "../electron/menu.js";

const items = (menu: MenuItemConstructorOptions[]) =>
  menu.flatMap(({ submenu }) => (Array.isArray(submenu) ? submenu : []));

describe("the menu bar of a Mac", () => {
  it("offers what the app can do, each with its own shortcut", () => {
    const run = vi.fn();
    const all = items(menuTemplate(run, vi.fn()));
    const keys = all.flatMap(({ accelerator }) => (accelerator ? [accelerator] : []));
    expect(new Set(keys).size).toBe(keys.length);
    const newStory = all.find(({ label }) => label === "New Story…");
    newStory?.click?.(undefined as never, undefined, undefined as never);
    expect(run).toHaveBeenCalledWith("newStory");
  });

  it("keeps the usual editing and window menus", () => {
    const roles = menuTemplate(vi.fn(), vi.fn()).map(({ role }) => role);
    expect(roles).toEqual(["appMenu", "fileMenu", "editMenu", "viewMenu", "windowMenu", "help"]);
  });
});
