import type { Sound } from "@thelazyinn/core";
import { describe, expect, it, vi } from "vitest";
import { plainSpeaker } from "../src/lib/speaker";
import { createPlayer } from "../src/screens/voice/playerStore";
import { createSamples } from "../src/screens/voice/samples";

/** Just enough of the browser's sound to see what is scheduled and when. */
function fakeAudio() {
  const started: { at: number; duration: number; end: () => void }[] = [];
  const context = {
    currentTime: 0,
    state: "running",
    destination: {},
    resume: vi.fn(async () => {}),
    suspend: vi.fn(async () => {}),
    createAnalyser: () => ({ connect() {}, getByteFrequencyData() {} }),
    createBuffer: (_: number, frames: number, rate: number) => ({
      duration: frames / rate,
      copyToChannel() {},
    }),
    createBufferSource: () => {
      const source = {
        buffer: { duration: 0 },
        onended: () => {},
        connect() {},
        disconnect() {},
        stop: vi.fn(),
        start: (at: number) => {
          started.push({ at, duration: source.buffer.duration, end: () => source.onended() });
        },
      };
      return source;
    },
  };
  return { context: context as unknown as AudioContext & { currentTime: number }, started };
}

const sound = (seconds: number, onCancel = () => {}): Sound => {
  let isSent = false;
  return {
    kind: "pcm",
    rate: 100,
    channels: 1,
    bytes: new ReadableStream<Uint8Array>({
      pull(controller) {
        if (isSent) controller.close();
        else controller.enqueue(new Uint8Array(seconds * 200));
        isSent = true;
      },
      cancel: onCancel,
    }),
  };
};
const streamOf = (sounds: Sound[], onAsk = () => {}) =>
  new ReadableStream<Sound>(
    {
      pull(controller) {
        onAsk();
        const next = sounds.shift();
        if (next) controller.enqueue(next);
        else controller.close();
      },
    },
    { highWaterMark: 0 },
  );

describe("samples", () => {
  it("keeps half a sample until the rest of it arrives", () => {
    const samples = createSamples(1);
    expect([...(samples.add(new Uint8Array([0, 0x40, 0]))[0] ?? [])]).toEqual([0.5]);
    expect([...(samples.add(new Uint8Array([0xc0]))[0] ?? [])]).toEqual([-0.5]);
  });

  it("splits two channels", () => {
    const [left, right] = createSamples(2).add(new Uint8Array([0, 0x40, 0, 0xc0]));
    expect([[...(left ?? [])], [...(right ?? [])]]).toEqual([[0.5], [-0.5]]);
  });
});

describe("the player", () => {
  it("plays stretches one after another and ends by itself", async () => {
    const { context, started } = fakeAudio();
    const player = createPlayer({ open: () => plainSpeaker(context), onError: () => {} });
    void player.play("m1", async () => streamOf([sound(1), sound(2)]));
    expect(player.state()).toEqual({ id: "m1", phase: "loading" });
    await vi.waitFor(() => expect(started).toHaveLength(2));
    expect(player.state()?.phase).toBe("playing");
    const [first, second] = started;
    expect(second?.at).toBeGreaterThanOrEqual((first?.at ?? 0) + (first?.duration ?? 0));
    context.currentTime = 60;
    await vi.waitFor(() => expect(player.state()).toBeNull());
  });

  it("asks for more only when little is left to hear", async () => {
    const { context, started } = fakeAudio();
    const player = createPlayer({ open: () => plainSpeaker(context), onError: () => {} });
    const asked = vi.fn();
    void player.play("m1", async () => streamOf([sound(50), sound(1)], asked));
    await vi.waitFor(() => expect(started).toHaveLength(1));
    expect(asked).toHaveBeenCalledTimes(1);
    context.currentTime = 40;
    await vi.waitFor(() => expect(asked.mock.calls.length).toBeGreaterThan(1));
    player.stop();
  });

  it("stops the one before when another starts, and tells about failures", async () => {
    const { context, started } = fakeAudio();
    const problems: unknown[] = [];
    const player = createPlayer({
      open: () => plainSpeaker(context),
      onError: (error) => problems.push(error),
    });
    void player.play("m1", async () => streamOf([sound(50)]));
    await vi.waitFor(() => expect(started).toHaveLength(1));
    await player.play("m2", async () => {
      throw new Error("No credit");
    });
    expect(problems).toHaveLength(1);
    expect(player.state()).toBeNull();
  });

  it("knows which line is heard, however many short ones wait behind it", async () => {
    const { context, started } = fakeAudio();
    const player = createPlayer({ open: () => plainSpeaker(context), onError: () => {} });
    const lines = Array.from({ length: 8 }, () => sound(2));
    void player.play("m1", async () => streamOf([...lines]));
    await vi.waitFor(() => expect(started).toHaveLength(8));
    context.currentTime = 0.5;
    expect(player.track()?.sound).toBe(lines[0]);
    context.currentTime = 3;
    expect(player.track()?.sound).toBe(lines[1]);
    player.stop();
  });

  it("plays what it has before it tells about a failure", async () => {
    const { context, started } = fakeAudio();
    const onError = vi.fn();
    const player = createPlayer({ open: () => plainSpeaker(context), onError });
    const first = sound(10);
    const asked = vi.fn();
    void player.play(
      "m1",
      async () =>
        new ReadableStream<Sound>(
          {
            pull(controller) {
              if (asked.mock.calls.length === 0) controller.enqueue(first);
              else controller.error(new Error("No credit"));
              asked();
            },
          },
          { highWaterMark: 0 },
        ),
    );
    await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(2));
    expect(started).toHaveLength(1);
    context.currentTime = 5;
    expect(player.track()?.sound).toBe(first);
    expect(onError).not.toHaveBeenCalled();
    context.currentTime = 11;
    await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
    expect(player.state()).toBeNull();
  });
});
