import type { Store } from "../db/store.js";
import type { DecisionAnswer, DecisionQuestion } from "../services/types.js";
import type { Ai, ModelRef } from "./ai.js";
import { EngineError, toEngineError } from "./errors.js";
import { estimateTokens } from "./prompt.js";
import type { Settings } from "./settings.js";
import type { Purpose, Turns } from "./turns.js";

/** `question` is asked as written. `options` holds what each answer means, by the answer itself. */
export type Questions = Readonly<Record<string, DecisionQuestion>>;

export type Decided = {
  /** Only what was answered with one of the options. */
  answers: Record<string, DecisionAnswer>;
  /** Why nothing answered, when both models failed. */
  error?: EngineError;
};

const FIRST_TRY = 10_000;
const LEAST_ROOM = 500;
/** OpenRouter and NanoGPT refuse a question with more than 255. */
const MOST_OPTIONS = 250;

const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();

/**
 * Which option a written answer means. "Anna" is never read as "Ann", and an answer that names
 * two of them means neither.
 */
export function readChoice(said: string, options: readonly string[]): string | undefined {
  const exact = options.find((option) => option === said.trim());
  if (exact !== undefined) return exact;
  let rest = ` ${plain(said)} `;
  // "C" and "C++" look the same without their signs, so only an exact answer can mean one of them.
  const clear = options.filter(
    (option) => plain(option) && options.every((o) => o === option || plain(o) !== plain(option)),
  );
  const whole = clear.find((option) => plain(option) === rest.trim());
  if (whole !== undefined) return whole;
  const named: string[] = [];
  for (const option of clear.sort((a, b) => b.length - a.length)) {
    const words = plain(option);
    if (!rest.includes(` ${words} `)) continue;
    named.push(option);
    // Every place is taken out, so that a shorter name inside a longer one isn't found again.
    rest = rest.split(` ${words} `).join("  ");
  }
  return named.length === 1 ? named[0] : undefined;
}

const SYSTEM = `You answer questions about a text by choosing from fixed options. For each question write one line: the question's name, a colon, and the exact name of one option. Write nothing else.`;

function writeQuestions(questions: Questions): string {
  return Object.entries(questions)
    .map(([name, { question, options }]) =>
      [
        `${name}: ${question}`,
        ...Object.entries(options).map(([option, meaning]) => `- ${option}: ${meaning}`),
      ].join("\n"),
    )
    .join("\n\n");
}

function readLines(said: string, questions: Questions): Record<string, DecisionAnswer> {
  const lines = new Map<string, string>();
  for (const line of said.split("\n")) {
    const found = /^[\s*\-"'`]*([\w.-]+)[\s*"'`]*[:=](.*)$/.exec(line);
    if (found?.[1] && found[2]) lines.set(found[1], found[2]);
  }
  const isSame = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const names = Object.keys(questions);
  const answerTo = (name: string) =>
    lines.get(name) ??
    (names.filter((other) => isSame(other, name)).length === 1
      ? [...lines].findLast(([line]) => isSame(line, name))?.[1]
      : undefined);
  return Object.fromEntries(
    Object.entries(questions).flatMap(([name, { options }]) => {
      const choice = readChoice(answerTo(name) ?? "", Object.keys(options));
      return choice === undefined ? [] : [[name, { choice }]];
    }),
  );
}

/**
 * Picks from fixed options: the decision model first, then the helper model. The caller has a
 * plain rule ready for what stays unanswered.
 */
export async function decide(
  parts: { store: Store; ai: Ai; turns: Turns },
  input: {
    purpose: Purpose;
    settings: Settings;
    /** What to read before choosing. */
    state: string;
    /** Which end of `state` to keep when a model can't take all of it. */
    keep: "start" | "end";
    questions: Questions;
    /** The helper model's instructions for a single question, answered with the option alone. */
    system?: string;
    /** Used when neither a decision model nor a helper model is chosen. */
    fallback: ModelRef | null;
    chatId?: string;
    addonId?: string;
    signal: AbortSignal;
  },
): Promise<Decided> {
  const { settings, questions, signal } = input;
  const used = {
    purpose: input.purpose,
    ...(input.chatId && { chatId: input.chatId }),
    ...(input.addonId && { addonId: input.addonId }),
  };
  let answers: Record<string, DecisionAnswer> = {};
  let error: EngineError | undefined;
  if (settings.decisionModel) {
    try {
      answers = await askDecisionModel(parts, settings.decisionModel, input, used);
    } catch (failed) {
      signal.throwIfAborted();
      error = toEngineError(failed);
    }
  }
  const open = Object.fromEntries(
    Object.entries(questions).filter(([name]) => answers[name] === undefined),
  );
  const names = Object.keys(open);
  // A question that the decision model declined stays open. The rule answers it.
  if (names.length === 0 || (settings.decisionModel && !error)) return { answers };
  const ref = settings.helperModel ?? input.fallback;
  if (!ref) {
    return { answers, error: error ?? new EngineError("NO_MODEL", "No model is chosen yet") };
  }
  try {
    const only = names.length === 1 ? names[0] : undefined;
    const said = await parts.turns.ask({
      ...used,
      ref,
      system: input.system ?? SYSTEM,
      text: input.system
        ? input.state
        : `<text>\n${input.state}\n</text>\n\n${writeQuestions(open)}`,
      signal,
    });
    const read =
      only && open[only]
        ? (readLines(said, open)[only]?.choice ?? readChoice(said, Object.keys(open[only].options)))
        : undefined;
    return {
      answers: only
        ? read === undefined
          ? {}
          : { [only]: { choice: read } }
        : readLines(said, open),
    };
  } catch (failed) {
    signal.throwIfAborted();
    return { answers, error: toEngineError(failed) };
  }
}

/** Cuts questions with too many options into several, and says which belong together. */
function inParts(questions: Questions): { asked: Questions; partsOf: Map<string, string[]> } {
  const asked: Record<string, DecisionQuestion> = {};
  const partsOf = new Map<string, string[]>();
  for (const [name, question] of Object.entries(questions)) {
    const { options, none } = question;
    const rest = Object.entries(options).filter(([option]) => option !== none);
    const last = none === undefined ? [] : [[none, options[none] ?? ""]];
    const count = Math.max(1, Math.ceil(rest.length / (MOST_OPTIONS - last.length)));
    const names = Array.from({ length: count }, (_, at) => (at === 0 ? name : `${name}_${at + 1}`));
    partsOf.set(name, names);
    names.forEach((part, at) => {
      const some = rest.filter((_, index) => index % count === at);
      asked[part] =
        count === 1 ? question : { ...question, options: Object.fromEntries([...some, ...last]) };
    });
  }
  return { asked, partsOf };
}

/** The part that is surest wins. "None" wins only when every part says so. */
function joinParts(
  questions: Questions,
  partsOf: ReadonlyMap<string, readonly string[]>,
  found: Readonly<Record<string, DecisionAnswer>>,
): Record<string, DecisionAnswer> {
  return Object.fromEntries(
    Object.entries(questions).flatMap(([name, { options, none }]) => {
      const parts = partsOf.get(name) ?? [];
      const answers = parts.flatMap((part) => {
        const answer = found[part];
        return answer && answer.choice in options ? [answer] : [];
      });
      const [best] = answers
        .filter(({ choice }) => choice !== none)
        .sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0));
      const answer = best ?? (answers.length === parts.length ? answers[0] : undefined);
      return answer ? [[name, answer]] : [];
    }),
  );
}

async function askDecisionModel(
  { ai, turns }: { ai: Ai; turns: Turns },
  ref: ModelRef,
  input: Parameters<typeof decide>[1],
  used: { purpose: Purpose; chatId?: string; addonId?: string },
): Promise<Record<string, DecisionAnswer>> {
  const { connection, adapter, info } = await ai.listed(ref);
  if (!adapter.decisions) {
    throw new EngineError("MODEL_NOT_FOUND", `${connection.name} has no decision models`);
  }
  const { questions, keep } = input;
  let { state } = input;
  if (info.contextWindow) {
    const room = Math.floor(info.contextWindow * 0.9) - estimateTokens(writeQuestions(questions));
    if (room < LEAST_ROOM) {
      throw new EngineError("STORY_TOO_LARGE", "The decision model is too small for this");
    }
    const share = room / Math.max(1, estimateTokens(state));
    if (share < 1) {
      const length = Math.floor(state.length * share);
      state = keep === "start" ? state.slice(0, length) : state.slice(-length);
    }
  }
  const done = { ...used, connectionName: connection.name, modelId: ref.modelId };
  const signal = AbortSignal.any([input.signal, AbortSignal.timeout(FIRST_TRY)]);
  const { asked, partsOf } = inParts(questions);
  try {
    const found = await adapter.decisions.decide(
      { platform: ai.platform, connection, modelId: ref.modelId, info, signal },
      { state: state.trim() || "(nothing yet)", questions: asked },
    );
    await turns.logUsage({
      ...done,
      outcome: "complete",
      inputTokens: found.inputTokens,
      outputTokens: found.outputTokens,
      costUsd: found.costUsd,
    });
    return joinParts(questions, partsOf, found.answers);
  } catch (error) {
    await turns.logUsage({ ...done, outcome: input.signal.aborted ? "stopped" : "failed" });
    throw error;
  }
}
