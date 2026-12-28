import { describe, expect, it } from "vitest";
import { joinLooks, splitLooks } from "../src/cards/looks.js";
import { dress, joinTags, kindByName } from "../src/pictures/styles.js";

describe("looks in two parts", () => {
  it("splits at the outfit line and joins it back", () => {
    const both = "Tall, red hair\nUsually wears: a grey coat";
    expect(splitLooks(both)).toEqual({ features: "Tall, red hair", outfit: "a grey coat" });
    expect(joinLooks(splitLooks(both))).toBe(both);
    expect(joinLooks({ features: "", outfit: "a coat" })).toBe("Usually wears: a coat");
  });

  it("keeps an old text whole", () => {
    const old = "Tall. Red hair. Usually in a coat.";
    expect(splitLooks(old)).toEqual({ features: old, outfit: "" });
    expect(joinLooks(splitLooks(old))).toBe(old);
  });
});

describe("prompt styles", () => {
  it("tells the kind of model by its name", () => {
    for (const [name, kind] of [
      ["ponyDiffusionV6XL.safetensors", "pony"],
      ["waiIllustriousSDXL_v150", "illustrious"],
      ["animagine-xl-4.0", "animagine"],
      ["qwen_image_edit_2511", "instructions"],
      ["flux2-dev", "instructions"],
      ["flux1-schnell", "sentences"],
      ["my-model", undefined],
    ] as const) {
      expect(kindByName(name)).toBe(kind);
    }
  });

  it("adds the usual tags once", () => {
    expect(dress("pony", "score_9, 1girl")).toBe("score_8_up, score_7_up, score_9, 1girl");
    expect(dress("sentences", "A cup of tea.")).toBe("A cup of tea.");
    expect(joinTags("text, lowres", "Text, rain")).toBe("text, lowres, rain");
  });
});
