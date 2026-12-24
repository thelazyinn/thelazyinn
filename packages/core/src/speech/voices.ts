import type { Voice } from "../services/types.js";

/** Google lists its own voices by name only. The style and the gender are from its documentation. */
const GEMINI: Record<string, [about: string, gender: "female" | "male"]> = {
  Zephyr: ["Bright", "female"],
  Puck: ["Upbeat", "male"],
  Charon: ["Informative", "male"],
  Kore: ["Firm", "female"],
  Fenrir: ["Excitable", "male"],
  Leda: ["Youthful", "female"],
  Orus: ["Firm", "male"],
  Aoede: ["Breezy", "female"],
  Callirrhoe: ["Easy-going", "female"],
  Autonoe: ["Bright", "female"],
  Enceladus: ["Breathy", "male"],
  Iapetus: ["Clear", "male"],
  Umbriel: ["Easy-going", "male"],
  Algieba: ["Smooth", "male"],
  Despina: ["Smooth", "female"],
  Erinome: ["Clear", "female"],
  Algenib: ["Gravelly", "male"],
  Rasalgethi: ["Informative", "male"],
  Laomedeia: ["Upbeat", "female"],
  Achernar: ["Soft", "female"],
  Alnilam: ["Firm", "male"],
  Schedar: ["Even", "male"],
  Gacrux: ["Mature", "female"],
  Pulcherrima: ["Forward", "female"],
  Achird: ["Friendly", "male"],
  Zubenelgenubi: ["Casual", "male"],
  Vindemiatrix: ["Gentle", "female"],
  Sadachbia: ["Lively", "male"],
  Sadaltager: ["Knowledgeable", "male"],
  Sulafat: ["Warm", "female"],
};

export const GEMINI_VOICES: readonly Voice[] = Object.entries(GEMINI).map(
  ([id, [about, gender]]) => ({ id, name: id, about, gender }),
);
const GEMINI_BY_NAME = new Map(GEMINI_VOICES.map((voice) => [voice.id.toLowerCase(), voice]));

const KOKORO: Record<string, string> = {
  a: "en-US",
  b: "en-GB",
  e: "es",
  f: "fr",
  h: "hi",
  i: "it",
  j: "ja",
  p: "pt-BR",
  z: "zh",
};
const LANGUAGE_WORDS: Record<string, string> = {
  arabic: "ar",
  chinese: "zh",
  dutch: "nl",
  english: "en",
  french: "fr",
  german: "de",
  hindi: "hi",
  indonesian: "id",
  italian: "it",
  japanese: "ja",
  korean: "ko",
  polish: "pl",
  portuguese: "pt",
  russian: "ru",
  spanish: "es",
  turkish: "tr",
  ukrainian: "uk",
  vietnamese: "vi",
};
const FEMALE = /^(female|woman|girl|lady|princess|queen)$/;
const MALE = /^(male|man|boy|guy|gentleman|king)$/;

export function asGender(said: unknown): Voice["gender"] {
  const gender = String(said).toLowerCase();
  return gender === "female" || gender === "male" || gender === "neutral" ? gender : undefined;
}

/** Many services list only ids, which often say the language and who it sounds like. */
export function voiceFromId(id: string, name: string): Voice {
  const gemini = GEMINI_BY_NAME.get(id.toLowerCase());
  if (gemini) return { ...gemini, id };
  const kokoro = /^([abefhijpz])([fm])_[a-z]/.exec(id);
  if (kokoro) {
    const gender = kokoro[2] === "f" ? "female" : "male";
    return { id, name, language: KOKORO[kokoro[1] ?? ""], gender };
  }
  const words = id.toLowerCase().split(/[^a-z]+/);
  const language =
    /^([a-z]{2,3}-[A-Z]{2})-/.exec(id)?.[1] ??
    /^(?:aura|flux)-.*-([a-z]{2})$/.exec(id)?.[1] ??
    /^(en|es|fr|de|it|pt|hi|ja|ko|zh|nl|ar|ru)_[a-z]/.exec(id)?.[1] ??
    LANGUAGE_WORDS[words[0] ?? ""];
  const gender = words.some((word) => FEMALE.test(word))
    ? ("female" as const)
    : words.some((word) => MALE.test(word))
      ? ("male" as const)
      : undefined;
  return { id, name, ...(language && { language }), ...(gender && { gender }) };
}

const base = (tag: string) => tag.toLowerCase().split(/[-_]/)[0];

/** A voice without a language of its own speaks every language its model knows. */
export const speaksLanguage = (voice: Voice, language: string | null): boolean =>
  !language || !voice.language || base(voice.language) === base(language);

/** The voices for a language, or all of them when none says it speaks it. */
export function voicesFor(voices: readonly Voice[], language: string | null): readonly Voice[] {
  const fitting = voices.filter((voice) => speaksLanguage(voice, language));
  return fitting.length > 0 ? fitting : voices;
}
