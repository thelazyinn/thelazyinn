/**
 * The sounds of paper, pencils and a rainy night, all made here from noise and simple tones, so there
 * is nothing to download. Browsers keep a page silent until somebody touches it: the first touch
 * starts the sound, and the button in the header stops it.
 */
import { pencil, type Stroke } from "./foley";

let audio: AudioContext | undefined;
let out: GainNode | undefined;
let hiss: AudioBuffer | undefined;
let muted = false;
let away = false;
let place = "door";
let raining = false;
let walked = 0;
let timer = 0;
const beds = new Map<"rain" | "fire", GainNode>();
const listeners = new Set<(on: boolean) => void>();

const isOn = (): boolean => !muted && audio !== undefined;
const tellAll = () => {
  for (const listener of listeners) listener(isOn());
};
const between = (low: number, high: number) => low + Math.random() * (high - low);

const noise = (ctx: AudioContext): AudioBufferSourceNode => {
  if (!hiss) {
    hiss = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
    const data = hiss.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
  }
  const source = ctx.createBufferSource();
  source.buffer = hiss;
  source.loop = true;
  return source;
};

/** A short piece of noise around one pitch: a crackle, a scrape, a knock. */
const burst = (
  at: number,
  pitch: number,
  length: number,
  volume: number,
  sharp = 1.4,
  attack = 0.002,
) => {
  if (!audio || !out) return;
  const source = noise(audio);
  const filter = new BiquadFilterNode(audio, { type: "bandpass", frequency: pitch, Q: sharp });
  const gain = audio.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(volume, at + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + attack + length);
  source.connect(filter).connect(gain).connect(out);
  source.start(at, Math.random() * 2);
  source.stop(at + attack + length + 0.02);
};
const tone = (at: number, pitch: number, length: number, volume: number, bend = 1) => {
  if (!audio || !out) return;
  const wave = new OscillatorNode(audio, { type: "sine", frequency: pitch });
  const gain = audio.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(volume, at + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
  if (bend !== 1) wave.frequency.exponentialRampToValueAtTime(pitch * bend, at + length);
  wave.connect(gain).connect(out);
  wave.start(at);
  wave.stop(at + length + 0.02);
};
const crumple = (now: number, grains: number, over: number, volume: number) => {
  for (let i = 0; i < grains; i += 1)
    burst(
      now + Math.random() * over,
      between(1800, 7000),
      between(0.012, 0.06),
      volume * Math.random(),
      0.8,
    );
};

const SOUNDS = {
  pick: (now: number) => crumple(now, 12, 0.2, 0.24),
  put: (now: number) => {
    burst(now, 150, 0.13, 0.7);
    crumple(now, 7, 0.12, 0.16);
  },
  brush: (now: number) => burst(now, between(1300, 2000), 0.16, 0.16, 0.6, 0.06),
  knock: (now: number) => {
    for (const at of [0, 0.17, 0.42]) {
      burst(now + at, 190, 0.12, 0.9);
      tone(now + at, 130, 0.12, 0.3, 0.6);
    }
  },
  lock: (now: number) => {
    burst(now, 2600, 0.03, 0.4, 5);
    burst(now + 0.11, 1500, 0.05, 0.5, 4);
  },
  bell: (now: number) => {
    for (const [i, pitch] of [1568, 3136, 4710].entries()) tone(now, pitch, 1.4 - i * 0.3, 0.07);
  },
  chime: (now: number) => {
    for (const [i, pitch] of [659, 523, 587, 392].entries()) tone(now + i * 0.42, pitch, 1.2, 0.1);
  },
  sing: (now: number) => {
    for (const [i, pitch] of [784, 880, 988, 784, 1175, 988].entries()) {
      tone(now + i * 0.24, pitch, 0.34, 0.08);
      burst(now + i * 0.24, pitch * 2, 0.24, 0.05, 9, 0.05);
    }
  },
  fire: (now: number) => {
    for (let i = 0; i < 26; i += 1)
      burst(now + Math.random() * 1.6, between(900, 3500), 0.03, between(0.08, 0.4));
  },
  tick: (now: number) => {
    burst(now, 2900, 0.02, 0.09, 6);
    burst(now + 0.5, 2300, 0.02, 0.07, 6);
  },
  clink: (now: number) => {
    tone(now, between(2300, 2900), 0.3, 0.03);
    tone(now + 0.02, between(3600, 4300), 0.2, 0.018);
  },
  cricket: (now: number) => {
    for (let i = 0; i < 4; i += 1) tone(now + i * 0.07, 4300, 0.045, 0.014);
  },
};
export type Sound = keyof typeof SOUNDS;

export function play(sound: Sound): void {
  if (!audio || muted || away) return;
  SOUNDS[sound](audio.currentTime + 0.01);
}

let writing: AudioBufferSourceNode | undefined;
export function stopWriting(): void {
  writing?.stop();
  writing = undefined;
}
/** Plays a line being written, and says how many seconds pass before it reaches the ear. */
export function write(strokes: Stroke[]): number {
  stopWriting();
  if (!audio || !out || muted || away) return 0;
  const samples = pencil(audio.sampleRate, strokes);
  const buffer = audio.createBuffer(1, samples.length, audio.sampleRate);
  buffer.copyToChannel(samples, 0);
  writing = new AudioBufferSourceNode(audio, { buffer });
  writing.connect(new GainNode(audio, { gain: 0.09 })).connect(out);
  writing.start();
  return Math.min(audio.outputLatency || 0, 0.4);
}

/** One small music-box note for each room, climbing as the night goes on. */
const NOTES = [392, 440, 523, 587, 659, 784, 880, 1047];
const pluck = () => {
  if (!audio || muted || away || performance.now() - walked < 180) return;
  walked = performance.now();
  const pitch = NOTES[Object.keys(ROOMS).indexOf(place)] ?? 523;
  const now = audio.currentTime + 0.01;
  tone(now, pitch, 0.7, 0.045);
  tone(now, pitch * 3, 0.16, 0.007);
};

/** What each room sounds like when nobody touches anything. */
const ROOMS: Record<
  string,
  { rain?: number; fire?: number; now?: Sound; every?: [number, number] }
> = {
  door: { rain: 0.07 },
  hallway: { rain: 0.018, now: "tick", every: [1000, 1000] },
  common: { fire: 0.05, now: "fire", every: [2500, 6000] },
  library: { rain: 0.018 },
  supper: { now: "clink", every: [1800, 5200] },
  studio: { rain: 0.014 },
  bedroom: { rain: 0.012, now: "cricket", every: [900, 2600] },
};

const bed = (name: "rain" | "fire", volume: number) => {
  if (!audio || !out) return;
  let gain = beds.get(name);
  if (!gain) {
    if (!volume) return;
    gain = new GainNode(audio, { gain: 0 });
    beds.set(name, gain);
    const [low, high] = name === "rain" ? [700, 5200] : [60, 420];
    const source = noise(audio);
    source
      .connect(new BiquadFilterNode(audio, { type: "highpass", frequency: low }))
      .connect(new BiquadFilterNode(audio, { type: "lowpass", frequency: high }))
      .connect(gain)
      .connect(out);
    source.start();
  }
  gain.gain.setTargetAtTime(volume, audio.currentTime, 0.4);
};

const setScene = () => {
  clearTimeout(timer);
  if (!isOn() || away) return;
  const scene = ROOMS[place];
  bed("rain", place === "common" && raining ? 0.06 : (scene?.rain ?? 0));
  bed("fire", scene?.fire ?? 0);
  const { now, every } = scene ?? {};
  if (!now || !every) return;
  const next = () => {
    play(now);
    timer = window.setTimeout(next, between(...every));
  };
  timer = window.setTimeout(next, between(...every));
};

const settle = () => {
  if (!audio) return;
  if (muted || away) {
    // Or the rest of the line would be heard later, with nobody writing.
    stopWriting();
    clearTimeout(timer);
    void audio.suspend();
  } else void audio.resume().then(setScene, () => undefined);
};

/** Has to be called from a touch, a click or a key, or the browser says no. */
export function wakeSound(): void {
  if (muted || (audio && audio.state === "running")) return;
  if (!audio) {
    try {
      audio = new AudioContext();
    } catch {
      return; // No sound on this device; the inn works without it.
    }
    out = new GainNode(audio, { gain: 0.9 });
    out.connect(audio.destination);
    tellAll();
  }
  settle();
}
export function toggleSound(): void {
  if (!audio) {
    muted = false;
    wakeSound();
    return;
  }
  muted = !muted;
  settle();
  tellAll();
}
export function onSound(listener: (on: boolean) => void): void {
  listeners.add(listener);
}
/** Quiet while the page is hidden or scrolled past. */
export function setAway(next: boolean): void {
  if (away === next) return;
  away = next;
  settle();
}
export function enterRoom(name: string): void {
  if (name === place) return;
  place = name;
  pluck();
  setScene();
}
export function setRain(on: boolean): void {
  raining = on;
  setScene();
}
