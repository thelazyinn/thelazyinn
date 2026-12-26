type Kind = "playback" | "play-and-record";

/**
 * Only Safari's engine has this. Without it an iPhone's silent switch mutes voices, and it must be
 * told before the microphone opens.
 */
export function setSoundSession(kind: Kind): void {
  const { audioSession } = navigator as Navigator & { audioSession?: { type: string } };
  if (audioSession) audioSession.type = kind;
}
