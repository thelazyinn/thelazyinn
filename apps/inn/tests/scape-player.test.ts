import { describe, expect, it, vi } from "vitest";
import { plainSpeaker } from "../src/lib/speaker";
import { createScape } from "../src/screens/voice/scapePlayer";

/** Just enough of the browser's sound to see which sounds start and stop. */
function setUp(load: (id: string) => Promise<Blob | null> = async () => new Blob(["x"])) {
  const sources: { loop: boolean; start: () => void; stop: ReturnType<typeof vi.fn> }[] = [];
  const param = () => ({
    value: 0,
    cancelScheduledValues() {},
    setValueAtTime() {},
    setTargetAtTime() {},
  });
  const node = (more = {}) => ({
    connect: (target: unknown) => target,
    disconnect() {},
    gain: param(),
    ...more,
  });
  const context = {
    currentTime: 0,
    sampleRate: 10,
    destination: {},
    resume: async () => {},
    suspend: async () => {},
    close: async () => {},
    createGain: () => node(),
    createConvolver: () => node(),
    createBiquadFilter: () => node({ frequency: param() }),
    createDynamicsCompressor: () => node({ threshold: param(), ratio: param(), attack: param() }),
    createBuffer: (_: number, length: number) => ({
      getChannelData: () => new Float32Array(length),
    }),
    decodeAudioData: async () => ({ duration: 9 }),
    createBufferSource: () => {
      const source = {
        ...node(),
        loop: false,
        playbackRate: param(),
        stop: vi.fn(),
        start: () => void sources.push(source),
      };
      return source;
    },
  };
  const open = vi.fn(() => plainSpeaker(context as unknown as AudioContext));
  return { scape: createScape({ open, load }), sources, open };
}
const door = { id: "door", file: new Blob(["x"]) };
const here = { place: "here", loudness: "normal" } as const;

describe("the sounds around the voices", () => {
  it("lets go of an effect when the microphone opens, and starts none while it is on", async () => {
    const { scape, sources } = setUp();
    await scape.effect(door, here);
    expect(sources).toHaveLength(1);
    scape.makeRoom("microphone");
    expect(sources[0]?.stop).toHaveBeenCalled();
    await scape.effect(door, here);
    expect(sources).toHaveLength(1);
    scape.makeRoom("open");
    await scape.effect(door, here);
    expect(sources).toHaveLength(2);
  });

  it("gets ready in a tap when the story has sounds, and only then", () => {
    const { scape, open } = setUp();
    scape.unlock(false);
    expect(open).not.toHaveBeenCalled();
    scape.unlock(true);
    scape.unlock(true);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("tries a background again when it couldn't be loaded", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const load = vi.fn(async (): Promise<Blob | null> => new Blob(["x"]));
    load.mockRejectedValueOnce(new Error("offline"));
    const { scape, sources } = setUp(load);
    await scape.setScene(["rain"]);
    expect(sources).toHaveLength(0);
    await scape.setScene(["rain"]);
    await scape.setScene(["rain"]);
    expect(sources).toHaveLength(1);
  });
});
