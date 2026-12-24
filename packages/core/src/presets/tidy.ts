import { PRESET_SCHEMA_VERSION, type PresetV1 } from "@thelazyinn/sdk";
import type { Store } from "../db/store.js";
import type { ModelRef } from "../engine/ai.js";
import { EngineError } from "../engine/errors.js";
import type { Library } from "../engine/library.js";
import { readSettings } from "../engine/settings.js";
import type { Turns } from "../engine/turns.js";
import { firstJsonObject } from "../pictures/writer.js";
import { validatePresetV1 } from "./schema.js";

const MAX_RETRIES = 2;
const MAX_LISTED_ISSUES = 15;
const MAX_ANSWER_TOKENS = 12_000;

const SYSTEM = `You tidy roleplay presets for an app. You receive one preset as JSON in the format "${PRESET_SCHEMA_VERSION}" and answer with one improved preset as JSON, nothing else.

Do:
- Group the toggle controls into a few sections (at most 6) with short, clear titles.
- Give each control a short plain label and a one-line description.
- Where several toggles are alternatives to each other (for example different writing styles), you may replace them with one radio or select control whose options keep the same prompt text.

Do not:
- Change, shorten or rewrite any prompt text, or add instructions of your own.
- Change "id", "schemaVersion", or the position of "@history" and the @anchor markers in "order".
- Leave out any prompt. Every prompt without a depth must stay in "order".

Control types: toggle {id,type,label,description?,defaultValue:boolean,prompt?,role?,depth?}, radio and select {id,type,label,options:[{value,label,description?,prompt?}],defaultValue:string}. Ids start with a letter and use only letters, digits, "-" and "_".`;

/** Every text a preset can send, whichever switch or block holds it. */
const promptsOf = (preset: PresetV1): string[] => [
  ...preset.blocks.map((block) => block.prompt),
  ...preset.sections
    .flatMap((section) => section.controls)
    .flatMap((control) => [
      ...("prompt" in control ? [control.prompt] : []),
      ...("offPrompt" in control ? [control.offPrompt] : []),
      ...("options" in control ? control.options.map((option) => option.prompt) : []),
    ])
    .filter((prompt) => prompt !== undefined),
];
const sameWords = (text: string) => text.replace(/\s+/g, " ").trim();

/** The prompts of `before` that `after` no longer has word for word. */
function lostPrompts(before: PresetV1, after: PresetV1): string[] {
  const kept = new Set(promptsOf(after).map(sameWords));
  return promptsOf(before).filter((prompt) => !kept.has(sameWords(prompt)));
}

/**
 * Asks the main model to group a preset's switches better, and saves the first answer that passes
 * the check as a copy. The preset itself is never changed.
 */
export async function tidyPreset(
  deps: { store: Store; library: Library; turns: Pick<Turns, "ask"> },
  input: { id: string; name: string; model?: ModelRef | null; signal?: AbortSignal },
): Promise<{ id: string }> {
  const { preset } = await deps.library.preset(input.id);
  const ref = input.model ?? (await readSettings(deps.store)).mainModel;
  if (!ref) throw new EngineError("NO_MODEL", "No model is chosen yet");
  const base = `Here is the preset:\n${JSON.stringify(preset)}`;
  let text = base;
  let problem = "";
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    const answer = await deps.turns.ask({
      purpose: "presetTidy",
      ref,
      system: SYSTEM,
      text,
      maxTokens: MAX_ANSWER_TOKENS,
      signal: input.signal,
    });
    const found = firstJsonObject(answer, (value) => Array.isArray(value.order));
    const checked = found && validatePresetV1({ ...found, id: preset.id, name: input.name });
    const lost = checked?.ok ? lostPrompts(preset, checked.preset) : [];
    if (checked?.ok && lost.length === 0) {
      return deps.library.savePreset({ preset: checked.preset });
    }
    const issues = checked && !checked.ok ? checked.issues : [];
    problem = checked?.ok
      ? lost
          .slice(0, MAX_LISTED_ISSUES)
          .map(
            (prompt) => `- Left out or changed: ${JSON.stringify(sameWords(prompt).slice(0, 200))}`,
          )
          .join("\n")
      : checked
        ? issues
            .slice(0, MAX_LISTED_ISSUES)
            .map((issue) => `- ${issue.path.join(".") || "(whole preset)"}: ${issue.message}`)
            .join("\n")
        : "There was no preset in the answer.";
    text = `${base}\n\nYour last answer:\n${answer}\n\nIt has these problems:\n${problem}\nFix them and answer with only the JSON.`;
  }
  throw new EngineError(
    "BAD_ANSWER",
    "The AI's answer couldn't be used. Your preset is unchanged",
    {
      providerMessage: problem.split("\n")[0],
    },
  );
}
