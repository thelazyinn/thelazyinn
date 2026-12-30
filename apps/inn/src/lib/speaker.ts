import { isIosApp } from "../platform";
import { createPhoneSpeakers, type SoundLostError } from "./phoneSpeakers";

/** A place for sound to go. Connect to `out`, never to the context's own destination. */
export type Speaker = {
  context: AudioContext;
  out: AudioNode;
  /** Something is about to be heard. The first time, browsers allow it only in a press. */
  wake: () => void;
  /** Holds everything where it is, until it wakes. */
  rest: () => void;
  /** There is nothing left to hear for now. */
  idle: () => void;
  close: () => void;
};
export type OpenSpeaker = (
  options: AudioContextOptions | undefined,
  /** The sound is gone for good, and the speaker is closed. */
  onLost: (error: SoundLostError) => void,
) => Speaker;

export const plainSpeaker = (context: AudioContext): Speaker => ({
  context,
  out: context.destination,
  wake: () => void context.resume(),
  rest: () => void context.suspend(),
  idle: () => {},
  close: () => void context.close(),
});

let phone: ReturnType<typeof createPhoneSpeakers> | undefined;
function phoneSpeakers() {
  if (phone) return phone;
  // WebKit leaves streams off the lock screen only once the page has a media session.
  void navigator.mediaSession;
  phone = createPhoneSpeakers({
    newContext: (options) => new AudioContext(options),
    newElement: () => new Audio(),
    isHidden: () => document.visibilityState === "hidden",
  });
  document.addEventListener("visibilitychange", phone.visibilityChanged);
  return phone;
}

export const openSpeaker: OpenSpeaker = (options, onLost) =>
  isIosApp() ? phoneSpeakers().open(options, onLost) : plainSpeaker(new AudioContext(options));

/** After the microphone, an iPhone's output may be dead without saying so. */
export function refreshSound(): void {
  void phone?.refresh();
}
