import {
  type InnSdkErrorCode,
  type JsonValue,
  type PromptInjection,
  SDK_API_VERSION,
  type SettingsField,
  type View,
} from "@thelazyinn/sdk";
import { z } from "zod";
import { type Frame, openFrame } from "./frame.js";
import { addonRuntime } from "./runtime.js";

/** One end of a message channel. Every message is a JSON text. */
export type Port = {
  postMessage(message: string): void;
  onmessage: ((event: { data: unknown }) => void) | null;
};

/** Starts addon code somewhere it can't reach anything but its port. */
export type Sandbox = {
  start(input: {
    addonId: string;
    code: string;
    onFailed: (reason: string) => void;
  }): Promise<{ port: Port; kill(): void }>;
};

const START = `const load=()=>import("__MAIN__");onmessage=(e)=>{onmessage=null;(${addonRuntime.toString()})(e.ports[0],load,e.data)}`;

export const frameSandbox: Sandbox = {
  async start({ addonId, code, onFailed }) {
    const frame: Frame = await openFrame(
      document.body,
      { mode: "worker", code, start: START, init: { addonId, sdkVersion: SDK_API_VERSION } },
      onFailed,
    );
    frame.element.hidden = true;
    return { port: frame.port as unknown as Port, kill: frame.remove };
  },
};

const text = (max: number) => z.string().max(max);
const label = z.string().min(1).max(120);
const id = z.string().regex(/^[\w.:-]{1,64}$/);
const tone = z.enum(["accent", "good", "warning", "danger"]).optional();
const json: z.ZodType<JsonValue> = z.json() as never;
const choices = z.array(z.object({ value: text(200), label })).max(200);

const viewNode: z.ZodType<View> = z.lazy(() =>
  z.discriminatedUnion("type", [
    z.object({
      type: z.literal("text"),
      text: text(20_000),
      style: z.enum(["normal", "muted", "heading"]).optional(),
    }),
    z.object({ type: z.literal("badge"), text: text(200), tone }),
    z.object({ type: z.literal("meter"), label, value: z.number(), max: z.number(), tone }),
    z.object({
      type: z.literal("facts"),
      items: z.array(z.object({ label, value: text(2_000) })).max(200),
    }),
    z.object({ type: z.literal("image"), asset: text(200), alt: text(500) }),
    z.object({
      type: z.literal("button"),
      label,
      action: text(200),
      value: json.optional(),
      tone,
    }),
    z.object({
      type: z.literal("input"),
      name: text(100),
      label,
      kind: z.enum(["text", "longText", "number", "toggle", "choice", "file"]),
      value: json.optional(),
      choices: choices.optional(),
    }),
    z.object({
      type: z.enum(["row", "column", "section"]),
      title: text(200).optional(),
      children: z.array(viewNode).max(500),
    }),
  ]),
) as never;

function fits(view: View, depth: number, count: { parts: number }): boolean {
  count.parts += 1;
  if (depth > 8 || count.parts > 500) return false;
  return "children" in view ? view.children.every((c) => fits(c, depth + 1, count)) : true;
}
/** Deep nesting is refused before it is walked, so a hostile view can't overflow the stack. */
const isShallow = (raw: unknown): boolean => {
  let level: unknown[] = [raw];
  for (let depth = 0; depth < 40; depth += 1) {
    level = level.flatMap((v) => (typeof v === "object" && v !== null ? Object.values(v) : []));
    if (level.length === 0) return true;
  }
  return false;
};
const shallow = <T>(schema: z.ZodType<T>): z.ZodType<T> =>
  z.unknown().refine(isShallow, "nested too deeply").pipe(schema) as never;

export const ViewSchema: z.ZodType<View> = shallow(
  viewNode.refine((view) => fits(view, 1, { parts: 0 }), "a view has at most 500 parts, 8 levels"),
);

const anchor = z.discriminatedUnion("zone", [
  z.object({ zone: z.literal("staticPrefix") }),
  z.object({ zone: z.literal("beforeHistory") }),
  z.object({ zone: z.literal("inHistory"), depth: z.int().min(0).max(10_000) }),
  z.object({ zone: z.literal("postHistory") }),
]);
export const InjectionsSchema: z.ZodType<PromptInjection[]> = z
  .array(
    z.object({
      id: text(200),
      anchor,
      role: z.enum(["system", "user", "assistant"]).optional(),
      content: text(400_000),
      priority: z.number().optional(),
      maxTokens: z.number().optional(),
    }),
  )
  .max(500);

/** Patterns and references could freeze the app, which checks tool arguments in its own page. */
const SLOW = new Set([
  "pattern",
  "patternProperties",
  "$ref",
  "$dynamicRef",
  "$recursiveRef",
  "$defs",
  "definitions",
]);
const isSlow = (value: unknown): boolean =>
  typeof value === "object" &&
  value !== null &&
  Object.entries(value).some(([key, inner]) => SLOW.has(key) || isSlow(inner));
const parameters = shallow(
  z
    .looseObject({ type: z.literal("object"), properties: z.record(z.string(), z.unknown()) })
    .refine((schema) => JSON.stringify(schema).length < 50_000, "the parameters are too large")
    .refine((schema) => !hasSlowKeyword(schema), "`pattern` and `$ref` aren't allowed"),
);
function hasSlowKeyword(schema: { properties: Record<string, unknown> }): boolean {
  const { properties, ...rest } = schema;
  // A parameter may itself be called "pattern".
  return isSlow(rest) || Object.values(properties).some(isSlow);
}

const base = { name: text(60).regex(/^[A-Za-z][\w-]*$/), label, help: text(500).optional() };
const field = z.discriminatedUnion("kind", [
  z.object({ kind: z.enum(["text", "longText"]), ...base, value: text(20_000).optional() }),
  z.object({
    kind: z.literal("number"),
    ...base,
    value: z.number().optional(),
    min: z.number().optional(),
    max: z.number().optional(),
  }),
  z.object({ kind: z.literal("toggle"), ...base, value: z.boolean().optional() }),
  z.object({ kind: z.literal("choice"), ...base, value: text(200).optional(), choices }),
  z.object({ kind: z.literal("secret"), ...base, host: text(253) }),
  z.object({ kind: z.literal("server"), ...base }),
]);

const icon = z
  .string()
  .regex(/^(lucide:[a-z0-9-]{1,40}|emoji:.{1,16})$/u)
  .optional()
  .catch(undefined);
export const RegisteredSchema = z.object({
  tools: z
    .array(z.object({ name: id, parameters, hasCheck: z.boolean() }))
    .max(40)
    .refine((tools) => new Set(tools.map((tool) => tool.name)).size === tools.length, "twice"),
  commands: z
    .array(
      z.object({
        name: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/),
        description: text(200),
        usage: text(200).optional(),
      }),
    )
    .max(40),
  buttons: z
    .array(
      z.object({
        id,
        place: z.enum([
          "message.menu",
          "message.footer",
          "composer.menu",
          "composer.above",
          "story.menu",
        ]),
        label: text(60).min(1),
        icon,
      }),
    )
    .max(20),
  cards: z.array(z.object({ id, place: z.enum(["message.footer", "composer.above"]) })).max(10),
  panels: z.array(z.object({ id, title: text(60).min(1), icon })).max(10),
  hooks: z.object({ preTurn: z.boolean(), postTurn: z.boolean(), inject: z.boolean() }),
  fields: z.array(field).max(60) as unknown as z.ZodType<SettingsField[]>,
  memory: z.object({ learns: z.boolean() }).nullable(),
  catalog: z.object({ name: text(60).min(1) }).nullable(),
});
export type Registered = z.infer<typeof RegisteredSchema>;

export const PreTurnSchema = z.object({
  speakerId: text(100).optional(),
  cancel: text(500).optional(),
});
export const ToolResultSchema = z.object({
  text: text(200_000),
  view: ViewSchema.optional(),
  isError: z.boolean().optional(),
});
export const CommandResultSchema = z
  .object({ text: text(20_000).optional(), view: ViewSchema.optional() })
  .nullish();
export const CatalogPageSchema = z.object({
  items: z
    .array(
      z.object({
        id: text(300),
        kind: z.enum(["character", "preset", "theme", "lorebook"]),
        name: text(120),
        author: text(120).optional(),
        summary: text(1_000).optional(),
        thumbnail: z
          .object({
            mimeType: z.enum(["image/png", "image/jpeg", "image/webp"]),
            data: z.base64().max(280_000),
          })
          .optional(),
      }),
    )
    .max(200),
  hasMore: z.boolean(),
});
export const DownloadSchema = z.object({ name: text(200), data: z.base64() });

const MessageSchema = z.discriminatedUnion("t", [
  z.object({
    t: z.literal("reply"),
    id: z.int(),
    r: z.unknown().optional(),
    s: z.unknown().optional(),
    e: z.object({ code: text(60).optional(), message: text(5_000) }).optional(),
  }),
  z.object({ t: z.literal("call"), id: z.int(), m: text(60), a: z.array(z.unknown()).max(5) }),
  z.object({ t: z.literal("registered"), d: z.unknown() }),
  z.object({ t: z.literal("refresh") }),
  z.object({ t: z.literal("toast"), text: text(300) }),
  z.object({ t: z.literal("openPanel"), id: text(64) }),
  z.object({ t: z.literal("panel"), d: z.unknown() }),
]);

export class AddonError extends Error {
  constructor(
    readonly code: InnSdkErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "AddonError";
  }
}

const MAX_MESSAGE = 25 * 1024 ** 2;
const MAX_PER_SECOND = { messages: 200, size: 50 * 1024 ** 2 };
const TICK = 1_000;

type Waiting = {
  resolve(value: { r: unknown; s?: unknown }): void;
  reject(error: unknown): void;
};

/** A running addon, seen from the app. Everything it says is measured and checked here. */
export class AddonProcess {
  private readonly waiting = new Map<number, Waiting>();
  private count = 0;
  private second = { at: 0, messages: 0, size: 0 };
  /** Above zero while the app waits for the user on the addon's behalf: time limits stand still. */
  paused = 0;
  isDead = false;

  private constructor(
    private readonly port: Port,
    private readonly kill: () => void,
    private readonly on: {
      call(method: string, args: unknown[]): Promise<unknown>;
      message(message: Exclude<z.infer<typeof MessageSchema>, { t: "reply" | "call" }>): void;
      died(error: Error): void;
    },
  ) {
    port.onmessage = (event) => this.receive(event.data);
  }

  static async start(
    sandbox: Sandbox,
    input: { addonId: string; code: string },
    on: AddonProcess["on"],
  ): Promise<AddonProcess> {
    let process: AddonProcess | undefined;
    let early: string | undefined;
    const { port, kill } = await sandbox.start({
      ...input,
      onFailed: (reason) => {
        if (process) process.die(new Error(reason));
        else early = reason;
      },
    });
    process = new AddonProcess(port, kill, on);
    if (early) process.die(new Error(early));
    return process;
  }

  die(error: Error, isWanted = false): void {
    if (this.isDead) return;
    this.isDead = true;
    this.port.onmessage = null;
    this.kill();
    for (const wait of this.waiting.values()) wait.reject(error);
    this.waiting.clear();
    if (!isWanted) this.on.died(error);
  }

  send(message: unknown): void {
    if (!this.isDead) this.port.postMessage(JSON.stringify(message));
  }

  private receive(data: unknown): void {
    if (this.isDead) return;
    const now = Date.now();
    if (now - this.second.at > 1_000) this.second = { at: now, messages: 0, size: 0 };
    const size = typeof data === "string" ? data.length : Number.POSITIVE_INFINITY;
    this.second.messages += 1;
    this.second.size += size;
    if (
      size > MAX_MESSAGE ||
      this.second.messages > MAX_PER_SECOND.messages ||
      this.second.size > MAX_PER_SECOND.size
    ) {
      this.die(new Error("It sent too much at once"));
      return;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(data as string);
    } catch {
      raw = undefined;
    }
    const parsed = MessageSchema.safeParse(raw);
    if (!parsed.success) {
      this.die(new Error("It sent something the app doesn't understand"));
      return;
    }
    const message = parsed.data;
    if (message.t === "reply") {
      const wait = this.waiting.get(message.id);
      this.waiting.delete(message.id);
      if (message.e) wait?.reject(new Error(message.e.message));
      else wait?.resolve({ r: message.r, ...("s" in message && { s: message.s }) });
    } else if (message.t === "call") {
      const { id } = message;
      this.on.call(message.m, message.a).then(
        (r) => this.send({ t: "reply", id, r }),
        (error) =>
          this.send({
            t: "reply",
            id,
            e: {
              code: error instanceof AddonError ? error.code : "INTERNAL_ERROR",
              message: error instanceof Error ? error.message : String(error),
            },
          }),
      );
    } else {
      this.on.message(message);
    }
  }

  /** Runs something in the addon. A missed time limit stops the addon; a stopped reply doesn't. */
  call(
    method: string,
    args: unknown,
    limit: number,
    signal?: AbortSignal,
  ): Promise<{ r: unknown; s?: unknown }> {
    if (this.isDead) return Promise.reject(new Error("The addon isn't running"));
    if (signal?.aborted) return Promise.reject(signal.reason);
    this.count += 1;
    const id = this.count;
    return new Promise<{ r: unknown; s?: unknown }>((resolve, reject) => {
      let left = limit;
      let last = Date.now();
      const stop = () => {
        this.waiting.delete(id);
        this.send({ t: "stop", id });
        finish();
        reject(signal?.reason);
      };
      // Counted in steps, so time the device spent asleep doesn't use up the limit.
      const timer = setInterval(
        () => {
          const now = Date.now();
          if (this.paused === 0) left -= Math.min(now - last, 2 * TICK);
          last = now;
          if (left <= 0) this.die(new AddonError("TIMEOUT", "It took too long to answer"));
        },
        Math.min(TICK, limit),
      );
      const finish = () => {
        clearInterval(timer);
        signal?.removeEventListener("abort", stop);
      };
      signal?.addEventListener("abort", stop);
      this.waiting.set(id, {
        resolve: (value) => {
          finish();
          resolve(value);
        },
        reject: (error) => {
          finish();
          reject(error);
        },
      });
      this.send({ t: "call", id, m: method, a: args });
    });
  }
}
