import { describe, expect, it } from "vitest";
import { normalizePassphrase } from "../src/lib/passphrase";
import { WORDS } from "../src/lib/words";

describe("the word list", () => {
  it("holds 1,295 different lowercase words of 3 to 5 letters", () => {
    expect(new Set(WORDS).size).toBe(1295);
    for (const word of WORDS) expect(word).toMatch(/^[a-z]{3,5}$/);
  });
});

describe("a passphrase the app once suggested", () => {
  const made = "giver-lapel-clump-prude-siren-dizzy";

  it("reads back the same however it was typed", () => {
    const words = made.split("-");
    expect(normalizePassphrase(made)).toBe(made);
    expect(normalizePassphrase(words.join(" "))).toBe(made);
    expect(normalizePassphrase(`  ${words.join(", ").toUpperCase()} `)).toBe(made);
    expect(normalizePassphrase(words.join(""))).toBe(made);
  });

  it("is told from a password of the person's own, which is left as typed", () => {
    for (const own of ["My Own Secret 42!", "xylophone"]) {
      expect(normalizePassphrase(own)).toBe(own);
    }
  });
});
