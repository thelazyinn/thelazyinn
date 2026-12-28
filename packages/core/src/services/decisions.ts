import { baseOf, isRecord, num, sendJson } from "./http.js";
import { outputsOf, readModelList, rowsOf } from "./models.js";
import type { DecisionJob, ListedModel } from "./types.js";

/** The same request on OpenRouter and NanoGPT. */
export const decisionsEndpoint: DecisionJob = {
  async decide(ctx, { state, questions }) {
    const body = await sendJson(ctx, `${baseOf(ctx)}/decisions`, {
      model: ctx.modelId,
      state,
      questions: Object.fromEntries(
        Object.entries(questions).map(([name, { question, options }]) => [
          name,
          { type: "choice", instructions: question, criteria: options },
        ]),
      ),
    });
    const said = isRecord(body.answers) ? body.answers : {};
    const usage = isRecord(body.usage) ? body.usage : {};
    return {
      // A model may decline one question and answer the others.
      answers: Object.fromEntries(
        Object.entries(said).flatMap(([name, answer]) =>
          isRecord(answer) && typeof answer.choice === "string"
            ? [[name, { choice: answer.choice, confidence: num(answer.confidence) }]]
            : [],
        ),
      ),
      inputTokens: num(usage.input_tokens),
      outputTokens: num(usage.output_tokens),
      costUsd: num(usage.cost) ?? num(usage.estimated_cost),
    };
  },
};

/** Models that only choose. `info` reads what the service has in a shape of its own. */
export const readDecisions =
  (info: (row: Record<string, unknown>) => Partial<ListedModel["info"]> = () => ({})) =>
  (body: unknown): ListedModel[] =>
    rowsOf(body).flatMap((row) => {
      if (row.available === false || !outputsOf(row).includes("decisions")) return [];
      const [model] = readModelList([row]);
      if (!model) return [];
      const size = model.info.contextWindow || undefined;
      return [
        {
          id: model.id,
          info: { ...model.info, contextWindow: size, ...info(row), can: ["decisions" as const] },
        },
      ];
    });
