import type { ModelKind } from "@thelazyinn/core";

export const MODEL_KIND_OPTIONS: readonly { value: ModelKind; label: string }[] = [
  { value: "instructions", label: "Instructions, with portraits: Nano Banana, GPT Image" },
  { value: "sentences", label: "Plain sentences: Flux, Qwen, SDXL" },
  { value: "illustrious", label: "Tags: Illustrious, NoobAI" },
  { value: "pony", label: "Tags: Pony" },
  { value: "animagine", label: "Tags: Animagine" },
];

/** Reads "832 × 1216". Models want steps of 8, so both are rounded to that. */
export function readShape(text: string): [number, number] | undefined {
  const found = /^\s*(\d{2,5})\s*[x×*,\s]\s*(\d{2,5})\s*$/i.exec(text);
  if (!found) return undefined;
  const [width, height] = [found[1], found[2]].map((one) => Math.round(Number(one) / 8) * 8) as [
    number,
    number,
  ];
  const isFine = (side: number) => side >= 256 && side <= 4096;
  return isFine(width) && isFine(height) ? [width, height] : undefined;
}
