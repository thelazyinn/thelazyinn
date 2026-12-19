import { describe, expect, it } from "vitest";
import { generatePassphrase, normalizePassphrase } from "../src/lib/passphrase";
import { WORDS } from "../src/lib/words";

describe("the word list", () => {
  it("holds 1,295 different lowercase words of 3 to 5 letters", () => {
    expect(new Set(WORDS).size).toBe(1295);
    for (const word of WORDS) expect(word).toMatch(/^[a-z]{3,5}$/);
  });
});

describe("a suggested passphrase", () => {
  it("is six different listed words with dashes", () => {
    for (let i = 0; i < 100; i++) {
      const words = generatePassphrase().split("-");
      expect(words).toHaveLength(6);
      expect(new Set(words).size).toBe(6);
      for (const word of words) expect(WORDS).toContain(word);
    }
  });

  it("is different each time", () => {
    expect(new Set(Array.from({ length: 200 }, generatePassphrase)).size).toBe(200);
  });

  it("reads back the same however it was typed", () => {
    for (let i = 0; i < 100; i++) {
      const made = generatePassphrase();
      const words = made.split("-");
      expect(normalizePassphrase(made)).toBe(made);
      expect(normalizePassphrase(words.join(" "))).toBe(made);
      expect(normalizePassphrase(`  ${words.join(", ").toUpperCase()} `)).toBe(made);
      expect(normalizePassphrase(words.join(""))).toBe(made);
    }
  });

  it("leaves a passphrase of the person's own as typed", () => {
    for (const own of ["My Own Secret 42!", "xylophone"]) {
      expect(normalizePassphrase(own)).toBe(own);
    }
  });
});
