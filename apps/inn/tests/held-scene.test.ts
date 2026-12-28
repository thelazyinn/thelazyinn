import { describe, expect, it } from "vitest";
import { createHeldScene } from "../src/screens/voice/heldScene";

const scene = (after: string | null, ...ids: string[]) => ({
  after,
  sounds: ids.map((id) => ({ id })),
});

describe("a new background", () => {
  it("is heard at once while nobody answers", () => {
    const held = createHeldScene();
    expect(held.now()).toBeUndefined();
    held.arrive(scene("m1", "inn"));
    expect(held.now()).toEqual(["inn"]);
  });

  it("is heard at once for where the story stood, also when an answer already began", () => {
    const held = createHeldScene(["old"]);
    held.begin();
    held.arrive(scene("old", "inn"));
    expect(held.now()).toEqual(["inn"]);
    held.arrive(scene("m2", "rain"));
    expect(held.now()).toEqual(["inn"]);
  });

  it("waits until the reply it belongs to was heard", () => {
    const held = createHeldScene();
    held.arrive(scene("m1", "inn"));
    held.begin();
    held.arrive(scene("m2", "rain"));
    expect(held.now()).toEqual(["inn"]);
    held.heard("m2");
    expect(held.now()).toEqual(["rain"]);
  });

  it("comes in the order of the replies, when the next is written ahead", () => {
    const held = createHeldScene();
    held.begin();
    held.arrive(scene("m2", "rain"));
    held.arrive(scene("m3", "cave"));
    held.heard("m2");
    expect(held.now()).toEqual(["rain"]);
    held.heard("m3");
    expect(held.now()).toEqual(["cave"]);
  });

  it("is heard at once when it arrives after its reply, also while the next is on its way", () => {
    const held = createHeldScene();
    held.begin();
    held.heard("m2");
    held.arrive(scene("m2", "rain"));
    expect(held.now()).toEqual(["rain"]);
  });

  it("doesn't tell of what the person cut off, until they heard an answer to the end", () => {
    const held = createHeldScene();
    held.arrive(scene("m1", "inn"));
    held.begin();
    // They cut in, so neither `heard` nor `end` follows.
    held.arrive(scene("m2", "rain"));
    expect(held.now()).toEqual(["inn"]);
    held.begin();
    expect(held.now()).toEqual(["inn"]);
    held.end();
    expect(held.now()).toEqual(["rain"]);
  });

  it("belongs to no reply when the sounds are turned off", () => {
    const held = createHeldScene();
    held.arrive(scene("m1", "inn"));
    held.begin();
    held.arrive(scene("m2", "rain"));
    held.arrive(scene(null));
    held.end();
    expect(held.now()).toEqual([]);
  });
});
