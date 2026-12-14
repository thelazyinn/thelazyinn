export type TrackCommand =
  | { readonly kind: "show" }
  | {
      readonly kind: "set";
      readonly who: string;
      readonly meter: string;
      readonly value: number;
      readonly max?: number;
    }
  | { readonly kind: "add"; readonly who: string; readonly meter: string; readonly delta: number }
  | { readonly kind: "note"; readonly who: string; readonly label: string; readonly text: string }
  | { readonly kind: "item"; readonly who: string; readonly item: string; readonly delta: number }
  | { readonly kind: "error"; readonly error: string };

export const TRACK_USAGE =
  "/track Mira HP 12/20 · /track Mira HP -3 · /track Mira note Mood = wary · /track Mira item Rope +2";

const SET = /^(\d+(?:\.\d+)?)(?:\/(\d+(?:\.\d+)?))?$/;
const DELTA = /^[+-]\d+(?:\.\d+)?$/;

function splitWho(args: string, names: readonly string[]): [string, string] {
  const lower = args.toLowerCase();
  const known = [...names]
    .sort((a, b) => b.length - a.length)
    .find((name) => lower.startsWith(`${name.toLowerCase()} `));
  if (known) return [known, args.slice(known.length).trim()];
  const [first = "", ...rest] = args.split(/\s+/);
  return [first, rest.join(" ")];
}

const error = (text: string): TrackCommand => ({
  kind: "error",
  error: `${text} Try: ${TRACK_USAGE}`,
});

export function parseTrack(args: string, names: readonly string[]): TrackCommand {
  const text = args.trim();
  if (!text) return { kind: "show" };
  const [who, rest] = splitWho(text, names);
  const words = rest.split(/\s+/).filter(Boolean);
  if (!who || words.length < 2) return error("I need a character and what to change.");

  const [first = "", ...others] = words;
  if (first.toLowerCase() === "note") {
    const [label = "", ...value] = others.join(" ").split("=");
    if (!label.trim()) return error("A note needs a name.");
    return { kind: "note", who, label: label.trim(), text: value.join("=").trim() };
  }
  if (first.toLowerCase() === "item") {
    const amount = others.at(-1) ?? "";
    const item = others.slice(0, -1).join(" ");
    if (!item || !/^[+-]\d+$/.test(amount)) return error("An item needs a name and +1 or -1.");
    return { kind: "item", who, item, delta: Number(amount) };
  }
  const amount = words.at(-1) ?? "";
  const meter = words.slice(0, -1).join(" ");
  if (DELTA.test(amount)) return { kind: "add", who, meter, delta: Number(amount) };
  const set = SET.exec(amount);
  if (set?.[1]) {
    const max = set[2] === undefined ? undefined : Number(set[2]);
    return {
      kind: "set",
      who,
      meter,
      value: Number(set[1]),
      ...(max === undefined ? {} : { max }),
    };
  }
  return error("I couldn't read that amount.");
}
