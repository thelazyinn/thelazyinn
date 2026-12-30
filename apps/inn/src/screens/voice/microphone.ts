import { setSoundSession } from "../../lib/soundSession";
import { openSpeaker, refreshSound } from "../../lib/speaker";
import type { Microphone } from "./dictationStore";
import { createDownsampler } from "./stretches";

export class MicrophoneError extends Error {
  override readonly name = "MicrophoneError";
  constructor(readonly why: "refused" | "missing" | "busy" | "unsupported") {
    super(why);
  }
}

/** Hands over sound in pieces. It runs on the sound thread, which takes only a file of its own. */
const COLLECTOR = `registerProcessor("collect", class extends AudioWorkletProcessor {
  constructor() { super(); this.held = new Float32Array(2048); this.at = 0; }
  process([input]) {
    const sound = input[0];
    if (!sound) return true;
    for (const sample of sound) {
      this.held[this.at++] = sample;
      if (this.at === this.held.length) { this.port.postMessage(this.held.slice()); this.at = 0; }
    }
    return true;
  }
});`;

const WHY: Record<string, MicrophoneError["why"]> = {
  NotAllowedError: "refused",
  SecurityError: "refused",
  NotFoundError: "missing",
  NotReadableError: "busy",
};

export async function openMicrophone(
  onSamples: (samples: Float32Array) => void,
  onLost: () => void,
): Promise<Microphone> {
  // Browsers offer it only to pages with a secure address.
  if (!navigator.mediaDevices) throw new MicrophoneError("unsupported");
  setSoundSession("play-and-record");
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (error) {
    setSoundSession("playback");
    throw new MicrophoneError(WHY[(error as Error).name] ?? "busy");
  }
  const speaker = openSpeaker(undefined, onLost);
  const { context } = speaker;
  const close = () => {
    for (const track of stream.getTracks()) track.stop();
    speaker.close();
    setSoundSession("playback");
    refreshSound();
  };
  try {
    const address = URL.createObjectURL(new Blob([COLLECTOR], { type: "text/javascript" }));
    try {
      await context.audioWorklet.addModule(address);
    } finally {
      URL.revokeObjectURL(address);
    }
    speaker.wake();
    await context.resume();
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.7;
    const collector = new AudioWorkletNode(context, "collect");
    const downsample = createDownsampler(context.sampleRate);
    collector.port.onmessage = ({ data }: MessageEvent<Float32Array>) =>
      onSamples(downsample(data));
    source.connect(analyser);
    source.connect(collector);
    // Nothing runs unless it leads somewhere. The collector itself is silent.
    collector.connect(speaker.out);
    for (const track of stream.getTracks()) track.addEventListener("ended", onLost);
    return { pitches: (out) => analyser.getByteFrequencyData(out), close };
  } catch {
    close();
    throw new MicrophoneError("busy");
  }
}
