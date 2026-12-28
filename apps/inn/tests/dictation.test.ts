import { describe, expect, it, vi } from "vitest";
import { createDictation, joinWords } from "../src/screens/voice/dictationStore";
import { createDownsampler, createStretches, RATE, toWav } from "../src/screens/voice/stretches";

const tone = (seconds: number, loud = 0.2) =>
  Float32Array.from({ length: seconds * RATE }, (_, at) => Math.sin(at / 5) * loud);
const hush = (seconds: number) => tone(seconds, 0.0005);

describe("cutting speech at its pauses", () => {
  const cut = (...pieces: Float32Array[]) => {
    const seconds: number[] = [];
    const stretches = createStretches((samples) => seconds.push(samples.length / RATE));
    for (const piece of pieces) stretches.add(piece);
    stretches.end();
    return seconds;
  };

  it("sends nothing when nobody speaks", () => {
    expect(cut(hush(20))).toEqual([]);
  });

  it("cuts at a long pause and leaves the silence before out", () => {
    const found = cut(hush(5), tone(4), hush(3), tone(2));
    expect(found).toHaveLength(2);
    expect(found[0]).toBeGreaterThan(4);
    expect(found[0]).toBeLessThan(6);
    expect(found[1]).toBeLessThan(2.5);
  });

  it("goes on through short pauses, and never holds more than the longest stretch", () => {
    expect(cut(hush(1), tone(3), hush(0.6), tone(3))).toHaveLength(1);
    const long = cut(hush(1), tone(100));
    expect(long).toHaveLength(3);
    expect(Math.max(...long)).toBeLessThanOrEqual(45.1);
  });

  it("hears a quiet voice", () => {
    expect(cut(hush(1), tone(3, 0.012))).toHaveLength(1);
  });
});

describe("the sound that is sent", () => {
  it("brings any rate down to the one models listen at", () => {
    const from = 44_100;
    const downsample = createDownsampler(from);
    let size = 0;
    for (let piece = 0; piece < 10; piece += 1) size += downsample(new Float32Array(4_410)).length;
    expect(Math.abs(size - RATE)).toBeLessThanOrEqual(1);
  });

  it("is a WAV file", () => {
    const wav = toWav(Float32Array.from([0, 1, -1]));
    expect(new TextDecoder().decode(wav.slice(0, 4))).toBe("RIFF");
    const view = new DataView(wav.buffer);
    expect([view.getUint32(24, true), view.getUint32(40, true)]).toEqual([RATE, 6]);
    expect([view.getInt16(46, true), view.getInt16(48, true)]).toEqual([0x7fff, -0x7fff]);
  });
});

describe("dictating", () => {
  function rig(write: (count: number) => Promise<string>, isHidden = () => false) {
    let speak: (samples: Float32Array) => void = () => {};
    const close = vi.fn();
    let count = 0;
    const dictation = createDictation({
      open: async (onSamples) => {
        speak = onSamples;
        return { pitches: () => {}, close };
      },
      isHidden,
      write: () => {
        count += 1;
        return write(count);
      },
    });
    return { dictation, close, speak: (samples: Float32Array) => speak(samples) };
  }

  it("shows words while the person goes on, and hands all of them over at the end", async () => {
    const s = rig(async (count) => `part ${count}`);
    await s.dictation.start("chat", () => {});
    s.speak(tone(4));
    s.speak(hush(2));
    await vi.waitFor(() => expect(s.dictation.state()?.text).toBe("part 1"));
    expect(s.dictation.state()?.phase).toBe("listening");
    s.speak(tone(1));
    expect(await s.dictation.stop()).toBe("part 1 part 2");
    expect(s.close).toHaveBeenCalledTimes(1);
    expect(s.dictation.state()).toBeNull();
  });

  it("hands over nothing when nobody spoke", async () => {
    const s = rig(async () => "made up");
    await s.dictation.start("chat", () => {});
    s.speak(hush(3));
    expect(await s.dictation.stop()).toBe("");
  });

  it("keeps the words when the connection is lost, and sends the rest once more", async () => {
    let isDown = true;
    const s = rig(async (count) => {
      if (count > 1 && isDown) throw new Error("offline");
      return `part ${count}`;
    });
    await s.dictation.start("chat", () => {});
    s.speak(tone(4));
    s.speak(hush(2));
    await vi.waitFor(() => expect(s.dictation.state()?.text).toBe("part 1"));
    s.speak(tone(1));
    expect(await s.dictation.stop()).toBeUndefined();
    expect(s.dictation.state()).toMatchObject({ phase: "failed", text: "part 1" });
    isDown = false;
    expect(await s.dictation.retry()).toBe("part 1 part 3");
  });

  it("closes the microphone when it fails or is left, also while it is opening", async () => {
    const failing = rig(async () => {
      throw new Error("offline");
    });
    await failing.dictation.start("chat", () => {});
    failing.speak(tone(4));
    failing.speak(hush(2));
    await vi.waitFor(() => expect(failing.dictation.state()?.phase).toBe("failed"));
    expect(failing.close).toHaveBeenCalledTimes(1);

    const left = rig(async () => "x");
    const opening = left.dictation.start("chat", () => {});
    left.dictation.cancel();
    await opening;
    expect(left.close).toHaveBeenCalledTimes(1);
    expect(left.dictation.state()).toBeNull();
  });

  it("doesn't listen when the app was left while the microphone opened", async () => {
    const s = rig(
      async () => "x",
      () => true,
    );
    await s.dictation.start("chat", () => {});
    expect(s.close).toHaveBeenCalledTimes(1);
    expect(s.dictation.state()).toBeNull();
  });

  it("puts a space between words where the language has one", () => {
    expect(joinWords("Hello", "there")).toBe("Hello there");
    expect(joinWords("", "there")).toBe("there");
    expect(joinWords("こんにちは。", "元気")).toBe("こんにちは。元気");
  });
});
