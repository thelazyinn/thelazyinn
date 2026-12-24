import type { ModelKind, PictureRequest, PictureSize } from "./types.js";

export const MODEL_KINDS = [
  "instructions",
  "sentences",
  "illustrious",
  "pony",
  "animagine",
] as const satisfies readonly ModelKind[];

type Style = {
  /** How the writer has to put the prompt. */
  guide: string;
  /** Added around a tag prompt, which these models were taught to expect. */
  before: string;
  after: string;
  leaveOut: string;
};

export const PICTURE_SHAPES: Record<PictureSize, readonly [number, number]> = {
  square: [1024, 1024],
  portrait: [832, 1216],
  landscape: [1216, 832],
};
const TAG_GUIDE = `Write "prompt" as short lowercase English tags separated by commas, the way Danbooru tags pictures, 15 to 35 of them, in this order: how many people (such as 1girl, 1boy, 2girls), each person's hair, eyes and build, clothes, expression, pose and action, framing, place, light. No sentences and no names. Write "leaveOut" as tags too.`;
const sentences = (length: string) =>
  `Write "prompt" as plain sentences, ${length}. Begin with the people and what they do, then clothes, place, light and framing. Say what is there, not what is missing, and keep "leaveOut" empty unless something is likely to appear by mistake. No lists of keywords and no words like "masterpiece" or "8k".`;

export const STYLES: Record<ModelKind, Style> = {
  instructions: {
    guide: sentences("30 to 90 words"),
    before: "",
    after: "",
    leaveOut: "",
  },
  sentences: {
    guide: sentences("40 to 110 words"),
    before: "",
    after: "",
    leaveOut: "",
  },
  illustrious: {
    guide: TAG_GUIDE,
    before: "masterpiece, best quality, amazing quality",
    after: "",
    leaveOut:
      "lowres, worst quality, bad quality, bad anatomy, bad hands, extra digits, jpeg artifacts, signature, watermark, text",
  },
  pony: {
    guide: TAG_GUIDE,
    before: "score_9, score_8_up, score_7_up",
    after: "",
    leaveOut: "score_6, score_5, score_4, bad anatomy, bad hands, signature, watermark, text",
  },
  animagine: {
    guide: TAG_GUIDE,
    before: "",
    after: "masterpiece, high score, great score, absurdres",
    leaveOut:
      "lowres, bad anatomy, bad hands, extra digits, cropped, worst quality, low quality, low score, bad score, signature, watermark, text, blurry",
  },
};

export const isTagKind = (kind: ModelKind): boolean =>
  kind === "illustrious" || kind === "pony" || kind === "animagine";

/** What kind of model a name points to. Nothing when the name doesn't tell. */
export function kindByName(name: string): ModelKind | undefined {
  if (/pony/i.test(name)) return "pony";
  if (/animagine/i.test(name)) return "animagine";
  if (
    /illustrious|noob-?(ai|xl)|(^|[-_/. ])wai[-_]|novelai|nai-diffusion|hassaku|aniflatmix|artiwaifu/i.test(
      name,
    )
  ) {
    return "illustrious";
  }
  if (/kontext|flux[-_. ]?2|(image|qwen)[-_a-z0-9]*edit|gpt-image|nano-?banana/i.test(name)) {
    return "instructions";
  }
  if (/flux|qwen|z[-_]image|hidream|krea|stable-?diffusion-?3|sd-?3/i.test(name)) {
    return "sentences";
  }
  return undefined;
}

/** Puts the tags a model expects around what the writer wrote, once. */
export function dress(kind: ModelKind, prompt: string): string {
  const { before, after } = STYLES[kind];
  const has = new Set(prompt.split(",").map((tag) => tag.trim().toLowerCase()));
  const missing = (tags: string) => tags.split(", ").filter((tag) => tag && !has.has(tag));
  return [...missing(before), prompt, ...missing(after)].join(isTagKind(kind) ? ", " : " ");
}

/** Both lists without doubles. */
export function joinTags(first: string, second: string): string {
  const seen = new Set<string>();
  return `${first},${second}`
    .split(",")
    .map((tag) => tag.trim())
    .filter((tag) => tag && !seen.has(tag.toLowerCase()) && seen.add(tag.toLowerCase()))
    .join(", ");
}

/** A prompt with the names of the pictures sent along, and the looks of those whose picture wasn't. */
export function addressed(kind: ModelKind, request: PictureRequest): string {
  if (isTagKind(kind)) return request.prompt;
  const cast = request.cast ?? [];
  const sent = request.references.map(
    (hash) => cast.find((person) => person.references.includes(hash))?.name,
  );
  const lines = [...new Set(sent)].flatMap((name) => {
    if (!name) return [];
    const at = sent.flatMap((one, index) => (one === name ? [index + 1] : []));
    return at.length === 1
      ? [`Image ${at[0]} is ${name}.`]
      : [`Images ${at.join(", ")} are all ${name}.`];
  });
  const missing = cast.flatMap((person) =>
    person.features && !sent.includes(person.name) ? [`${person.name}: ${person.features}.`] : [],
  );
  if (lines.length > 0) {
    lines.push(
      request.sheet
        ? "Keep each person's face, hair and build as in their image. Keep their clothes too, unless the text below says what they wear."
        : "Show the same person. Where the text below says something different, follow the text.",
    );
  }
  return [[...lines, ...missing].join(" "), request.prompt].filter(Boolean).join("\n\n");
}
