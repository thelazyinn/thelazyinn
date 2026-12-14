import { describe, expect, it } from "vitest";
import { plainPreview } from "../src/screens/story/format";

describe("story list preview", () => {
  it("leaves out the marks that style words, and keeps the words", () => {
    expect(plainPreview("*A long pause.* **Well**, _she_ said.\n\n> quoted")).toBe(
      "A long pause. Well, she said. quoted",
    );
    expect(plainPreview("*Cut off in the mid")).toBe("Cut off in the mid");
    expect(plainPreview("a snake_case word, 3 < 4")).toBe("a snake_case word, 3 < 4");
  });
});
