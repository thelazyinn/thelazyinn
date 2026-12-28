import type { OpenWindowInfo } from "@thelazyinn/core";
import { describe, expect, it } from "vitest";
import {
  chipsOf,
  newlyOpened,
  pageAt,
  pagesOf,
  wantsAttention,
} from "../src/screens/addons/stripLogic";

const win = (addonId: string, id: string, more: Partial<OpenWindowInfo> = {}): OpenWindowInfo => ({
  key: `${addonId}:${id}`,
  serial: 1,
  addonId,
  addonName: addonId,
  id,
  kind: "panel",
  as: "floating",
  title: id,
  data: null,
  remember: false,
  chatId: "c",
  pendingNotice: false,
  isAutoOpened: false,
  ...more,
});
const glance = (addonId: string, id = "g") => ({ key: `${addonId}:${id}`, addonId });

describe("the strip of addons on a phone", () => {
  it("reads the values of a view, wherever they stand in it", () => {
    expect(
      chipsOf({
        type: "column",
        children: [
          { type: "text", text: "Mira", style: "heading" },
          { type: "row", children: [{ type: "badge", text: "Wary", tone: "warning" }] },
          { type: "card", children: [{ type: "meter", label: "HP", value: 5, max: 20 }] },
          { type: "facts", items: [{ label: "Place", value: "Harbor" }] },
        ],
      }),
    ).toEqual([
      { text: "Wary", tone: "warning" },
      { text: "HP", value: "5", share: 0.25 },
      { text: "Place", value: "Harbor" },
    ]);
  });

  it("stops at what fits, and leaves out what the addon folded away", () => {
    const badge = (text: string) => ({ type: "badge" as const, text });
    expect(chipsOf({ type: "row", children: ["a", "b", "c", "d", "e"].map(badge) })).toHaveLength(
      4,
    );
    expect(chipsOf({ type: "fold", title: "More", children: [badge("a")] })).toEqual([]);
    expect(
      chipsOf({
        type: "facts",
        items: ["a", "b", "c", "d", "e"].map((label) => ({ label, value: "1" })),
      }),
    ).toHaveLength(4);
  });

  it("puts an addon's open window and its glance on one page", () => {
    const pages = pagesOf(
      [win("rpg", "dice"), win("notes", "list")],
      [glance("rpg"), glance("mood")],
    );
    expect(pages.map((page) => [page.key, page.window?.id, page.glance?.key])).toEqual([
      ["rpg:dice", "dice", "rpg:g"],
      ["glance:mood:g", undefined, "mood:g"],
      ["notes:list", "list", undefined],
    ]);
  });

  it("keeps a second window of the same addon on a page of its own", () => {
    const pages = pagesOf([win("rpg", "dice"), win("rpg", "bag")], [glance("rpg")]);
    expect(pages.map((page) => page.glance?.key)).toEqual(["rpg:g", undefined]);
  });

  it("stays with the addon when its window opens or closes", () => {
    const glances = [glance("rpg"), glance("mood")];
    const wanted = { key: "mood:window", addonId: "mood" };
    expect(pageAt(pagesOf([win("mood", "window")], glances), wanted)).toBe(1);
    expect(pageAt(pagesOf([], glances), wanted)).toBe(1);
    expect(pageAt(pagesOf([], [glance("rpg")]), wanted)).toBe(0);
    expect(pageAt([], undefined)).toBe(0);
  });

  it("shows the latest window once, so turning the phone doesn't unfold it again", () => {
    const open = [win("a", "old", { serial: 3 }), win("b", "new", { serial: 5 })];
    expect(newlyOpened(open, 2)?.id).toBe("new");
    expect(newlyOpened(open, 5)).toBeUndefined();
  });

  it("only unfolds for a window that was just opened", () => {
    expect(wantsAttention(win("a", "b"))).toBe(true);
    expect(wantsAttention(win("a", "b", { isAutoOpened: true }))).toBe(true);
    expect(wantsAttention(win("a", "b", { remember: true }))).toBe(true);
    expect(wantsAttention(win("a", "b", { remember: true, isAutoOpened: true }))).toBe(false);
  });
});
