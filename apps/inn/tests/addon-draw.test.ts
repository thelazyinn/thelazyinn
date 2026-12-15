import { describe, expect, it } from "vitest";
import type { ResolvedMark } from "../src/screens/addons/AddonDraw";
import { classifyParts, type MinimalPartRule, matchesWhen } from "../src/screens/addons/drawLogic";
import { remarkDialogue } from "../src/screens/story/dialogue";
import { remarkMarks } from "../src/screens/story/marks";

type MdNode = {
  type: string;
  value?: string;
  children?: MdNode[];
  position?: { start?: { offset?: number }; end?: { offset?: number } };
  data?: { hName?: string; hProperties?: Record<string, string> };
};

describe("draw when & part composition", () => {
  it("matches all six When fields cleanly", () => {
    expect(matchesWhen(undefined, undefined)).toBe(true);
    expect(matchesWhen({ role: "assistant" }, undefined)).toBe(false);
    expect(
      matchesWhen(
        {
          role: "assistant",
          participantId: "p1",
          characterId: "c1",
          isLatest: true,
          tool: "roll_dice",
          addonId: "rpg.tools",
        },
        {
          role: "assistant",
          participantId: "p1",
          characterId: "c1",
          isLatest: true,
          tool: "roll_dice",
          addonId: "rpg.tools",
        },
      ),
    ).toBe(true);
    expect(matchesWhen({ isLatest: true }, { role: "assistant", isLatest: false })).toBe(false);
    expect(matchesWhen({ characterId: "other" }, { role: "assistant", characterId: "c1" })).toBe(
      false,
    );
  });

  it("applies section 15 order rules: hide/replace last wins, wrap order preserved, allowHide guarded", () => {
    const addon = (id: string, parts: MinimalPartRule[]) => ({ id, parts });
    const list = [
      addon("a1", [
        { id: "r1", part: "message.body", how: "hide" },
        { id: "r2", part: "message.body", how: "wrap" },
        { id: "r3", part: "message.body", how: "before" },
      ]),
      addon("a2", [
        { id: "r4", part: "message.body", how: "replace" },
        { id: "r5", part: "message.body", how: "wrap" },
        { id: "r6", part: "message.body", how: "after" },
      ]),
    ];

    const res = classifyParts(list, "message.body", { role: "assistant" }, true);
    expect(res.isHidden).toBe(false);
    expect(res.replacedBy?.addon.id).toBe("a2");
    expect(res.wrappers.map((w) => w.addon.id)).toEqual(["a1", "a2"]);
    expect(res.before.map((b) => b.addon.id)).toEqual(["a1"]);
    expect(res.after.map((a) => a.addon.id)).toEqual(["a2"]);

    // When hide comes last, hide wins; when allowHide is false (e.g. chat.box without takeover), hide is ignored.
    const boxList = [addon("a1", [{ id: "h", part: "chat.box", how: "hide" }])];
    expect(classifyParts(boxList, "chat.box", undefined, false).isHidden).toBe(false);
    expect(classifyParts(boxList, "chat.box", undefined, true).isHidden).toBe(true);
  });
});

describe("remarkMarks", () => {
  it("splits text nodes at UTF-16 boundaries without breaking dialogue quotes", () => {
    const source = 'He read ||"Secret"|| quietly.';
    const marks: ResolvedMark[] = [
      {
        addonId: "test.letters",
        markId: "m1",
        start: 8,
        end: 20,
        style: { blur: true },
        tip: "Secret",
      },
    ];
    const tree: MdNode = {
      type: "root",
      children: [
        {
          type: "paragraph",
          children: [
            {
              type: "text",
              value: source,
              position: { start: { offset: 0 }, end: { offset: source.length } },
            },
          ],
        },
      ],
    };
    remarkMarks(marks)(tree);
    remarkDialogue()(tree);
    const kids = tree.children?.[0]?.children ?? [];
    expect(kids.map((n) => n.type)).toEqual(["text", "innMark", "text"]);
    expect(kids[0]?.value).toBe("He read ");
    expect(kids[1]?.data?.hName).toBe("inn-mark");
    expect(kids[1]?.children?.map((c) => [c.value, c.data?.hName])).toEqual([
      ["||", undefined],
      ['"Secret"', "q"],
      ["||", undefined],
    ]);
    expect(kids[2]?.value).toBe(" quietly.");
  });
});
