import { expect, it } from "vitest";
import { DENSITY, kindOf, STORY_USUAL, storyType, textScaleOf } from "../src/lib/sizes";

it("tells phones, tablets and computers apart, whichever way they are held", () => {
  expect(kindOf({ isTouch: true, width: 402, height: 874 })).toBe("phone");
  expect(kindOf({ isTouch: true, width: 874, height: 402 })).toBe("phone");
  expect(kindOf({ isTouch: true, width: 834, height: 1210 })).toBe("tablet");
  expect(kindOf({ isTouch: false, width: 500, height: 800 })).toBe("computer");
});

it("uses the device's usual story text until the person picks their own", () => {
  const none = { textSize: null, lineHeight: null, paragraphGap: null };
  expect(storyType(none, "phone")).toEqual(STORY_USUAL.phone);
  expect(storyType({ ...none, textSize: 15 }, "phone")).toEqual({
    ...STORY_USUAL.phone,
    textSize: 15,
  });
  expect(STORY_USUAL.phone.textSize).toBeGreaterThan(STORY_USUAL.computer.textSize);
});

it("makes each density step change both words and spaces, on every device", () => {
  for (const { compact, default: usual, relaxed } of Object.values(DENSITY)) {
    for (const part of ["text", "space"] as const) {
      expect(compact[part]).toBeLessThan(usual[part]);
      expect(relaxed[part]).toBeGreaterThan(usual[part]);
    }
  }
});

it("starts story text from the size set on the device, and leaves a picked size alone", () => {
  const none = { textSize: null, lineHeight: null, paragraphGap: null };
  const large = textScaleOf(24, 16);
  expect(large).toBeGreaterThan(1);
  expect(textScaleOf(16, 16)).toBe(1);
  expect(storyType(none, "phone", large).textSize).toBeGreaterThan(STORY_USUAL.phone.textSize);
  expect(storyType({ ...none, textSize: 15 }, "phone", large).textSize).toBe(15);
});
