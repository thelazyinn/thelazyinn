import { EngineError } from "../engine/errors.js";

/** The kinds of story a sound can belong to. Basic sounds fit every story. */
export const SOUND_SECTIONS = ["home", "modern", "old", "dark"] as const;
export type SoundSection = (typeof SOUND_SECTIONS)[number];

export type PackSound = {
  id: string;
  /** What is heard, in plain words. It is all that is known about a sound when one is chosen. */
  line: string;
  kind: "background" | "effect";
  sections: readonly (SoundSection | "basics")[];
  /** Rain, wind and storms, which are looked for apart from the place. */
  isWeather?: boolean;
  size: number;
  hash: string;
};
export type SoundPack = { format: string; sounds: readonly PackSound[] };

/** Where sounds come from: the list is part of the app, the files are downloaded. */
export type SoundSource = { address: string; load: () => Promise<SoundPack> };

export const PACK_FORMAT = "lazyinn-sounds/1";

export function checkPack(pack: SoundPack): SoundPack {
  if (pack.format !== PACK_FORMAT) {
    throw new EngineError("INVALID", "This list of sounds needs a newer version of the app");
  }
  return pack;
}

export const isInSections = ({ sections }: PackSound, on: readonly SoundSection[]): boolean =>
  sections.some((one) => one === "basics" || on.includes(one));
