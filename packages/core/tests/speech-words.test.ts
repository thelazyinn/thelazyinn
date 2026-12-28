import { describe, expect, it } from "vitest";
import { FIRST, LATER, nextCut, placeAfterChange, speakable } from "../src/speech/words.js";

describe("what is read out", () => {
  it("leaves out the marks that only style the text", () => {
    expect(speakable('*She smiles.* **"Come in,"** she says — `quietly`.')).toBe(
      'She smiles. "Come in," she says — quietly.',
    );
    expect(
      speakable("# The Inn\n\n> An old sign.\n- one\n1. two\n\n---\n\nsnake_case _soft_"),
    ).toBe("The Inn\n\nAn old sign.\n\none\n\ntwo\n\nsnake_case soft");
  });

  it("leaves out code, tags, pictures and addresses, and keeps their words", () => {
    expect(
      speakable(
        "Before.\n```js\nlet x\n```\n<div class='a'>Kept &amp; read</div> ![pic](a.png) [a link](https://x.y) <!-- no -->",
      ),
    ).toBe("Before.\n\nKept & read a link");
  });

  it("leaves out a speaker's name at the start of a line", () => {
    expect(speakable("**Mara:** Hello.\nNote: this stays.", { names: ["Mara"] })).toBe(
      "Hello.\n\nNote: this stays.",
    );
  });

  it("can read only what is said", () => {
    const only = (text: string) => speakable(text, { onlyDialogue: true });
    expect(only('*He nods.* "Sit down," he says. “Now.”')).toBe("Sit down, Now.");
    expect(only("The rain falls.")).toBe("");
    expect(only("*waves* Hello there! *sits*")).toBe("Hello there!");
  });
});

describe("where a stretch ends", () => {
  const story = `Mara looks up from the ledger and sets her pen down. "Mr. Hale, you came." ${"She pours the tea slowly. ".repeat(40)}`;

  it("starts soon, and never in the middle of a sentence or a quotation", () => {
    const first = nextCut(story, 0, FIRST, false);
    expect(story.slice(0, first ?? 0)).toBe("Mara looks up from the ledger and sets her pen down.");
    const quoted =
      'Then she said it. "Wait. I have waited here for so long. Do not go." He stayed.';
    const cut = nextCut(quoted, 0, { least: 20, most: 240 }, false);
    expect(quoted.slice(0, cut ?? 0)).toMatch(/Do not go\."$/);
  });

  it("waits while a reply could still go on, and takes the rest once it is done", () => {
    expect(nextCut("Half a sentence", 0, FIRST, false)).toBeNull();
    expect(nextCut("The price is 3.", 0, { least: 1, most: 240 }, false)).toBeNull();
    expect(nextCut("Half a sentence", 0, FIRST, true)).toBe(15);
  });

  it("covers the whole text, each stretch within its size", () => {
    let at = 0;
    let isFirst = true;
    let all = "";
    for (;;) {
      const size = isFirst ? FIRST : LATER;
      const end = nextCut(story, at, size, true);
      if (end === null) break;
      expect(end - at).toBeLessThanOrEqual(size.most);
      all += story.slice(at, end);
      at = end;
      isFirst = false;
    }
    expect(all).toBe(story);
  });

  it("cuts a sentence that never ends", () => {
    const endless = "word ".repeat(400);
    const cut = nextCut(endless, 0, LATER, true) ?? 0;
    expect(cut).toBeLessThanOrEqual(LATER.most);
    expect(cut).toBeGreaterThan(0);
  });
});

describe("a text changed while it is read", () => {
  const old = "The door opens. Mara steps in. She sits.";
  const at = old.indexOf(" She sits.");

  it("goes on where it was when the change comes later", () => {
    expect(placeAfterChange(old, at, "The door opens. Mara steps in. She waits.")).toBe(at);
  });

  it("goes on after the last sentence that was read when text before it changed", () => {
    const now = "The old door creaks open. Mara steps in. She sits.";
    expect(now.slice(placeAfterChange(old, at, now))).toBe(" She sits.");
  });

  it("otherwise starts again at the first sentence that differs", () => {
    const now = "The door opens. Nobody is there. The wind howls.";
    expect(now.slice(placeAfterChange(old, at, now)).trim()).toBe(
      "Nobody is there. The wind howls.",
    );
  });
});
