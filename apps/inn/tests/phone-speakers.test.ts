import type { Sound } from "@thelazyinn/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPhoneSpeakers, SoundLostError } from "../src/lib/phoneSpeakers";
import { createPlayer } from "../src/screens/voice/playerStore";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/**
 * An iPhone's sound: every context shares one output. Once iOS stops it, contexts still say they
 * run, and it starts again only after all of them have stopped.
 */
function phone({ needsTap = false } = {}) {
  const contexts: ReturnType<typeof newContext>[] = [];
  const elements: ReturnType<typeof newElement>[] = [];
  let isDead = false;
  let isBroken = false;
  let isHidden = false;
  let isTapping = false;
  const newContext = () => {
    const stream = {};
    const context = {
      currentTime: 0,
      state: "suspended",
      isAllowed: !needsTap,
      suspended: 0,
      destination: { name: "destination" },
      stream,
      connected: [] as unknown[],
      resume: async () => {
        context.isAllowed ||= isTapping;
        // Without a tap, Safari never answers.
        if (!context.isAllowed) return new Promise<void>(() => {});
        if (context.state === "running") return;
        if (!contexts.some(({ state }) => state === "running")) isDead = isBroken;
        context.state = "running";
      },
      suspend: async () => {
        context.suspended += 1;
        context.state = "suspended";
      },
      close: async () => {
        context.state = "closed";
      },
      createMediaStreamDestination: () => ({ stream }),
      createAnalyser: () => ({ connect: (to: unknown) => context.connected.push(to) }),
      createBuffer: (_: number, frames: number, rate: number) => ({
        duration: frames / rate,
        copyToChannel() {},
      }),
      createBufferSource: () => ({ connect() {}, disconnect() {}, stop() {}, start() {} }),
    };
    contexts.push(context);
    return context;
  };
  const newElement = () => {
    const element = {
      paused: true,
      srcObject: null as unknown,
      play: async () => {
        element.paused = false;
      },
      pause: () => {
        element.paused = true;
      },
    };
    elements.push(element);
    return element;
  };
  setInterval(() => {
    if (isDead) return;
    for (const context of contexts) if (context.state === "running") context.currentTime += 0.05;
  }, 50);
  const speakers = createPhoneSpeakers({
    newContext: () => newContext() as unknown as AudioContext,
    newElement: () => newElement() as unknown as HTMLAudioElement,
    isHidden: () => isHidden,
    needsTap,
  });
  return {
    speakers,
    contexts,
    elements,
    stopOutput(forGood = false) {
      isDead = true;
      isBroken = forGood;
    },
    tap(press: () => void = () => {}) {
      isTapping = true;
      press();
      speakers.tapped();
      isTapping = false;
    },
    show(isShown: boolean) {
      isHidden = !isShown;
      speakers.visibilityChanged();
    },
  };
}

const speech = async () =>
  new ReadableStream<Sound>({
    start(controller) {
      const bytes = new ReadableStream<Uint8Array>({
        start(inner) {
          inner.enqueue(new Uint8Array(200));
          inner.close();
        },
      });
      controller.enqueue({ kind: "pcm", rate: 100, channels: 1, bytes });
      controller.close();
    },
  });

describe("the sound of the iPhone app", () => {
  it("plays through an element, because iOS shows a player for the context's own output", () => {
    const { speakers, contexts, elements } = phone();
    const player = createPlayer({ open: speakers.open, onError: () => {} });
    player.unlock();
    expect(contexts[0]?.connected).toHaveLength(1);
    expect(contexts[0]?.connected).not.toContain(contexts[0]?.destination);
    expect(elements[0]).toMatchObject({ paused: false, srcObject: contexts[0]?.stream });
  });

  it("lets go of the sound when a reading is over", async () => {
    const { speakers, contexts, elements } = phone();
    const player = createPlayer({ open: speakers.open, onError: () => {} });
    void player.play("m1", speech);
    await vi.advanceTimersByTimeAsync(500);
    expect(player.state()?.phase).toBe("playing");
    await vi.advanceTimersByTimeAsync(2_000);
    expect(player.state()).toBeNull();
    expect(contexts[0]?.state).toBe("suspended");
    expect(elements[0]?.paused).toBe(true);
  });

  it("speaks the next message after iOS stopped the output, also beside a background", async () => {
    const { speakers, stopOutput } = phone();
    const onError = vi.fn();
    const player = createPlayer({ open: speakers.open, onError });
    speakers.open(undefined, () => {}).wake();
    void player.play("m1", speech);
    await vi.advanceTimersByTimeAsync(2_500);
    stopOutput();
    void player.play("m2", speech);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(player.state()).toBeNull();
    expect(onError).not.toHaveBeenCalled();
  });

  it("starts the output again after the microphone", async () => {
    const { speakers, contexts, stopOutput } = phone();
    speakers.open(undefined, () => {}).wake();
    speakers.open(undefined, () => {}).wake();
    stopOutput();
    await speakers.refresh();
    const before = contexts[0]?.currentTime ?? 0;
    await vi.advanceTimersByTimeAsync(200);
    expect(contexts[0]?.currentTime).toBeGreaterThan(before);
  });

  it("is silent while the person is away, and starts only what was on when they are back", async () => {
    const { speakers, contexts, stopOutput, show } = phone();
    speakers.open(undefined, () => {}).wake();
    const paused = speakers.open(undefined, () => {});
    paused.wake();
    paused.rest();
    show(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(contexts.map(({ state }) => state)).toEqual(["suspended", "suspended"]);
    stopOutput();
    show(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(contexts.map(({ state }) => state)).toEqual(["running", "suspended"]);
    expect(contexts[0]?.currentTime).toBeGreaterThan(0);
  });

  it("says so when the sound doesn't come back, and opens a new speaker the next time", async () => {
    const { speakers, contexts, stopOutput } = phone();
    const onError = vi.fn();
    const player = createPlayer({ open: speakers.open, onError });
    void player.play("m1", speech);
    await vi.advanceTimersByTimeAsync(300);
    stopOutput(true);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(onError).toHaveBeenCalledExactlyOnceWith(expect.any(SoundLostError), "m1");
    expect(player.state()).toBeNull();
    expect(contexts[0]?.state).toBe("closed");
    player.unlock();
    expect(contexts).toHaveLength(2);
  });
});

describe("the sound in an iPhone's browser", () => {
  it("waits for a tap when the browser asks for one, and leaves other sounds alone", async () => {
    const { speakers, contexts, tap } = phone({ needsTap: true });
    const onLost = vi.fn();
    tap(() => speakers.open(undefined, onLost).wake());
    speakers.open(undefined, onLost).wake();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(contexts.map(({ state }) => state)).toEqual(["running", "suspended"]);
    expect(contexts[0]?.suspended).toBe(0);
    tap();
    await vi.advanceTimersByTimeAsync(500);
    expect(contexts.map(({ state }) => state)).toEqual(["running", "running"]);
    expect(onLost).not.toHaveBeenCalled();
  });

  it("doesn't start by a tap what was put to rest", async () => {
    const { speakers, contexts, tap } = phone({ needsTap: true });
    const speaker = speakers.open(undefined, () => {});
    speaker.wake();
    speaker.rest();
    tap();
    await vi.advanceTimersByTimeAsync(500);
    expect(contexts[0]?.state).toBe("suspended");
  });

  it("waits for a tap when the element is refused", async () => {
    const { speakers, contexts, elements, tap } = phone({ needsTap: true });
    const onLost = vi.fn();
    tap(() => speakers.open(undefined, onLost).wake());
    const element = elements[0];
    if (!element) throw new Error("There is no element");
    const play = element.play;
    element.play = () => Promise.reject(new DOMException("", "NotAllowedError"));
    element.pause();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(onLost).not.toHaveBeenCalled();
    element.play = play;
    tap();
    await vi.advanceTimersByTimeAsync(500);
    expect(element.paused).toBe(false);
    expect(contexts[0]?.state).toBe("running");
  });
});
