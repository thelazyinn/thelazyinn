import type { StreamReveal } from "@thelazyinn/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useStreamReveal as revealFor } from "../src/screens/story/streamReveal";

// State and refs persist between calls and effects never run, so a test can look at
// the render that happens before React has run the effect for a prop change.
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], at: 0 }));
vi.mock("react", () => {
  const slot = <T>(make: () => T): T => {
    const at = hooks.at++;
    if (!(at in hooks.slots)) hooks.slots[at] = make();
    return hooks.slots[at] as T;
  };
  return {
    useRef: <T>(value: T) => slot(() => ({ current: value })),
    useState: <T>(value: T) => [slot(() => value), () => {}],
    useEffect: () => {},
    useSyncExternalStore: () => false,
  };
});

function render(text: string, isStreaming: boolean, mode: StreamReveal) {
  hooks.at = 0;
  return revealFor(text, isStreaming, mode);
}

describe("the render where a reply stops streaming", () => {
  const text = "The lantern keeper climbed the stairs slowly. ".repeat(3);
  beforeEach(() => {
    hooks.slots = [];
  });

  it("keeps the word reveal on when the words had already caught up", () => {
    expect(render(text, true, "smooth").activeReveal).toBe("smooth");
    expect(render(text, false, "smooth").activeReveal).toBe("smooth");
  });

  it("keeps the paragraph reveal on", () => {
    expect(render(text, true, "paragraph").activeReveal).toBe("paragraph");
    expect(render(text, false, "paragraph").activeReveal).toBe("paragraph");
  });
});
