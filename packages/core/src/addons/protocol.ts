import {
  type InnSdkErrorCode,
  type JsonValue,
  type Part,
  type PromptInjection,
  SDK_API_VERSION,
  type Setting,
  type View,
} from "@thelazyinn/sdk";
import { z } from "zod";
import {
  PresetConditionSchema,
  PresetControlSchema,
  PresetSectionSchema,
} from "../presets/schema.js";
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

export const PARTS: readonly Part[] = [
  "chat.background",
  "chat.header",
  "chat.belowHeader",
  "chat.aboveBox",
  "chat.box",
  "message",
  "message.name",
  "message.portrait",
  "message.body",
  "message.picture",
  "message.footer",
  "message.actions",
  "message.versions",
  "reply.thinking",
  "reply.waiting",
  "reply.tool",
  "reply.problem",
];

const text = (max: number) => z.string().max(max);
const label = z.string().min(1).max(120);
const id = z.string().regex(/^[\w.:-]{1,64}$/);
const tone = z.enum(["accent", "good", "warning", "danger"]).optional();
const json: z.ZodType<JsonValue> = z.json() as never;
const choices = z.array(z.object({ value: text(200), label })).max(200);
const icon = z
  .string()
  .regex(/^(lucide:[a-z0-9-]{1,40}|emoji:.{1,16})$/u)
  .optional()
  .catch(undefined);
const press = z.object({ action: text(200), value: json.optional() });
const picture = z.object({ hash: z.string().regex(/^[0-9a-f]{64}$/), alt: text(500).optional() });
const partEnum = z.enum(PARTS as [Part, ...Part[]]);

const viewNode: z.ZodType<View> = z.lazy(() =>
  z.discriminatedUnion("type", [
    z.object({
      type: z.literal("text"),
      text: text(20_000),
      style: z.enum(["normal", "muted", "heading", "small"]).optional(),
      onPress: press.optional(),
    }),
    z.object({ type: z.literal("markdown"), text: text(40_000) }),
    z.object({ type: z.literal("icon"), icon: text(60), tone, onPress: press.optional() }),
    z.object({
      type: z.literal("badge"),
      text: text(200),
      icon,
      tone,
      onPress: press.optional(),
    }),
    z.object({ type: z.literal("meter"), label, value: z.number(), max: z.number(), tone }),
    z.object({
      type: z.literal("progress"),
      text: text(200).optional(),
      fraction: z.number().min(0).max(1).optional(),
    }),
    z.object({
      type: z.literal("facts"),
      items: z.array(z.object({ label, value: text(2_000) })).max(200),
    }),
    z.object({
      type: z.literal("picture"),
      picture: z.union([picture, z.object({ asset: text(200), alt: text(500) })]),
      shape: z.enum(["natural", "square", "portrait", "wide"]).optional(),
      onPress: press.optional(),
    }),
    z.object({
      type: z.literal("gallery"),
      pictures: z.array(picture).max(50),
      onPress: press.optional(),
    }),
    z.object({
      type: z.literal("button"),
      label,
      icon,
      look: z.enum(["normal", "primary", "quiet"]).optional(),
      tone,
      onPress: press,
    }),
    z.object({
      type: z.literal("input"),
      name: text(100),
      label,
      kind: z.enum(["text", "longText", "number", "slider", "toggle", "choice", "file"]),
      value: json.optional(),
      min: z.number().optional(),
      max: z.number().optional(),
      step: z.number().optional(),
      choices: choices.optional(),
    }),
    z.object({
      type: z.enum(["row", "column", "grid"]),
      gap: z.enum(["none", "small", "normal"]).optional(),
      children: z.array(viewNode).max(500),
      onPress: press.optional(),
    }),
    z.object({
      type: z.literal("card"),
      title: text(200).optional(),
      icon,
      children: z.array(viewNode).max(500),
      onPress: press.optional(),
    }),
    z.object({
      type: z.literal("fold"),
      title: text(200),
      summary: text(300).optional(),
      isOpen: z.boolean().optional(),
      children: z.array(viewNode).max(500),
    }),
    z.object({
      type: z.literal("tabs"),
      tabs: z.array(z.object({ label, children: z.array(viewNode).max(500) })).max(20),
    }),
    z.object({ type: z.literal("divider") }),
    z.object({ type: z.literal("original") }),
    z.object({
      type: z.literal("frame"),
      frame: id,
      data: json.optional(),
      height: z.number().min(20).max(2_000).optional(),
    }),
  ]),
) as never;

function fits(view: View, depth: number, count: { parts: number }): boolean {
  count.parts += 1;
  if (depth > 8 || count.parts > 500) return false;
  if ("children" in view) return view.children.every((c) => fits(c, depth + 1, count));
  if (view.type === "tabs") {
    return view.tabs.every((tab) => tab.children.every((c) => fits(c, depth + 1, count)));
  }
  return true;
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
  z.object({
    kind: z.enum(["text", "longText"]),
    ...base,
    value: text(20_000).optional(),
    perStory: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("number"),
    ...base,
    value: z.number().optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    perStory: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("toggle"),
    ...base,
    value: z.boolean().optional(),
    perStory: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("choice"),
    ...base,
    value: text(200).optional(),
    choices,
    perStory: z.boolean().optional(),
  }),
  z.object({ kind: z.literal("secret"), ...base, host: text(253) }),
  z.object({ kind: z.literal("server"), ...base }),
]);

const whenSchema = z.object({
  role: z.enum(["user", "assistant", "system"]).optional(),
  participantId: text(100).optional(),
  characterId: text(100).optional(),
  isLatest: z.boolean().optional(),
  tool: text(100).optional(),
  addonId: text(100).optional(),
});

const lookSchema = z.object({
  background: text(60).optional(),
  text: text(60).optional(),
  border: text(60).optional(),
  corners: z.number().min(0).max(100).optional(),
  padding: z.number().min(0).max(100).optional(),
  font: text(80).optional(),
  textSize: z.number().min(8).max(48).optional(),
  align: z.enum(["left", "right", "center"]).optional(),
  width: z.enum(["narrow", "normal", "full"]).optional(),
  showPortrait: z.boolean().optional(),
  showName: z.boolean().optional(),
  frame: z.object({ asset: text(200), slice: z.number().min(0).max(500) }).optional(),
});

const presetPlaceSchema = z.union([
  z.strictObject({ before: text(200) }),
  z.strictObject({ after: text(200) }),
  z.strictObject({ at: z.enum(["start", "beforeStory", "afterStory"]) }),
  z.strictObject({ depth: z.int().min(0).max(10_000) }),
]);
const addonBlockSchema = z.strictObject({
  id,
  name: z.string().trim().min(1).max(120),
  description: text(500).optional(),
  enabled: z.boolean().optional(),
  role: z.enum(["system", "user", "assistant"]).optional(),
  depth: z.int().min(0).max(10_000).optional(),
  showWhen: PresetConditionSchema.optional(),
  prompt: text(400_000),
  skipIfEmpty: z.boolean().optional(),
});
const presetLineSchema = z.strictObject({
  target: z.string().min(1).max(200),
  how: z.enum(["append", "prepend", "replace", "hide"]),
  text: text(400_000).optional(),
});
const presetAdditionSchema = shallow(
  z.object({
    id,
    presets: z.array(text(100)).max(100).optional(),
    sections: z.array(PresetSectionSchema).max(40).optional(),
    controls: z
      .array(
        z.object({
          section: text(100),
          controls: z.array(PresetControlSchema).max(60),
        }),
      )
      .max(40)
      .optional(),
    blocks: z.array(addonBlockSchema).max(60).optional(),
    places: z.record(text(100), presetPlaceSchema).optional(),
    lines: z.array(presetLineSchema).max(200).optional(),
    hasFill: z.boolean().default(false),
  }),
);

export const RegisteredSchema = z.object({
  tools: z
    .array(
      z.object({
        name: id,
        parameters,
        hasCheck: z.boolean(),
        othersMayChange: z.boolean().default(false),
        display: z.enum(["default", "hidden", "custom"]).default("default"),
      }),
    )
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
        place: z.enum(["tray", "message.menu"]),
        label: text(60).min(1),
        icon,
        badge: text(20).optional(),
      }),
    )
    .max(20),
  parts: z
    .array(
      z.object({
        id,
        part: partEnum,
        how: z.enum(["before", "after", "wrap", "replace", "hide"]),
        when: whenSchema.optional(),
      }),
    )
    .max(40),
  looks: z.array(z.object({ when: whenSchema.optional(), look: lookSchema })).max(40),
  marks: z.array(z.object({ id, when: whenSchema.optional() })).max(20),
  takeover: z.object({ frame: id, title: text(60).min(1), keepBox: z.boolean() }).nullable(),
  glances: z
    .array(z.object({ id, title: text(60).min(1), icon }))
    .max(5)
    .default([]),
  panels: z.array(z.object({ id, title: text(60).min(1), icon })).max(20),
  pages: z
    .array(
      z.object({
        id,
        title: text(60).min(1),
        icon,
        frame: id.optional(),
        hasRender: z.boolean(),
      }),
    )
    .max(10),
  change: z.object({
    message: z.boolean(),
    speaker: z.boolean(),
    prompt: z.boolean(),
    tools: z.boolean(),
    toolCall: z.boolean(),
    toolResult: z.boolean(),
    liveText: z.boolean(),
    reply: z.boolean(),
    afterReply: z.boolean(),
  }),
  presetAdditions: z.array(presetAdditionSchema).max(20),
  inject: z.boolean(),
  fields: z.array(field).max(60) as unknown as z.ZodType<Setting[]>,
  memory: z.object({ learns: z.boolean() }).nullable(),
  catalog: z.object({ name: text(60).min(1) }).nullable(),
  pictureWriters: z.array(z.object({ id, name: text(60).min(1) })).max(10),
  painters: z
    .array(z.object({ id, name: text(60).min(1), maxReferences: z.number().int().min(0).max(4) }))
    .max(10),
  syncStorages: z
    .array(
      z.object({
        id,
        name: text(60).min(1),
        description: text(200).optional(),
        sharedLimit: z.boolean().optional(),
      }),
    )
    .max(10)
    .default([]),
  sharedAllow: z.array(text(200)).max(60),
  sharedOffers: z.array(text(200)).max(60),
});
export type Registered = z.infer<typeof RegisteredSchema>;

export const SyncListSchema = z.array(
  z.object({
    path: text(1024),
    size: z.number().int().min(0),
    tag: text(512).optional(),
  }),
);

export const SyncReadSchema = z.union([
  z.null(),
  z.literal("same"),
  z.object({ bytes: z.string(), tag: text(512).optional() }),
]);

export const SyncWriteSchema = z.object({ tag: text(512).optional() });

export const ToolResultSchema = z.object({
  text: text(200_000),
  data: json.optional(),
  pictures: z.array(picture).max(20).optional(),
  isError: z.boolean().optional(),
  laterId: text(100).optional(),
});
/** What a tool's `later` work ends with. */
export const LateResultSchema = z.object({
  text: text(200_000).optional(),
  data: json.optional(),
  pictures: z.array(picture).max(20).optional(),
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
export const PictureResultSchema = picture;
export const PictureRequestSchema = z.object({
  prompt: text(8_000).min(1),
  leaveOut: text(2_000).default(""),
  size: z.enum(["square", "portrait", "landscape"]),
  references: z.array(picture).max(4).default([]),
});
export const DownloadSchema = z.object({ name: text(200), data: z.base64() });

const progressSchema = z.object({
  text: text(500).optional(),
  fraction: z.number().min(0).max(1).optional(),
  data: json.optional(),
});

const MessageSchema = z.discriminatedUnion("t", [
  z.object({
    t: z.literal("reply"),
    id: z.int(),
    r: z.unknown().optional(),
    s: z.unknown().optional(),
    sh: z.record(z.string(), z.unknown()).optional(),
    e: z.object({ code: text(60).optional(), message: text(5_000) }).optional(),
  }),
  z.object({
    t: z.literal("call"),
    id: z.int(),
    job: text(100).optional(),
    /** Work under `later` or an event listener is running and may have made this call. */
    outside: z.literal(true).optional(),
    m: text(60),
    a: z.array(z.unknown()).max(6),
  }),
  z.object({ t: z.literal("registered"), d: z.unknown() }),
  z.object({ t: z.literal("refresh"), part: partEnum.optional() }),
  z.object({ t: z.literal("toast"), text: text(300) }),
  z.object({ t: z.literal("frame"), frame: id, copy: text(100).optional(), d: z.unknown() }),
  z.object({ t: z.literal("closeWindow"), id: text(100), answer: z.unknown().optional() }),
  z.object({
    t: z.literal("sharedSet"),
    job: text(100).optional(),
    name: text(200),
    value: z.unknown(),
    hasStory: z.boolean(),
  }),
  z.object({
    t: z.literal("toolProgress"),
    job: text(100).optional(),
    laterId: text(100).optional(),
    callId: text(200),
    progress: progressSchema,
  }),
  z.object({
    t: z.literal("toolLater"),
    laterId: text(100),
    ok: z.boolean(),
    r: z.unknown().optional(),
    e: text(5_000).optional(),
  }),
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

export const MAX_MESSAGE = 25 * 1024 ** 2;
export const MAX_PER_SECOND = { messages: 200, size: 50 * 1024 ** 2 };
const TICK = 1_000;
/** Drawings wait once an addon used this much of its second, so a long chat can't stop it. */
const DRAWINGS = { messages: 100, atOnce: 20 };

type Waiting = {
  jobId?: string;
  reset(): void;
  resolve(value: { r: unknown; s?: unknown; sh?: Record<string, unknown> }): void;
  reject(error: unknown): void;
};

/** A running addon, seen from the app. Everything it says is measured and checked here. */
export class AddonProcess {
  private readonly waiting = new Map<number, Waiting>();
  private count = 0;
  private second = { at: 0, messages: 0, size: 0 };
  /** Jobs that wait for the user, and for how many answers. Their time limits stand still. */
  private readonly paused = new Map<string, number>();
  private drawing = 0;
  private drawingDone: (() => void) | undefined;
  private nextDrawing: Promise<void> = Promise.resolve();
  isDead = false;

  private constructor(
    private readonly port: Port,
    private readonly kill: () => void,
    private readonly on: {
      call(
        method: string,
        args: unknown[],
        jobId: string | undefined,
        isOutside: boolean,
      ): Promise<unknown>;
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
      else {
        wait?.resolve({
          r: message.r,
          ...("s" in message && { s: message.s }),
          ...("sh" in message && { sh: message.sh }),
        });
      }
    } else if (message.t === "call") {
      const { id, job } = message;
      this.on.call(message.m, message.a, job, message.outside === true).then(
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

  pause(jobId: string): void {
    this.paused.set(jobId, (this.paused.get(jobId) ?? 0) + 1);
  }

  resume(jobId: string): void {
    const left = (this.paused.get(jobId) ?? 0) - 1;
    if (left > 0) this.paused.set(jobId, left);
    else this.paused.delete(jobId);
  }

  /** Runs a drawing when there is room for it, in the order they came. */
  async draw<T>(work: () => Promise<T>): Promise<T> {
    const before = this.nextDrawing;
    const turn = before.then(() => this.roomToDraw());
    this.nextDrawing = turn;
    await turn;
    this.drawing += 1;
    try {
      return await work();
    } finally {
      this.drawing -= 1;
      this.drawingDone?.();
    }
  }

  private async roomToDraw(): Promise<void> {
    while (!this.isDead) {
      const left = this.second.at + 1_000 - Date.now();
      if (this.drawing >= DRAWINGS.atOnce) {
        await new Promise<void>((resolve) => {
          this.drawingDone = resolve;
        });
      } else if (left >= 0 && this.second.messages >= DRAWINGS.messages) {
        await new Promise<void>((resolve) => setTimeout(resolve, left + 1));
      } else return;
    }
  }

  /** Resets the inactivity limit for an active job (e.g. on tool `report`), keeping total cap. */
  resetLimit(jobId: string): void {
    for (const wait of this.waiting.values()) {
      if (wait.jobId === jobId) wait.reset();
    }
  }

  /** Runs something in the addon. A missed time limit stops the addon; a stopped reply doesn't. */
  call(
    method: string,
    args: unknown,
    limit: number,
    signal?: AbortSignal,
    jobId?: string,
    maxTotal?: number,
  ): Promise<{ r: unknown; s?: unknown; sh?: Record<string, unknown> }> {
    if (this.isDead) return Promise.reject(new Error("The addon isn't running"));
    if (signal?.aborted) return Promise.reject(signal.reason);
    this.count += 1;
    const id = this.count;
    return new Promise<{ r: unknown; s?: unknown; sh?: Record<string, unknown> }>(
      (resolve, reject) => {
        let left = limit;
        let totalLeft = maxTotal ?? limit;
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
            if (!jobId || !this.paused.has(jobId)) {
              const step = Math.min(now - last, 2 * TICK);
              left -= step;
              totalLeft -= step;
            }
            last = now;
            if (left <= 0 || totalLeft <= 0) {
              this.die(new AddonError("TIMEOUT", "It took too long to answer"));
            }
          },
          Math.min(TICK, limit),
        );
        const finish = () => {
          clearInterval(timer);
          signal?.removeEventListener("abort", stop);
        };
        signal?.addEventListener("abort", stop);
        this.waiting.set(id, {
          jobId,
          reset: () => {
            left = limit;
          },
          resolve: (value) => {
            finish();
            resolve(value);
          },
          reject: (error) => {
            finish();
            reject(error);
          },
        });
        this.send({ t: "call", id, ...(jobId && { job: jobId }), m: method, a: args });
      },
    );
  }
}
