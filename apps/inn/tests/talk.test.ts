import type { Sound, TalkCue, TalkLine } from "@thelazyinn/core";
import { describe, expect, it, vi } from "vitest";
import type { Dictating } from "../src/screens/voice/dictationStore";
import { holdNewest } from "../src/screens/voice/newest";
import type { Track } from "../src/screens/voice/playerStore";
import { createTalk, type Moment, whoIsOut } from "../src/screens/voice/talkStore";
import { createPauses, type Pause, startsOf, wordsOf } from "../src/screens/voice/wordTimes";

describe("the words on the screen", () => {
  it("are still held when the ones before them have faded out", () => {
    const holder: { current: string | null } = { current: null };
    const hold = holdNewest(holder);
    const letGoOfOld = hold("old");
    const letGoOfNew = hold("new");
    letGoOfOld?.();
    expect(holder.current).toBe("new");
    letGoOfNew?.();
    expect(holder.current).toBeNull();
  });
});

describe("when words are heard", () => {
  const text = "I heard you. Now, come in and sit down.";
  const words = wordsOf(text);

  it("knows where each word ends in the line", () => {
    expect(text.slice(0, words[2]?.end)).toBe("I heard you.");
    expect(wordsOf("雨が降っている").map((word) => word.text)).toEqual([
      "雨が",
      "降っ",
      "てい",
      "る",
    ]);
  });

  it("finds the pauses in a voice", () => {
    const pauses: Pause[] = [];
    const add = createPauses(1000, pauses);
    const loud = new Float32Array(500).fill(0.3);
    add(new Float32Array(200));
    add(loud);
    add(new Float32Array(300));
    add(loud);
    expect(pauses.map(({ from, to }) => [from, to].map((at) => at.toFixed(1)))).toEqual([
      ["0.0", "0.2"],
      ["0.7", "1.0"],
    ]);
  });

  it("starts the words after a pause when the voice goes on", () => {
    const starts = startsOf(words, {
      length: 4,
      isWhole: true,
      pauses: [
        { from: 0, to: 0.2 },
        { from: 1.3, to: 2 },
      ],
    });
    expect(starts[0]).toBeCloseTo(0.2);
    expect(starts[3]).toBeCloseTo(2);
    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
    expect(starts.at(-1)).toBeLessThan(4);
  });

  it("goes by what the service says, even when it cuts words differently", () => {
    const told = [
      { text: "[softly]", start: 0, end: 0 },
      { text: "I", start: 0.5, end: 0.6 },
      { text: "heard", start: 0.7, end: 1 },
      { text: "you", start: 1.1, end: 1.2 },
      { text: ".", start: 1.2, end: 1.2 },
      { text: "Now, come", start: 2.5, end: 3 },
    ];
    const starts = startsOf(words, { length: 6, isWhole: true, pauses: [], told });
    expect(starts.slice(0, 5)).toEqual([0.5, 0.7, 1.1, 2.5, 2.5]);
    expect(starts[5]).toBeGreaterThanOrEqual(2.5);
  });
});

const sound: Sound = { kind: "pcm", rate: 1, channels: 1, bytes: new ReadableStream() };
const line: TalkLine = {
  id: "l1",
  participantId: "mara",
  text: "Come in now.",
  sound,
  cues: [],
  lateCues: Promise.resolve([]),
  messageId: Promise.resolve("m1"),
};

/** Something that ends when the test says so. */
function gate<T>() {
  let open = (_: T) => {};
  const passed = new Promise<T>((resolve) => {
    open = resolve;
  });
  return { open: (value: T) => open(value), passed };
}

function rig({
  text = "Hello",
  isHandsFree = false,
  showsNarrator = false,
  cues = [] as TalkCue[],
  lateCues = Promise.resolve([] as TalkCue[]),
  more = [] as TalkLine[],
} = {}) {
  let words: Dictating | null = null;
  let silence: (() => void) | undefined;
  let track: Track | undefined;
  let finish = () => {};
  const moments: Moment[] = [];
  const played: number[] = [];
  const answers: string[] = [];
  const cut = vi.fn(async () => {});
  const onProblem = vi.fn();
  const start = vi.fn(async () => {});
  const stop = vi.fn(async (): Promise<string | undefined> => text);
  const play = vi.fn();
  const say = vi.fn(async () => {
    const lines = [{ ...line, cues, lateCues }, ...more];
    return new ReadableStream<TalkLine>({
      pull(controller) {
        const next = lines.shift();
        if (next) controller.enqueue(next);
        else controller.close();
      },
    });
  });
  const talk = createTalk({
    chatId: "story",
    say,
    cut,
    isHandsFree: () => isHandsFree,
    showsNarrator: () => showsNarrator,
    onMoment: (moment) => moments.push(moment),
    onCue: ({ at }) => played.push(at),
    onAnswer: (stage) => answers.push(stage),
    onReplyHeard: (id) => answers.push(id),
    onProblem,
    dictation: {
      start: async (_id, _lost, onSilence) => {
        silence = onSilence;
        await start();
        words = { phase: "listening", text: "" };
      },
      stop: async () => {
        words = null;
        return stop();
      },
      retry: async () => text,
      cancel: () => {
        words = null;
      },
      state: () => words,
      subscribe: () => () => {},
    },
    player: {
      unlock: () => undefined,
      stop: () => {
        track = undefined;
      },
      close: () => {
        track = undefined;
      },
      track: () => track,
      play: async (_id, read) => {
        play();
        const reader = (await read()).getReader();
        for (let next = await reader.read(); !next.done; next = await reader.read());
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
      },
    },
  });
  const at = (seconds: number, heard = sound) => {
    track = { sound: heard, seconds, length: 3, isWhole: true, pauses: [] };
    return talk.tick();
  };
  const is = (phase: string) => vi.waitFor(() => expect(talk.state().phase).toBe(phase));
  return {
    talk,
    say,
    cut,
    start,
    stop,
    play,
    onProblem,
    moments,
    played,
    answers,
    at,
    is,
    finish: () => finish(),
    hush: () => silence?.(),
  };
}

describe("a conversation", () => {
  it("listens, sends what was said, speaks and rests", async () => {
    const s = rig();
    s.talk.press();
    await s.is("listening");
    s.talk.press();
    await s.is("thinking");
    await vi.waitFor(() => expect(s.say).toHaveBeenCalledWith("Hello"));
    await vi.waitFor(() => {
      s.at(0.1);
      expect(s.talk.state().phase).toBe("speaking");
    });
    expect(s.talk.state()).toMatchObject({ said: "Hello", line: { participantId: "mara" } });
    s.finish();
    await s.is("idle");
    expect(s.moments).toEqual(["open", "send", "speaker", "rest"]);
  });

  it("keeps only what was heard when the person cuts in", async () => {
    const s = rig();
    s.talk.press();
    await s.is("listening");
    s.talk.press();
    await vi.waitFor(() => {
      s.at(1.4);
      expect(s.talk.state().phase).toBe("speaking");
    });
    s.talk.press();
    expect(s.cut).toHaveBeenCalledWith({ line: "l1", heard: "Come in".length });
    await s.is("listening");
  });

  it("plays each sound once, when the voice reaches its place", async () => {
    const cue = (at: number): TalkCue => ({
      at,
      place: "here",
      loudness: "normal",
      effect: Promise.resolve(null),
    });
    const s = rig({ cues: [cue(5)], lateCues: Promise.resolve([cue(12)]) });
    s.talk.press();
    await s.is("listening");
    s.talk.press();
    await vi.waitFor(() => {
      s.at(0.1);
      expect(s.talk.state().phase).toBe("speaking");
    });
    expect(s.played).toEqual([]);
    s.at(1.4);
    s.at(1.5);
    expect(s.played).toEqual([5]);
    s.finish();
    await s.is("idle");
    expect(s.played).toEqual([5, 12]);
  });

  it("tells which replies were heard to their end", async () => {
    const other: Sound = { ...sound };
    const messageId = Promise.resolve("m2");
    const s = rig({ more: [{ ...line, id: "l2", sound: other, messageId }] });
    s.talk.press();
    await s.is("listening");
    s.talk.press();
    await vi.waitFor(() => {
      s.at(0.1);
      expect(s.talk.state().phase).toBe("speaking");
    });
    expect(s.answers).toEqual(["begin"]);
    s.at(0.1, other);
    await vi.waitFor(() => expect(s.answers).toEqual(["begin", "m1"]));
    s.finish();
    await s.is("idle");
    await vi.waitFor(() => expect(s.answers.slice(2).sort()).toEqual(["end", "m2"]));
  });

  it("doesn't count a reply that was cut off as heard", async () => {
    const s = rig();
    s.talk.press();
    await s.is("listening");
    s.talk.press();
    await vi.waitFor(() => {
      s.at(0.1);
      expect(s.talk.state().phase).toBe("speaking");
    });
    s.talk.press();
    s.finish();
    await s.is("listening");
    expect(s.answers).toEqual(["begin"]);
  });

  it("plays no sound that the person cut off", async () => {
    const s = rig({
      cues: [{ at: 12, place: "here", loudness: "normal", effect: Promise.resolve(null) }],
    });
    s.talk.press();
    await s.is("listening");
    s.talk.press();
    await vi.waitFor(() => {
      s.at(0.1);
      expect(s.talk.state().phase).toBe("speaking");
    });
    s.talk.press();
    s.finish();
    await s.is("listening");
    expect(s.played).toEqual([]);
  });

  it("keeps the last words, and who said them, until someone else answers", async () => {
    const s = rig();
    const reach = (phase: string) =>
      vi.waitFor(() => {
        s.at(0.1);
        expect(s.talk.state().phase).toBe(phase);
      });
    s.talk.press();
    await s.is("listening");
    s.talk.press();
    await reach("speaking");
    s.finish();
    await s.is("idle");
    s.talk.press();
    await s.is("listening");
    expect(s.talk.state()).toMatchObject({ line: null, shown: { id: "l1" } });
    expect(whoIsOut(s.talk.state())).toBe("mara");
    s.talk.press();
    await s.is("thinking");
    s.talk.next("mara");
    expect(s.talk.state().shown?.id).toBe("l1");
    await reach("speaking");
    // Tom's answer is already being written while Mara still speaks.
    s.talk.next("tom");
    s.talk.next("ann");
    expect(whoIsOut(s.talk.state())).toBe("mara");
  });

  it("keeps the last words until someone is heard, whoever is thinking", async () => {
    const s = rig();
    s.talk.press();
    await s.is("listening");
    s.talk.press();
    await vi.waitFor(() => {
      s.at(0.1);
      expect(s.talk.state().phase).toBe("speaking");
    });
    s.finish();
    await s.is("idle");
    s.talk.press();
    await s.is("listening");
    s.talk.press();
    await s.is("thinking");
    s.talk.next("tom");
    // Another answer is being written already, but Tom is heard first.
    s.talk.next("ann");
    expect(s.talk.state().nextId).toBe("tom");
    expect(s.talk.state().shown?.id).toBe("l1");
    expect(whoIsOut(s.talk.state())).toBe("mara");
  });

  it("lets nobody out while the narrator speaks", async () => {
    for (const showsNarrator of [false, true]) {
      const s = rig({ showsNarrator });
      s.say.mockResolvedValueOnce(
        new ReadableStream<TalkLine>({
          start: (controller) => controller.enqueue({ ...line, participantId: null }),
        }),
      );
      s.talk.press();
      await s.is("listening");
      s.talk.press();
      await s.is("thinking");
      s.talk.next("mara");
      expect(whoIsOut(s.talk.state())).toBeNull();
      await vi.waitFor(() => {
        s.at(0.1);
        expect(s.talk.state().phase).toBe("speaking");
      });
      expect(whoIsOut(s.talk.state())).toBeNull();
      s.finish();
    }
  });

  it("shows the narrator's words only when that is chosen", async () => {
    for (const showsNarrator of [false, true]) {
      const s = rig({ showsNarrator });
      s.say.mockResolvedValueOnce(
        new ReadableStream<TalkLine>({
          start: (controller) => controller.enqueue({ ...line, participantId: null }),
        }),
      );
      s.talk.press();
      await s.is("listening");
      s.talk.press();
      await vi.waitFor(() => {
        s.at(0.1);
        expect(s.talk.state().phase).toBe("speaking");
      });
      expect(s.talk.state().shown?.id).toBe(showsNarrator ? "l1" : undefined);
      expect(whoIsOut(s.talk.state())).toBeNull();
    }
  });

  it("says when nothing was said, and sends nothing", async () => {
    const s = rig({ text: " " });
    s.talk.press();
    await s.is("listening");
    s.talk.press();
    await s.is("idle");
    expect(s.talk.state().isEmpty).toBe(true);
    expect(s.say).not.toHaveBeenCalled();
  });

  it("sends after a pause and listens again only when that is chosen", async () => {
    const waits = rig();
    waits.talk.press();
    await waits.is("listening");
    waits.hush();
    expect(waits.talk.state().phase).toBe("listening");

    const s = rig({ isHandsFree: true });
    s.talk.press();
    await s.is("listening");
    s.hush();
    await vi.waitFor(() => expect(s.say).toHaveBeenCalled());
    await vi.waitFor(() => {
      s.at(0.1);
      expect(s.talk.state().phase).toBe("speaking");
    });
    s.finish();
    await s.is("listening");
  });

  it("tries again after a failure, without the words that nobody heard", async () => {
    const s = rig();
    s.say.mockRejectedValueOnce(new Error("busy"));
    s.talk.press();
    await s.is("listening");
    s.talk.press();
    await s.is("failed");
    s.talk.retry();
    expect(s.cut).toHaveBeenCalledWith({});
    // The first try never reached the story, so the words go along again.
    await vi.waitFor(() => expect(s.say).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(s.say).toHaveBeenLastCalledWith("Hello"));
  });

  it("doesn't say the words twice once the story has them", async () => {
    const s = rig();
    s.talk.press();
    await s.is("listening");
    s.talk.press();
    await vi.waitFor(() => {
      s.at(0.1);
      expect(s.talk.state().phase).toBe("speaking");
    });
    s.talk.failed(new Error("no voice"));
    s.talk.retry();
    await vi.waitFor(() => expect(s.say).toHaveBeenLastCalledWith(undefined));
  });

  it("sends words that didn't reach the story with the next ones", async () => {
    const s = rig();
    s.say.mockRejectedValueOnce(new Error("busy"));
    s.talk.press();
    await s.is("listening");
    s.talk.press();
    await s.is("failed");
    s.stop.mockResolvedValueOnce("Are you there?");
    s.talk.press();
    await s.is("listening");
    s.talk.press();
    await vi.waitFor(() => expect(s.say).toHaveBeenLastCalledWith("Hello Are you there?"));
  });

  it("keeps an answer that couldn't be spoken when the person goes on", async () => {
    const s = rig();
    s.talk.press();
    await s.is("listening");
    s.talk.press();
    await vi.waitFor(() => expect(s.say).toHaveBeenCalled());
    s.talk.failed(new Error("no voice"));
    s.talk.press();
    await s.is("listening");
    expect(s.cut).not.toHaveBeenCalled();
  });

  it("keeps words that weren't sent when the person leaves while talking again", async () => {
    const s = rig();
    s.say.mockRejectedValueOnce(new Error("busy"));
    s.talk.press();
    await s.is("listening");
    s.talk.press();
    await s.is("failed");
    s.talk.press();
    await s.is("listening");
    s.talk.close();
    await vi.waitFor(() => expect(s.say).toHaveBeenCalledTimes(2));
    expect(s.say).toHaveBeenLastCalledWith("Hello");
  });

  it("listens to the newest microphone only", async () => {
    const s = rig();
    const slow = gate<void>();
    s.start.mockReturnValueOnce(slow.passed);
    s.talk.press();
    s.talk.drop();
    const second = gate<void>();
    s.start.mockReturnValueOnce(second.passed);
    s.talk.press();
    slow.open();
    await slow.passed;
    await new Promise((resolve) => setImmediate(resolve));
    expect(s.talk.state().phase).toBe("opening");
    second.open();
    await s.is("listening");
  });

  it("isn't confused by a recording that was dropped", async () => {
    const s = rig();
    const slow = gate<string>();
    const second = gate<string>();
    s.stop.mockReturnValueOnce(slow.passed).mockReturnValueOnce(second.passed);
    for (const drops of [true, false]) {
      s.talk.press();
      await s.is("listening");
      s.talk.press();
      if (drops) s.talk.drop();
    }
    slow.open("Old");
    await new Promise((resolve) => setImmediate(resolve));
    expect(s.talk.state().phase).toBe("writing");
    second.open("New");
    await vi.waitFor(() => expect(s.say).toHaveBeenCalledWith("New"));
    expect(s.say).toHaveBeenCalledOnce();
  });

  it("starts no voice after the person left, but keeps their words", async () => {
    const s = rig();
    const cutting = gate<void>();
    s.talk.press();
    await s.is("listening");
    s.talk.press();
    await s.is("thinking");
    s.cut.mockReturnValueOnce(cutting.passed);
    s.talk.press();
    await s.is("listening");
    s.stop.mockResolvedValueOnce("Wait");
    s.talk.press();
    await s.is("thinking");
    s.talk.close();
    const played = s.play.mock.calls.length;
    cutting.open();
    await vi.waitFor(() => expect(s.say).toHaveBeenLastCalledWith("Wait"));
    expect(s.cut).toHaveBeenLastCalledWith({});
    expect(s.play).toHaveBeenCalledTimes(played);
  });

  it("says when the story couldn't be shortened to what was heard", async () => {
    const s = rig();
    s.talk.press();
    await s.is("listening");
    s.talk.press();
    await s.is("thinking");
    const problem = new Error("disk full");
    s.cut.mockRejectedValueOnce(problem);
    s.talk.drop();
    await vi.waitFor(() => expect(s.onProblem).toHaveBeenCalledWith(problem));
  });
});
