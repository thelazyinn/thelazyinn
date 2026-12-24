import type { Voice } from "@thelazyinn/core";

const names = new Intl.DisplayNames(["en"], { type: "language" });
const baseOf = (tag: string) => tag.split(/[-_]/)[0]?.toLowerCase() ?? tag;

/** `en` becomes "English", and `en-GB` "British English". */
export function languageName(tag: string): string {
  try {
    return names.of(tag.replace("_", "-")) ?? tag;
  } catch {
    return tag;
  }
}

const SPOKEN =
  "ar bn bg ca cs da de el en es et fa fi fil fr gu he hi hr hu id it ja kn ko lt lv ml mr ms nl no pa pl pt ro ru sk sl sr sv sw ta te th tr uk ur vi zh";

const byName = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label);
const asOption = (value: string) => ({ value, label: languageName(value) });

export const LANGUAGES = SPOKEN.split(" ").map(asOption).sort(byName);

/** The languages some of these voices were made for. */
export const languagesOf = (voices: readonly Voice[]) =>
  [...new Set(voices.flatMap(({ language }) => (language ? [baseOf(language)] : [])))]
    .map(asOption)
    .sort(byName);

/** What tells voices apart in a list, such as "Female · British English · Warm". */
export const describeVoice = ({ about, gender, language }: Voice): string =>
  [
    gender && gender !== "neutral" && (gender === "female" ? "Female" : "Male"),
    language && languageName(language),
    about,
  ]
    .filter(Boolean)
    .join(" · ");
