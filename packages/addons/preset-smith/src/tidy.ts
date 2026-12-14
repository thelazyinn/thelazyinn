import {
  type AskRequest,
  type Inn,
  PRESET_SCHEMA_VERSION,
  type PresetV1,
  type PresetValidationIssue,
} from "@thelazyinn/sdk";

export type TidyResult =
  | { readonly ok: true; readonly preset: PresetV1 }
  | { readonly ok: false; readonly error: string };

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

function extractJson(answer: string): { ok: true; value: unknown } | { ok: false; error: string } {
  const start = answer.indexOf("{");
  const end = answer.lastIndexOf("}");
  if (start === -1 || end <= start) return { ok: false, error: "There was no JSON in the answer." };
  try {
    return { ok: true, value: JSON.parse(answer.slice(start, end + 1)) };
  } catch {
    return { ok: false, error: "The answer was not valid JSON." };
  }
}

function listIssues(issues: readonly PresetValidationIssue[]): string {
  return issues
    .slice(0, MAX_LISTED_ISSUES)
    .map((issue) => `- ${issue.path.join(".") || "(whole preset)"}: ${issue.message}`)
    .join("\n");
}

/** Asks the main model for a better-grouped preset. Returns the first answer that passes the check. */
export async function tidyPreset(inn: Inn, draft: PresetV1): Promise<TidyResult> {
  const base = `Here is the preset:\n${JSON.stringify(draft)}`;
  let prompt = base;
  let problem = "";
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const request: AskRequest = {
      model: "main",
      system: SYSTEM,
      prompt,
      maxTokens: MAX_ANSWER_TOKENS,
    };
    const answer = await inn.ai.ask(request);
    const parsed = extractJson(answer);
    if (!parsed.ok) {
      problem = parsed.error;
      prompt = `${base}\n\nYour last answer could not be used. ${parsed.error} Answer with only the JSON.`;
      continue;
    }
    const candidate =
      typeof parsed.value === "object" && parsed.value !== null && !Array.isArray(parsed.value)
        ? { ...parsed.value, id: draft.id }
        : parsed.value;
    const checked = await inn.library.presets.validate(candidate);
    if (checked.ok) return { ok: true, preset: checked.preset };
    problem = listIssues(checked.issues);
    prompt = `${base}\n\nYour last answer:\n${answer}\n\nIt has these problems:\n${problem}\nFix them and answer with only the JSON.`;
  }
  return { ok: false, error: `The AI's answer could not be used (${problem.split("\n")[0]}).` };
}
