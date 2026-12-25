import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

type ChatRequest = {
  model: string;
  messages: { role: string; content: unknown; tool_calls?: unknown }[];
  tools?: { function: { name: string } }[];
  max_tokens?: number;
  max_completion_tokens?: number;
  reasoning_effort?: string;
  state?: string;
  questions?: Record<string, { instructions: string; criteria: Record<string, string> }>;
};
export type Turn =
  | string[]
  | { status: number; body: string }
  | { tool: { name: string; args: unknown }; text?: string[] }
  | {
      text: string[];
      thinking?: string[];
      holdAfterThinking?: boolean;
      finish?: string;
      hold?: boolean;
      die?: boolean;
    };

/** A small OpenAI-like service on this machine. Each request takes the next prepared answer. */
export async function fakeAi() {
  const answers: Turn[] = [];
  const requests: { headers: IncomingMessage["headers"]; body: ChatRequest }[] = [];
  const decisions: { status?: number; body: unknown }[] = [];
  const release: (() => void)[] = [];
  let writer: ((request: { body: ChatRequest }) => Turn | string) | undefined;
  let onRequest: (() => void)[] = [];
  let models: unknown = { data: [{ id: "test-model", context_length: 32_000 }] };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-headers", "*, authorization");
    if (req.method === "OPTIONS") {
      res.end();
      return;
    }
    if (req.url?.includes("/models")) {
      if (req.headers.authorization === "Bearer wrong") {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "Bad key sk-wrong12345678" } }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(models));
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString()) as ChatRequest;
    requests.push({ headers: req.headers, body });
    for (const wake of onRequest.splice(0)) wake();
    if (req.url?.endsWith("/decisions")) {
      const { status = 200, body: said } = decisions.shift() ?? { body: { answers: {} } };
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(said));
      return;
    }
    const written = answers.length === 0 ? writer?.({ body }) : undefined;
    const answer =
      typeof written === "string" ? [written] : (written ?? answers.shift() ?? ["Fine."]);
    if ("status" in answer) {
      res.writeHead(answer.status, { "content-type": "application/json" });
      res.end(answer.body);
      return;
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    const chunk = (delta: unknown, finish: string | null = null, more = {}) =>
      res.write(
        `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", model: body.model, choices: [{ index: 0, delta, finish_reason: finish }], ...more })}\n\n`,
      );
    const usage = { prompt_tokens: 400, completion_tokens: 20, total_tokens: 420 };
    if ("tool" in answer) {
      if (answer.text) for (const piece of answer.text) chunk({ content: piece });
      chunk({
        tool_calls: [
          {
            index: 0,
            id: `call_${requests.length}`,
            type: "function",
            function: { name: answer.tool.name, arguments: JSON.stringify(answer.tool.args) },
          },
        ],
      });
      chunk({}, "tool_calls", { usage });
      res.end("data: [DONE]\n\n");
      return;
    }
    const { text, thinking, holdAfterThinking, finish, hold, die } = Array.isArray(answer)
      ? {
          text: answer,
          thinking: undefined,
          holdAfterThinking: false,
          finish: undefined,
          hold: false,
          die: false,
        }
      : answer;
    if (thinking) {
      for (const piece of thinking) chunk({ reasoning_content: piece });
      if (holdAfterThinking) await new Promise<void>((resolve) => release.push(resolve));
    }
    for (const piece of text) chunk({ content: piece });
    if (hold) await new Promise<void>((resolve) => release.push(resolve));
    if (die) {
      res.destroy();
      return;
    }
    chunk({}, finish ?? "stop", { usage });
    res.end("data: [DONE]\n\n");
  };
  const server = createServer((req, res) => void handle(req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/v1`,
    requests,
    decide: (answers: Record<string, unknown>, status?: number) =>
      decisions.push({
        status,
        body: { answers, usage: { input_tokens: 90, output_tokens: 0, cost: 0.00002 } },
      }),
    next: (...turns: Turn[]) => answers.push(...turns),
    /** Answers by what is asked, once no prepared answers are left. */
    answerWith: (given: NonNullable<typeof writer>) => {
      writer = given;
    },
    setModels: (value: unknown) => {
      models = value;
    },
    nextRequest: () => new Promise<void>((resolve) => onRequest.push(resolve)),
    letGo: () => {
      for (const go of release.splice(0)) go();
    },
    close: () => {
      onRequest = [];
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

export type FakeAi = Awaited<ReturnType<typeof fakeAi>>;
