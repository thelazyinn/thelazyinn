/** A sound the writer asked for in the text, such as `<sfx: heavy door slams | far>`. */
export type Cue = {
  what: string;
  place: "here" | "far" | "wall";
  loudness: "soft" | "normal" | "loud";
};

const CUE = /<sfx:([^>\n]*)>/gi;
/** With the space after it where one stands before it, so words neither move apart nor together. */
const HIDDEN = /((?:^|\s)["“«(*_]*)(?:<sfx:[^>\n]*> ?)+|<sfx:[^>\n]*>/gi;
const UNFINISHED = /<(?:s(?:f(?:x(?::[^>\n]*)?)?)?)?$/i;

function readCue(inside: string): Cue {
  const [what = "", ...rest] = inside.split("|");
  const how = rest.join(" ").toLowerCase();
  return {
    what: what.replace(/\s+/g, " ").trim(),
    place: /\bwall\b|\bmuffled\b/.test(how) ? "wall" : /\bfar\b/.test(how) ? "far" : "here",
    loudness: /\bsoft\b/.test(how) ? "soft" : /\bloud\b/.test(how) ? "loud" : "normal",
  };
}

export function writeCue({ what, place, loudness }: Cue): string {
  const how = [
    place === "far" && "far",
    place === "wall" && "behind wall",
    loudness !== "normal" && loudness,
  ].filter(Boolean);
  return `<sfx: ${[what, ...how].join(" | ")}>`;
}

/** Puts `mark` where each tag was, and returns the tags in the same order. */
export function takeCues(text: string, mark: string): { text: string; cues: Cue[] } {
  const cues: Cue[] = [];
  const left = text.replace(CUE, (_, inside: string) => {
    const cue = readCue(inside);
    if (!cue.what) return "";
    cues.push(cue);
    return mark;
  });
  return { text: left, cues };
}

/** For text that ended early, perhaps in the middle of a tag. */
export const withoutHalfCue = (text: string): string => text.replace(UNFINISHED, "").trimEnd();

/** Text as people see it. `isArriving` also hides a tag that has only begun. */
export function withoutCues(text: string, isArriving = false): string {
  if (!text.includes("<")) return text;
  const whole = text.replace(HIDDEN, (_, before: string | undefined) => before ?? "");
  return isArriving ? whole.replace(UNFINISHED, "") : whole;
}
