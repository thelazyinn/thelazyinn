import type { JsonObject, JsonValue, View } from "@thelazyinn/sdk";

export type InputView = Extract<View, { type: "input" }>;
export type LocalInputs = Record<string, { seen: string; value: JsonValue }>;

export const MAX_FILE = 10 * 1024 ** 2;

export function collectInputs(view: View, found: InputView[] = []): InputView[] {
  if (view.type === "input") found.push(view);
  else if ("children" in view) for (const child of view.children) collectInputs(child, found);
  else if (view.type === "tabs") {
    for (const tab of view.tabs) for (const child of tab.children) collectInputs(child, found);
  }
  return found;
}

export function emptyValue(input: InputView): JsonValue {
  switch (input.kind) {
    case "toggle":
      return false;
    case "file":
      return null;
    case "choice":
      return input.choices?.[0]?.value ?? "";
    default:
      return input.kind === "number" ? null : "";
  }
}

/** Keeps what the user typed. A field restarts only when the addon sends a different value. */
export function reconcile(local: LocalInputs, inputs: readonly InputView[]): LocalInputs {
  let next: LocalInputs | undefined;
  for (const input of inputs) {
    const seen = JSON.stringify(input.value ?? null);
    const have = local[input.name];
    if (have && have.seen === seen) continue;
    next ??= { ...local };
    next[input.name] = { seen, value: input.value ?? emptyValue(input) };
  }
  return next ?? local;
}

export const valuesOf = (local: LocalInputs, inputs: readonly InputView[]): JsonObject =>
  Object.fromEntries(inputs.map((input) => [input.name, local[input.name]?.value ?? null]));

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export async function readFileInput(file: File): Promise<{ name: string; data: string }> {
  if (file.size > MAX_FILE) throw new Error("That file is bigger than 10 MB");
  return { name: file.name, data: toBase64(new Uint8Array(await file.arrayBuffer())) };
}

export const percent = (value: number, max: number): number =>
  max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
