import type { HeardSound, SoundLevel, TalkCue } from "@thelazyinn/core";

import type { SoundLostError } from "../../lib/phoneSpeakers";
import type { OpenSpeaker, Speaker } from "../../lib/speaker";

/** What the background makes room for. */
export type Room = "open" | "voice" | "microphone";

const LEVELS: Record<SoundLevel, number> = { off: 0, soft: 0.5, normal: 1, loud: 1.7 };
const LOUDNESS = { soft: 0.4, normal: 1, loud: 1.7 };
/** How much of a sound's brightness is left, and how much of it comes straight or by way of the room. */
const PLACES = {
  here: { bright: 20_000, dry: 1, wet: 0.05 },
  far: { bright: 1_900, dry: 0.65, wet: 0.75 },
  wall: { bright: 560, dry: 2, wet: 0.2 },
};
/** The recordings are kept quiet so that several fit together, and brought up here. */
const BACKGROUND = 0.5;
const EFFECTS = 0.57;
/** Nearly silent with the microphone on, so it hears the person and not the story. */
const ROOMS: Record<Room, { loud: number; seconds: number }> = {
  open: { loud: 1, seconds: 1.8 },
  voice: { loud: 0.45, seconds: 0.6 },
  microphone: { loud: 0.05, seconds: 0.35 },
};
const FADE = 4;
const LET_GO = 0.25;

type Bed = { gain: GainNode; source?: AudioBufferSourceNode };
type Effect = { gain: GainNode; source: AudioBufferSourceNode };
type Deps = {
  open: OpenSpeaker;
  /** The recording of a background sound. */
  load: (id: string) => Promise<Blob | null>;
};

const vary = (share: number) => 1 + (Math.random() * 2 - 1) * share;

function roomOf(audio: AudioContext): AudioBuffer {
  const length = Math.round(audio.sampleRate * 2.6);
  const echo = audio.createBuffer(2, length, audio.sampleRate);
  for (const side of [0, 1]) {
    const out = echo.getChannelData(side);
    let smooth = 0;
    for (let at = 0; at < length; at += 1) {
      smooth += (Math.random() * 2 - 1 - smooth) * 0.35;
      out[at] = smooth * Math.exp((-at / audio.sampleRate) * 2.6);
    }
  }
  return echo;
}

/** What is heard around the voices: backgrounds that go on, and one effect at a time. */
export function createScape({ open, load }: Deps) {
  let parts:
    | {
        speaker: Speaker;
        audio: AudioContext;
        beds: GainNode;
        duck: GainNode;
        effects: GainNode;
        echo: AudioNode;
      }
    | undefined;
  let isClosed = false;
  let isPaused = false;
  let room: Room = "open";
  let levels = { background: LEVELS.normal, effects: LEVELS.normal };
  const beds = new Map<string, Bed>();
  let playing: Effect | undefined;

  const glide = (param: AudioParam, to: number, seconds: number) => {
    const now = parts?.audio.currentTime ?? 0;
    // Holds the value it has reached, or a fade that is cut short would jump.
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.setTargetAtTime(to, now, seconds / 3);
  };

  /** Laid again when the scene is set the next time. */
  const lost = (error: SoundLostError) => {
    parts = undefined;
    playing = undefined;
    beds.clear();
    console.warn("The background sound stopped", error);
  };

  const start = () => {
    if (parts) return parts;
    const speaker = open(undefined, lost);
    const audio = speaker.context;
    const out = audio.createDynamicsCompressor();
    out.threshold.value = -6;
    out.ratio.value = 8;
    out.attack.value = 0.003;
    out.connect(speaker.out);
    const into = (target: AudioNode, loud: number) => {
      const gain = audio.createGain();
      gain.gain.value = loud;
      gain.connect(target);
      return gain;
    };
    const backgrounds = into(out, levels.background * BACKGROUND);
    const effects = into(out, levels.effects * EFFECTS);
    const echo = audio.createConvolver();
    echo.buffer = roomOf(audio);
    echo.connect(effects);
    const duck = into(backgrounds, ROOMS[room].loud);
    parts = { speaker, audio, beds: backgrounds, duck, effects, echo };
    if (isPaused) speaker.rest();
    else speaker.wake();
    return parts;
  };

  const lay = async (id: string) => {
    const { audio, duck } = start();
    const gain = audio.createGain();
    gain.gain.value = 0;
    gain.connect(duck);
    const bed: Bed = { gain };
    beds.set(id, bed);
    try {
      const file = await load(id);
      const buffer = file && (await audio.decodeAudioData(await file.arrayBuffer()));
      if (isClosed || beds.get(id) !== bed) return;
      if (!buffer) throw new Error("There is no such sound");
      const source = audio.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.connect(gain);
      // Not always from the same place, so a scene doesn't open the same way twice.
      source.start(0, Math.random() * buffer.duration);
      bed.source = source;
      glide(gain.gain, 1, FADE);
    } catch (error) {
      // Asked for again when the scene is set the next time.
      if (beds.get(id) === bed) beds.delete(id);
      gain.disconnect();
      if (!isClosed) console.warn("A background sound is missing", error);
    }
  };

  const lift = (id: string, { gain, source }: Bed) => {
    beds.delete(id);
    if (!source || !parts) return gain.disconnect();
    glide(gain.gain, 0, FADE);
    source.stop(parts.audio.currentTime + FADE * 2);
    source.onended = () => gain.disconnect();
  };

  const hushEffect = () => {
    if (!playing || !parts) return;
    glide(playing.gain.gain, 0, LET_GO);
    playing.source.stop(parts.audio.currentTime + LET_GO * 2);
    playing = undefined;
  };

  return {
    /** Fades to these backgrounds. Those that go on aren't touched. */
    async setScene(ids: readonly string[]): Promise<void> {
      if (isClosed) return;
      for (const [id, bed] of beds) if (!ids.includes(id)) lift(id, bed);
      await Promise.all(ids.filter((id) => !beds.has(id)).map(lay));
    },
    async effect(
      { file }: HeardSound,
      { place, loudness }: Pick<TalkCue, "place" | "loudness">,
      /** Asked again once the sound is ready, because the moment may be over. */
      isWanted: () => boolean = () => true,
    ): Promise<void> {
      if (isClosed) return;
      const { audio, effects, echo } = start();
      const buffer = await audio.decodeAudioData(await file.arrayBuffer());
      if (isClosed || room === "microphone" || !isWanted()) return;
      hushEffect();
      const { bright, dry, wet } = PLACES[place];
      const source = audio.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = vary(0.04);
      const soften = audio.createBiquadFilter();
      soften.type = "lowpass";
      soften.frequency.value = bright;
      const gain = audio.createGain();
      gain.gain.value = LOUDNESS[loudness] * vary(0.1);
      source.connect(soften).connect(gain);
      for (const [target, share] of [
        [effects, dry],
        [echo, wet],
      ] as const) {
        const way = audio.createGain();
        way.gain.value = share;
        gain.connect(way).connect(target);
      }
      const mine = { gain, source };
      playing = mine;
      source.onended = () => {
        if (playing === mine) playing = undefined;
      };
      source.start();
    },
    makeRoom(next: Room) {
      if (room === next) return;
      room = next;
      if (next === "microphone") hushEffect();
      if (parts) glide(parts.duck.gain, ROOMS[next].loud, ROOMS[next].seconds);
    },
    setLevels(background: SoundLevel, effects: SoundLevel) {
      levels = { background: LEVELS[background], effects: LEVELS[effects] };
      if (!parts) return;
      glide(parts.beds.gain, levels.background * BACKGROUND, 0.4);
      glide(parts.effects.gain, levels.effects * EFFECTS, 0.4);
    },
    /** Browsers start sound only after a tap, so it gets ready in one when it will be needed. */
    unlock(isNeeded: boolean) {
      if (isNeeded && !isClosed) start();
      if (!isPaused) parts?.speaker.wake();
    },
    pause() {
      isPaused = true;
      parts?.speaker.rest();
    },
    resume() {
      isPaused = false;
      parts?.speaker.wake();
    },
    enter() {
      isClosed = false;
    },
    close() {
      isClosed = true;
      const old = parts;
      if (!old) return;
      glide(old.beds.gain, 0, LET_GO);
      glide(old.effects.gain, 0, LET_GO);
      parts = undefined;
      playing = undefined;
      beds.clear();
      setTimeout(() => old.speaker.close(), LET_GO * 2_000);
    },
  };
}
export type Scape = ReturnType<typeof createScape>;
