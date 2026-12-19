import { fromBase64, type PlatformBridge, type SqlStatement, toBase64 } from "@thelazyinn/platform";
import type {
  Action,
  By,
  CatalogItem,
  ChatMessage,
  Events as FeedEvents,
  JsonObject,
  JsonValue,
  Mark,
  Message,
  PartInfo,
  PresetControlValues,
  PresetV1,
  Progress,
  PromptEdits,
  Screen,
  PromptPart as SdkPromptPart,
  Setting,
  ToolCall,
  View,
  WindowOptions,
} from "@thelazyinn/sdk";
import { StorageError, type StorageErrorCode, type SyncStorage } from "knapsync";
import { z } from "zod";
import { type MessagePart, type Store, searchTextOf } from "../db/store.js";
import type { Chats } from "../engine/chats.js";
import { EngineError } from "../engine/errors.js";
import type { Events } from "../engine/events.js";
import type { Library } from "../engine/library.js";
import {
  estimateTokens,
  type Injection,
  loadStory,
  type PromptPart,
  presetFor,
  type RemovedPromptPart,
  readChat,
  type Story,
  sdkMessages,
  sdkParticipants,
} from "../engine/prompt.js";
import { readSettings } from "../engine/settings.js";
import type { AddonPort, AddonTurn, OpenReply, Turns, TurnTool } from "../engine/turns.js";
import { sha256Hex, storeFile } from "../library/characters.js";
import { LIMIT as PICTURE_LIMIT, type PictureStudio } from "../pictures/studio.js";
import type { Painter, PictureRequest, Scene, SceneWriter } from "../pictures/types.js";
import { resolvePresetControlValues } from "../presets/assembler.js";
import { HEARTHSIDE_DEFAULT_PRESET } from "../presets/defaults.js";
import {
  applyPresetLayers,
  type LayeredPresetResult,
  type PresetAdditionEntry,
} from "../presets/layer.js";
import {
  addMessage,
  nodeStateStatement,
  readBranch,
  readNodeState,
  type StoredMessage,
  StoryTree,
  setContextStart,
} from "../stories/tree.js";
import { ERASED } from "../sync/kinds.js";
import { type CallContext, handleCall } from "./calls.js";
import {
  type AddonLimits,
  type Approval,
  approvalFor,
  canLeak,
  isCovered,
  isLegacyManifest,
  type Manifest,
  matchesVersion,
  readManifest,
} from "./manifest.js";
import { type AddonPackage, assetBlob, type FrameBundle, readPackage } from "./package.js";
import {
  AddonError,
  AddonProcess,
  CatalogPageSchema,
  CommandResultSchema,
  DownloadSchema,
  InjectionsSchema,
  LateResultSchema,
  PictureRequestSchema,
  PictureResultSchema,
  type Registered,
  RegisteredSchema,
  type Sandbox,
  SyncListSchema,
  SyncReadSchema,
  SyncWriteSchema,
  ToolResultSchema,
  ViewSchema,
} from "./protocol.js";

export type BundledAddon = {
  manifest: unknown;
  main: string;
  chatCss?: string;
  frames?: Record<string, FrameBundle>;
  assets?: ReadonlyMap<string, Uint8Array>;
};

export type AddonOrigin = {
  /** `backup`: it came with a restored backup, so nobody here knows where it was from. */
  kind: "file" | "link" | "registry" | "backup";
  address?: string;
};

export type DependencySource = {
  file: Blob;
  origin?: AddonOrigin;
  sha256?: string;
  listed?: { id: string; version: string };
};

export type DependencyResolver = (
  id: string,
  versionRange: string,
) => Promise<DependencySource | null>;

const LIMIT = {
  start: 10_000,
  changeMessage: 10_000,
  changeSpeaker: 10_000,
  inject: 2_000,
  changeTools: 2_000,
  changePrompt: 5_000,
  changeLiveText: 50,
  changeToolCall: 10_000,
  changeToolResult: 10_000,
  changeReply: 30_000,
  tool: 60_000,
  toolTotal: 10 * 60_000,
  toolLater: 15 * 60_000,
  afterReply: 120_000,
  screen: 10_000,
  press: 120_000,
  catalog: 30_000,
  sync: 60_000,
  ...PICTURE_LIMIT,
};

/** Kept for the app itself. Addons can't use keys that start with `$`. */
const FROM = "$from";
const SPENT = "$spent";
const isSameSource = (old: AddonOrigin | null, now: AddonOrigin): boolean =>
  (now.kind === "link" || now.kind === "registry") &&
  old?.kind === now.kind &&
  old.address === now.address;
const ALL_PROMPT_TOKENS = 8_000;
const MAX_STATE = 256 * 1024;
const FAILURES = { count: 3, within: 10 * 60_000 };

const ChangeMessageSchema = z.object({
  text: z.string().max(200_000).optional(),
  cancel: z.string().max(1_000).optional(),
});
const ChangeToolsSchema = z.array(
  z.object({
    remove: z.array(z.string().max(100)).max(200).optional(),
    describe: z.record(z.string().max(100), z.string().min(1).max(1_000)).optional(),
  }),
);
const ChangePromptSchema = z.array(
  z.object({
    replace: z.record(z.string().max(200), z.string().max(400_000)).optional(),
    remove: z.array(z.string().max(200)).max(500).optional(),
    add: z
      .array(
        z.object({
          before: z.string().max(200).optional(),
          after: z.string().max(200).optional(),
          role: z.enum(["system", "user", "assistant"]).optional(),
          text: z.string().max(400_000),
        }),
      )
      .max(100)
      .optional(),
  }),
);
const ChangeToolCallSchema = z.object({
  args: z.record(z.string(), z.json()).optional(),
  cancel: z.string().max(1_000).optional(),
});
const ChangeToolResultSchema = z.object({
  text: z.string().max(200_000).optional(),
  data: z.json().optional(),
});
const MarkSchema = z.object({
  start: z.int(),
  end: z.int(),
  style: z
    .object({
      tone: z.enum(["accent", "good", "warning", "danger"]).optional(),
      bold: z.boolean().optional(),
      italic: z.boolean().optional(),
      blur: z.boolean().optional(),
    })
    .optional(),
  tip: z.string().max(200).optional(),
  onPress: z
    .object({ action: z.string().regex(/^[a-z0-9][a-z0-9_.-]{0,47}$/), value: z.json().optional() })
    .optional(),
});

type Row = {
  id: string;
  name: string;
  version: string;
  manifestJson: string;
  approvedJson: string;
  packageHash: string | null;
  isBundled: number;
  isEnabled: number;
  allowAutoOpen: number;
  originJson: string | null;
  lastErrorJson: string | null;
};

type RequireRow = {
  addonId: string;
  requiredId: string;
  versionRange: string;
  isOptional: number;
};

type State = {
  value?: JsonValue;
  shared?: Record<string, JsonValue>;
  isTooOld?: boolean;
  isChanged?: boolean;
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unpackNodeState(raw: JsonValue | undefined): {
  value?: JsonValue;
  shared?: Record<string, JsonValue>;
} {
  if (
    isPlainRecord(raw) &&
    "$state" in raw &&
    "$shared" in raw &&
    Object.keys(raw).length === 2 &&
    isPlainRecord(raw.$shared)
  ) {
    return {
      value: raw.$state === undefined ? undefined : (raw.$state as JsonValue),
      shared: { ...(raw.$shared as Record<string, JsonValue>) },
    };
  }
  return raw === undefined ? {} : { value: raw };
}

function packNodeState(state: State): JsonValue {
  if (state.shared && Object.keys(state.shared).length > 0) {
    return { $state: state.value ?? null, $shared: state.shared };
  }
  return state.value ?? null;
}

function viewHasFrame(view: View): boolean {
  if (view.type === "frame") return true;
  if ("children" in view) return view.children.some(viewHasFrame);
  if (view.type === "tabs") return view.tabs.some((tab) => tab.children.some(viewHasFrame));
  return false;
}

/** One job inside an addon. Calls carry its id so concurrent jobs never cross-contaminate. */
export type Work = {
  id: string;
  kind:
    | "change"
    | "inject"
    | "tool"
    | "afterReply"
    | "press"
    | "storyRun"
    | "page"
    | "screen"
    | "other";
  chatId: string | null;
  turnId?: string;
  signal?: AbortSignal;
  state?: State;
  /** The job that waits for this one to finish. */
  parent?: Work;
  /** Lets the addon's next job start before this one has ended. */
  release?: () => void;
  wasReleased?: boolean;
  /** The story this job asked for a reply in. That reply's own work mustn't wait for the job. */
  startedTurnIn?: string;
};

export type OpenWindowInfo = {
  key: string;
  addonId: string;
  addonName: string;
  id: string;
  kind: "panel" | "frame";
  as: "floating" | "popup" | "side" | "full";
  title: string;
  data: JsonValue;
  width?: number;
  height?: number;
  remember: boolean;
  chatId: string | null;
  pendingNotice: boolean;
  isAutoOpened: boolean;
  rect?: { x: number; y: number; width: number; height: number };
};

type RememberedWindow = WindowOptions & { data: JsonValue };

type OpenWindow = OpenWindowInfo & {
  ownerJobId?: string;
  resolve: (value: JsonValue | undefined) => void;
  cleanup: () => void;
};

type ToolPart = Extract<MessagePart, { type: "tool_call" }>;

type LaterJob = Parameters<Addons["attachLater"]>[0] & { timer: ReturnType<typeof setTimeout> };
type LaterMessage = { laterId: string; ok: boolean; r?: unknown; e?: string };
/** Each addon counts its own. */
const laterKey = (addonId: string, laterId: string) => `${addonId}:${laterId}`;
const MAX_EARLY = 50;

type NewestState = { leafId: string | null; state: string };
const packedText = (state: State) => JSON.stringify(packNodeState(state));

export type Spending = {
  at: number;
  tokens: number;
  /** The turn or press job it belongs to. */
  during?: string;
};

export class RunningAddon {
  process: AddonProcess | undefined;
  registered: Registered | undefined;
  /** Live jobs by jobId. Unknown or finished ids map to undefined. */
  readonly jobs = new Map<string, Work>();
  /** The addon's one live state-changing job, used when a call arrives without a jobId. */
  stateJob: Work | undefined;
  /** Results of `later` work that came before the reply knew about it. */
  readonly earlyLater = new Map<string, LaterMessage>();
  /** Global (non-story) shared values owned by this addon. */
  readonly sharedGlobal = new Map<string, JsonValue>();
  queue: Promise<void> = Promise.resolve();
  starting: Promise<void> | undefined;

  constructor(
    readonly id: string,
    readonly manifest: Manifest,
    readonly approval: Approval,
    readonly pkg: AddonPackage,
    /** AI requests of the last hour. Kept when the addon or the app restarts. */
    readonly spending: Spending[],
  ) {}
}

type PreviousAddon = {
  version: string;
  origin: AddonOrigin | null;
  approval: Approval | undefined;
  isRemoved: boolean;
  isLegacy: boolean;
};

type PlannedPackage = {
  bytes: Uint8Array;
  pkg: AddonPackage;
  sha256: string;
  origin: AddonOrigin;
  installed: {
    version: string;
    origin: AddonOrigin | null;
    isSameSource: boolean;
    isRemoved: boolean;
    asksForMore: boolean;
  } | null;
  old: PreviousAddon | undefined;
  isPrimary: boolean;
};

type InstallPlan = {
  packages: PlannedPackage[];
  primary: PlannedPackage;
};

const nameOfTool = (addonId: string, tool: string, isTaken: (name: string) => boolean): string => {
  if (!isTaken(tool)) return tool;
  const short = addonId.replace(/[^a-z0-9]+/g, "_").slice(-15);
  const longer = `${short}_${tool}`.slice(0, 60);
  let name = longer;
  for (let n = 2; isTaken(name); n += 1) name = `${longer}_${n}`;
  return name;
};

function displayManifest(row: Row, raw: unknown, isLegacy: boolean): Manifest {
  if (!isLegacy) return raw as Manifest;
  const obj = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  return {
    id: row.id,
    name: row.name,
    version: row.version,
    sdkVersion: typeof obj.sdkVersion === "string" ? obj.sdkVersion : "0.2.0",
    stateVersion: typeof obj.stateVersion === "number" ? obj.stateVersion : 1,
    ...(typeof obj.description === "string" && { description: obj.description }),
    ...(typeof obj.author === "string" && { author: obj.author }),
    ...(typeof obj.homepage === "string" && { homepage: obj.homepage }),
    ...(typeof obj.license === "string" && { license: obj.license }),
    worksIn: ["story"],
    permissions: [],
    hosts: [],
    tools: [],
    fonts: [],
    frames: [],
    slots: [],
    requires: [],
  };
}

export function toSdkToolCall(part: Extract<MessagePart, { type: "tool_call" }>): ToolCall {
  const status = part.status === "pending" ? "running" : part.status;
  return {
    id: part.id,
    addonId: part.addonId ?? "",
    tool: part.tool,
    args: (part.arguments ?? {}) as JsonObject,
    status,
    ...(part.progress && {
      progress: {
        ...(part.progress.text !== undefined && { text: part.progress.text }),
        ...(part.progress.fraction !== undefined && { fraction: part.progress.fraction }),
        ...(part.progress.data !== undefined && { data: part.progress.data as JsonValue }),
      },
    }),
    ...(part.result && {
      result: {
        text: part.result.text,
        ...(part.result.data !== undefined && { data: part.result.data as JsonValue }),
        ...(part.result.pictures && { pictures: part.result.pictures }),
      },
    }),
    isHidden: Boolean(part.isHidden),
  };
}

export function toSdkMessage(msg: StoredMessage, chatId: string, hasOriginal = false): Message {
  const addon = msg.parts.find((part) => part.type === "addon");
  const text = `${addon ? `[${addon.name}] ` : ""}${searchTextOf(msg.parts)}`;
  const parts: Message["parts"] = msg.parts.map((part) => {
    if (part.type === "text") return { type: "text", text: part.text };
    if (part.type === "thinking") return { type: "thinking", text: part.text };
    if (part.type === "image") return { type: "picture", picture: { hash: part.hash } };
    if (part.type === "tool_call") return { type: "tool", call: toSdkToolCall(part) };
    return { type: "addon", addonId: part.addonId, view: (part.view as View) ?? null };
  });
  return {
    id: msg.id,
    chatId,
    parentMessageId: msg.parentMessageId,
    senderParticipantId: msg.participantId,
    role: msg.role,
    text,
    createdAt: msg.createdAt,
    status: msg.status,
    versionIndex: msg.versionIndex,
    versionCount: msg.versionCount,
    hasOriginal,
    parts,
  };
}

/** Finds a cycle in a directed dependency graph, returning the loop of addon ids if any. */
function findCycle(edges: ReadonlyMap<string, readonly string[]>): string[] | null {
  const state = new Map<string, 1 | 2>();
  const stack: string[] = [];
  const visit = (node: string): string[] | null => {
    state.set(node, 1);
    stack.push(node);
    for (const next of edges.get(node) ?? []) {
      const s = state.get(next);
      if (s === 1) return [...stack.slice(stack.indexOf(next)), next];
      if (!s) {
        const found = visit(next);
        if (found) return found;
      }
    }
    stack.pop();
    state.set(node, 2);
    return null;
  };
  for (const node of edges.keys()) {
    if (!state.has(node)) {
      const found = visit(node);
      if (found) return found;
    }
  }
  return null;
}

const NO_PERM_EVENTS = new Set<keyof FeedEvents>([
  "window.opened",
  "window.closed",
  "screen.changed",
  "theme.changed",
  "shared.changed",
  "settings.changed",
]);

/** Installs addons, runs each in its own sandbox, and lets them take part in stories. */
export class Addons implements AddonPort {
  private readonly running = new Map<string, RunningAddon>();
  private readonly failures = new Map<string, number[]>();
  private readonly waitingInstalls = new Map<string, InstallPlan>();
  private readonly questions = new Map<
    string,
    { run: RunningAddon; answer: (yes: boolean) => void }
  >();
  private readonly spent = new Map<string, Spending[]>();
  /** Goes up whenever an addon is shut, so a start that was under way notices. */
  private readonly shuts = new Map<string, number>();
  /** `${addonId}:${chatId}` entries where the user disabled the addon in a specific story. */
  private readonly storyDisabled = new Set<string>();
  private readonly windows = new Map<string, OpenWindow>();
  private readonly laterJobs = new Map<string, LaterJob>();
  private laterWrites: Promise<unknown> = Promise.resolve();
  private readonly activeToolProgress = new Map<
    string,
    (callId: string, progress: Progress) => void
  >();
  private readonly activeTurnStates = new Map<string, Map<string, State>>();
  private openChatId: string | null = null;
  chats: Chats | undefined;
  studio: PictureStudio | undefined;
  /** Hears of an addon secret saved (`name`) or removed (`null` for all) here, to sync it. */
  syncSecret: ((addonId: string, name: string | null) => Promise<void>) | undefined;

  constructor(
    readonly store: Store,
    readonly platform: PlatformBridge,
    readonly events: Events,
    readonly library: Library,
    readonly turns: Turns,
    private readonly bundled: readonly BundledAddon[],
    /** Missing where the attack tests haven't passed yet. Addons stay off there. */
    private readonly sandbox: Sandbox | undefined,
  ) {}

  get isSupported(): boolean {
    return this.sandbox !== undefined;
  }

  // Installing

  /** Adds or updates the addons that come with the app. They are approved in advance. */
  async seed(): Promise<void> {
    const statements: SqlStatement[] = [];
    for (const { manifest: raw } of this.bundled) {
      const manifest = readManifest(raw, true);
      const now = this.store.now();
      statements.push({
        sql: `INSERT INTO addons (id, name, version, manifestJson, approvedJson, isBundled, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, 1, ?, ?)
              ON CONFLICT (id) DO UPDATE SET name = excluded.name, version = excluded.version, manifestJson = excluded.manifestJson,
                approvedJson = CASE WHEN json_extract(addons.approvedJson, '$.limits') IS NULL THEN excluded.approvedJson
                  ELSE json_set(excluded.approvedJson, '$.limits', json_extract(addons.approvedJson, '$.limits')) END`,
        params: [
          manifest.id,
          manifest.name,
          manifest.version,
          JSON.stringify(manifest),
          JSON.stringify(approvalFor(manifest, { promptTokens: 6_000 })),
          now,
          now,
        ],
      });
      statements.push(...this.requireStatements(manifest));
    }
    if (statements.length > 0) await this.store.batch(this.store.unrecorded(statements));
  }

  private requireStatements(manifest: Manifest): SqlStatement[] {
    return [
      { sql: "DELETE FROM addon_requires WHERE addonId = ?", params: [manifest.id] },
      ...manifest.requires.map((req) => ({
        sql: "INSERT INTO addon_requires (addonId, requiredId, versionRange, isOptional) VALUES (?, ?, ?, ?)",
        params: [manifest.id, req.id, req.version, req.optional ? 1 : 0],
      })),
    ];
  }

  async startAll(): Promise<void> {
    await this.failStaleRunningTools();
    this.storyDisabled.clear();
    const disabledRows = await this.store.all<{ addonId: string; chatId: string }>(
      "SELECT addonId, chatId FROM chat_addons WHERE isEnabled = 0",
    );
    for (const row of disabledRows) this.storyDisabled.add(`${row.addonId}:${row.chatId}`);
    if (!this.sandbox) return;
    const rows = await this.rows("isEnabled = 1");
    const paused = await this.pausedMap();
    await Promise.all(
      rows
        .filter((row) => !paused.has(row.id))
        .map((row) => this.ready(row.id).catch(() => undefined)),
    );
    this.events.changed("addons");
  }

  /** Turns any tool call still marked `running` or `starting` after a restart into `failed`. */
  private async failStaleRunningTools(): Promise<void> {
    const statements: SqlStatement[] = [];
    const now = this.store.now();
    const tables = [
      ["messages", "id", "isDeleted = 0"],
      ["message_originals", "messageId", "1"],
    ] as const;
    for (const [table, key, where] of tables) {
      const rows = await this.store.all<{ id: string; partsJson: string }>(
        `SELECT ${key} AS id, partsJson FROM ${table}
         WHERE ${where} AND (partsJson LIKE '%"status":"running"%' OR partsJson LIKE '%"status":"starting"%')`,
      );
      for (const row of rows) {
        let changed = false;
        const next = (JSON.parse(row.partsJson) as MessagePart[]).map((part): MessagePart => {
          if (
            part.type !== "tool_call" ||
            (part.status !== "running" && part.status !== "starting")
          ) {
            return part;
          }
          changed = true;
          return {
            ...part,
            status: "failed",
            result: { ...(part.result ?? {}), text: "The app was closed", isError: true },
          };
        });
        if (!changed) continue;
        statements.push(
          table === "messages"
            ? {
                sql: "UPDATE messages SET partsJson = ?, searchText = ?, updatedAt = ? WHERE id = ?",
                params: [JSON.stringify(next), searchTextOf(next), now, row.id],
              }
            : {
                sql: "UPDATE message_originals SET partsJson = ? WHERE messageId = ?",
                params: [JSON.stringify(next), row.id],
              },
        );
      }
    }
    if (statements.length > 0) await this.store.batch(statements);
  }

  /** Brings what is kept in memory up to date with what sync wrote. */
  async arrived(addonIds: readonly string[]): Promise<void> {
    this.storyDisabled.clear();
    const disabled = await this.store.all<{ addonId: string; chatId: string }>(
      "SELECT addonId, chatId FROM chat_addons WHERE isEnabled = 0",
    );
    for (const row of disabled) this.storyDisabled.add(`${row.addonId}:${row.chatId}`);
    for (const id of addonIds) {
      const [row] = await this.store.all<Row>("SELECT * FROM addons WHERE id = ?", [id]);
      if (row?.isEnabled) continue;
      if (this.running.has(id)) this.shut(id);
      // New or changed code must not use what was typed in for the old one.
      if (!row || !this.approvalOf(row)) await this.platform.addonSecrets.delete(id);
    }
  }

  async setAllowAutoOpen(addonId: string, allow: boolean): Promise<void> {
    await this.row(addonId);
    await this.store.batch([
      {
        sql: "UPDATE addons SET allowAutoOpen = ?, updatedAt = ? WHERE id = ?",
        params: [allow ? 1 : 0, this.store.now(), addonId],
      },
    ]);
    this.events.changed("addons", addonId);
  }

  /** The app closes. `later` work is marked as failed at the next start instead. */
  stopAll(): void {
    for (const job of this.laterJobs.values()) clearTimeout(job.timer);
    this.laterJobs.clear();
    for (const id of [...this.running.keys()]) this.shut(id);
  }

  private rows(where = "1"): Promise<Row[]> {
    return this.store.all<Row>(`SELECT * FROM addons WHERE ${where} ORDER BY name COLLATE NOCASE`);
  }

  private async row(id: string): Promise<Row> {
    const row = (await this.store.all<Row>("SELECT * FROM addons WHERE id = ?", [id]))[0];
    if (!row) throw new EngineError("NOT_FOUND", "The addon isn't installed");
    return row;
  }

  private approvalOf(row: Row): Approval | undefined {
    const approval = JSON.parse(row.approvedJson) as Approval;
    return approval.permissions && approval.frames && approval.requires ? approval : undefined;
  }

  private async allRequires(): Promise<RequireRow[]> {
    return this.store.all<RequireRow>(
      "SELECT addonId, requiredId, versionRange, isOptional FROM addon_requires",
    );
  }

  /** Maps each paused addon id to the display names/ids of its missing, off, or paused requirements. */
  private async pausedMap(rows?: Row[], reqs?: RequireRow[]): Promise<Map<string, string[]>> {
    const allRows = rows ?? (await this.rows());
    const allReqs = reqs ?? (await this.allRequires());
    const byId = new Map(allRows.map((row) => [row.id, row]));
    const reqsByAddon = new Map<string, RequireRow[]>();
    for (const req of allReqs) {
      if (req.isOptional === 1) continue;
      const list = reqsByAddon.get(req.addonId) ?? [];
      list.push(req);
      reqsByAddon.set(req.addonId, list);
    }

    const activeOk = new Set<string>();
    for (const row of allRows) {
      const raw = JSON.parse(row.manifestJson) as unknown;
      if (isLegacyManifest(raw)) continue;
      if (row.isEnabled === 1 && isCovered(raw as Manifest, this.approvalOf(row))) {
        activeOk.add(row.id);
      }
    }

    const paused = new Map<string, string[]>();
    // Iterate to fixed point so transitive pauses propagate cleanly.
    for (let pass = 0; pass <= allRows.length; pass += 1) {
      let changed = false;
      for (const row of allRows) {
        const needed = reqsByAddon.get(row.id);
        if (!needed?.length) continue;
        const missing: string[] = [];
        for (const req of needed) {
          const target = byId.get(req.requiredId);
          if (
            !target ||
            !activeOk.has(target.id) ||
            !matchesVersion(req.versionRange, target.version) ||
            paused.has(target.id)
          ) {
            missing.push(target?.name ?? req.requiredId);
          }
        }
        if (missing.length > 0) {
          const prev = paused.get(row.id);
          if (!prev || prev.join(",") !== missing.join(",")) {
            paused.set(row.id, missing);
            changed = true;
          }
        }
      }
      if (!changed) break;
    }
    return paused;
  }

  /** Installed addons that directly or transitively require `id` (non-optional). */
  async dependents(id: string): Promise<{ id: string; name: string }[]> {
    const allRows = await this.rows();
    const allReqs = await this.allRequires();
    const byId = new Map(allRows.map((row) => [row.id, row]));
    const reverse = new Map<string, string[]>();
    for (const req of allReqs) {
      if (req.isOptional === 1) continue;
      const list = reverse.get(req.requiredId) ?? [];
      list.push(req.addonId);
      reverse.set(req.requiredId, list);
    }
    const found = new Set<string>();
    const queue = [...(reverse.get(id) ?? [])];
    while (queue.length > 0) {
      const cur = queue.shift() as string;
      if (found.has(cur) || cur === id) continue;
      found.add(cur);
      for (const next of reverse.get(cur) ?? []) queue.push(next);
    }
    return [...found].flatMap((depId) => {
      const row = byId.get(depId);
      return row ? [{ id: row.id, name: row.name }] : [];
    });
  }

  async list() {
    const { addonOrder } = await readSettings(this.store);
    const rows = await this.rows();
    const reqs = await this.allRequires();
    const paused = await this.pausedMap(rows, reqs);
    const at = (id: string) => {
      const index = addonOrder.indexOf(id);
      return index < 0 ? addonOrder.length : index;
    };
    rows.sort((a, b) => at(a.id) - at(b.id));
    return rows.map((row) => {
      const raw = JSON.parse(row.manifestJson) as unknown;
      const isLegacy = isLegacyManifest(raw);
      const manifest = displayManifest(row, raw, isLegacy);
      const run = this.running.get(row.id);
      const isApproved = !isLegacy && isCovered(manifest, this.approvalOf(row));
      const isOn = !isLegacy && row.isEnabled === 1;
      const pausedBy = isLegacy ? [] : (paused.get(row.id) ?? []);
      const registered = run?.process && !run.process.isDead ? run.registered : undefined;
      return {
        id: row.id,
        name: row.name,
        version: row.version,
        manifest,
        isBundled: row.isBundled === 1,
        isEnabled: isOn,
        isLegacy,
        allowAutoOpen: row.allowAutoOpen === 1,
        pausedBy,
        status: !this.sandbox
          ? ("unsupported" as const)
          : isLegacy
            ? ("needsUpdate" as const)
            : !isApproved
              ? ("needsApproval" as const)
              : !isOn
                ? ("off" as const)
                : pausedBy.length > 0
                  ? ("paused" as const)
                  : registered
                    ? ("running" as const)
                    : run?.starting
                      ? ("starting" as const)
                      : ("stopped" as const),
        limits: this.approvalOf(row)?.limits ?? null,
        origin: row.originJson ? (JSON.parse(row.originJson) as AddonOrigin) : null,
        lastError: row.lastErrorJson
          ? (JSON.parse(row.lastErrorJson) as { message: string; at: number })
          : null,
        canLeak: isLegacy ? false : canLeak(manifest),
        /** What it adds to the screens. Empty while it isn't running. */
        commands: manifest.worksIn.includes("story") ? (registered?.commands ?? []) : [],
        buttons: manifest.worksIn.includes("story") ? (registered?.buttons ?? []) : [],
        parts: manifest.worksIn.includes("story") ? (registered?.parts ?? []) : [],
        ownToolDisplays: (registered?.tools ?? []).flatMap((tool) =>
          tool.display === "custom" ? [tool.name] : [],
        ),
        looks: manifest.worksIn.includes("story") ? (registered?.looks ?? []) : [],
        marks: manifest.worksIn.includes("story") ? (registered?.marks ?? []) : [],
        glances: manifest.worksIn.includes("story") ? (registered?.glances ?? []) : [],
        panels: registered?.panels ?? [],
        pages: registered?.pages ?? [],
        fields: registered?.fields ?? [],
        frames: manifest.frames,
        takeover: manifest.worksIn.includes("story") ? (registered?.takeover ?? null) : null,
        catalog: registered?.catalog?.name ?? null,
        hasMemory: registered?.memory != null,
      };
    });
  }

  private async verifySource(source: DependencySource): Promise<{
    bytes: Uint8Array;
    pkg: AddonPackage;
    sha256: string;
  }> {
    const bytes = new Uint8Array(await source.file.arrayBuffer());
    const hash = await sha256Hex(bytes);
    if (source.sha256 && hash !== source.sha256.toLowerCase()) {
      throw new EngineError("INVALID_FILE", "The download doesn't match what was published");
    }
    const pkg = readPackage(bytes);
    const { manifest } = pkg;
    const { listed } = source;
    if (listed && (listed.id !== manifest.id || listed.version !== manifest.version)) {
      throw new EngineError("INVALID_FILE", "The download isn't the addon that was listed");
    }
    return { bytes, pkg, sha256: hash };
  }

  /** Reads an addon package and any addons it requires. Nothing is installed yet. */
  async inspect(input: {
    file: Blob;
    origin?: AddonOrigin;
    sha256?: string;
    /** What a registry listed. The file has to be that addon and no other. */
    listed?: { id: string; version: string };
    /** Downloads required add-ons (for example from Discover). Return null if unavailable. */
    resolve?: DependencyResolver;
  }) {
    const primaryRead = await this.verifySource(input);
    const primaryOrigin = input.origin ?? { kind: "file" as const };
    const installedRows = await this.rows();
    const installedById = new Map(installedRows.map((row) => [row.id, row]));
    const dbRequires = await this.allRequires();

    const makePlanned = async (
      read: { bytes: Uint8Array; pkg: AddonPackage; sha256: string },
      origin: AddonOrigin,
      isPrimary: boolean,
    ): Promise<PlannedPackage> => {
      const old = await this.previous(read.pkg.manifest.id);
      return {
        bytes: read.bytes,
        pkg: read.pkg,
        sha256: read.sha256,
        origin,
        old,
        isPrimary,
        installed: old
          ? {
              version: old.version,
              origin: old.origin,
              isSameSource: isSameSource(old.origin, origin),
              isRemoved: old.isRemoved,
              asksForMore: old.isLegacy || !isCovered(read.pkg.manifest, old.approval),
            }
          : null,
      };
    };

    const planned = new Map<string, PlannedPackage>();
    const kept: { id: string; name: string; version: string }[] = [];
    const optionalMissing: { id: string; version: string }[] = [];
    const order: string[] = [];
    const visited = new Set<string>();
    const visiting: string[] = [];

    const primaryPlanned = await makePlanned(primaryRead, primaryOrigin, true);
    planned.set(primaryRead.pkg.manifest.id, primaryPlanned);

    const walk = async (pkg: AddonPackage) => {
      const curId = pkg.manifest.id;
      if (visiting.includes(curId)) {
        const cycle = [...visiting.slice(visiting.indexOf(curId)), curId];
        throw new EngineError(
          "INVALID_FILE",
          `These addons require each other in a loop: ${cycle.join(" -> ")}`,
        );
      }
      if (visited.has(curId)) return;
      visiting.push(curId);

      for (const req of pkg.manifest.requires) {
        if (visiting.includes(req.id)) {
          const cycle = [...visiting.slice(visiting.indexOf(req.id)), req.id];
          throw new EngineError(
            "INVALID_FILE",
            `These addons require each other in a loop: ${cycle.join(" -> ")}`,
          );
        }

        const alreadyPlanned = planned.get(req.id);
        if (alreadyPlanned) {
          if (!matchesVersion(req.version, alreadyPlanned.pkg.manifest.version)) {
            throw new EngineError(
              "INVALID_FILE",
              `${pkg.manifest.name} needs ${req.id} ${req.version}, but ${alreadyPlanned.pkg.manifest.version} is being installed`,
            );
          }
          await walk(alreadyPlanned.pkg);
          continue;
        }

        const existing = installedById.get(req.id);
        const existingRaw = existing ? (JSON.parse(existing.manifestJson) as unknown) : undefined;
        const existingLegacy = existing ? isLegacyManifest(existingRaw) : false;
        if (existing && !existingLegacy && matchesVersion(req.version, existing.version)) {
          if (!kept.some((k) => k.id === existing.id)) {
            kept.push({ id: existing.id, name: existing.name, version: existing.version });
          }
          continue;
        }

        if (req.optional) {
          if (!optionalMissing.some((m) => m.id === req.id)) {
            optionalMissing.push({ id: req.id, version: req.version });
          }
          continue;
        }

        const resolved = input.resolve ? await input.resolve(req.id, req.version) : null;
        if (!resolved) {
          throw new EngineError(
            "NOT_FOUND",
            `${pkg.manifest.name} needs ${req.id} (${req.version}), which isn't in Discover`,
          );
        }
        const depRead = await this.verifySource(resolved);
        if (depRead.pkg.manifest.id !== req.id) {
          throw new EngineError(
            "INVALID_FILE",
            `Expected ${req.id}, but got ${depRead.pkg.manifest.id}`,
          );
        }
        if (!matchesVersion(req.version, depRead.pkg.manifest.version)) {
          throw new EngineError(
            "INVALID_FILE",
            `${pkg.manifest.name} needs ${req.id} ${req.version}, but Discover has ${depRead.pkg.manifest.version}`,
          );
        }
        const depPlanned = await makePlanned(
          depRead,
          resolved.origin ?? { kind: "registry" },
          false,
        );
        planned.set(req.id, depPlanned);
        await walk(depRead.pkg);
      }

      visiting.pop();
      visited.add(curId);
      order.push(curId);
    };

    await walk(primaryRead.pkg);

    // Also verify the combined dependency graph (installed + planned) has no cycles.
    const graph = new Map<string, string[]>();
    for (const row of installedRows) {
      if (planned.has(row.id)) continue;
      graph.set(
        row.id,
        dbRequires.filter((r) => r.addonId === row.id).map((r) => r.requiredId),
      );
    }
    for (const [addonId, item] of planned) {
      graph.set(
        addonId,
        item.pkg.manifest.requires.map((r) => r.id),
      );
    }
    const cycle = findCycle(graph);
    if (cycle) {
      throw new EngineError(
        "INVALID_FILE",
        `These addons require each other in a loop: ${cycle.join(" -> ")}`,
      );
    }

    const ordered = order.map((addonId) => planned.get(addonId) as PlannedPackage);
    const id = this.store.id();
    // One at a time: choosing another file forgets the first.
    this.waitingInstalls.clear();
    this.waitingInstalls.set(id, { packages: ordered, primary: primaryPlanned });

    const extras = ordered
      .filter((item) => !item.isPrimary)
      .map((item) => ({
        manifest: item.pkg.manifest,
        sha256: item.sha256,
        canLeak: canLeak(item.pkg.manifest),
        installed: item.installed,
      }));

    return {
      id,
      manifest: primaryRead.pkg.manifest,
      sha256: primaryRead.sha256,
      canLeak: canLeak(primaryRead.pkg.manifest),
      installed: primaryPlanned.installed,
      extras,
      kept,
      optionalMissing,
    };
  }

  /**
   * Installs what `inspect` read (the addon and any needed addons) all at once, with everything
   * the install screen listed approved.
   */
  async install(input: {
    id: string;
    origin?: AddonOrigin;
    keepData?: boolean;
    keepExtraData?: Record<string, boolean>;
  }): Promise<void> {
    const plan = this.waitingInstalls.get(input.id);
    if (!plan) throw new EngineError("NOT_FOUND", "Choose the addon again");
    const { store } = this;

    // Shut down any running versions first and prepare all files before touching the DB.
    for (const item of plan.packages) this.shut(item.pkg.manifest.id);

    const storedFiles = await Promise.all(
      plan.packages.map((item) =>
        storeFile(store, this.platform.files, item.bytes, "application/zip"),
      ),
    );

    const now = store.now();
    const statements: SqlStatement[] = [];
    let eraseData = !input.keepData && plan.primary.installed !== null;

    for (let i = 0; i < plan.packages.length; i += 1) {
      const item = plan.packages[i] as PlannedPackage;
      const savedFile = storedFiles[i] as { hash: string; statement: SqlStatement };
      const { manifest } = item.pkg;
      const origin = item.isPrimary ? (input.origin ?? item.origin) : item.origin;
      const keepItemData = item.isPrimary
        ? Boolean(input.keepData)
        : item.installed !== null &&
          (item.installed.isSameSource || Boolean(input.keepExtraData?.[manifest.id]));

      if (!keepItemData) {
        if (item.installed !== null) eraseData = true;
        await this.platform.addonSecrets.delete(manifest.id);
        await this.syncSecret?.(manifest.id, null);
        statements.push(...this.dataStatements(manifest.id));
      } else {
        for (const secret of await this.platform.addonSecrets.list(manifest.id)) {
          if (!manifest.hosts.includes(secret.host)) {
            await this.platform.addonSecrets.delete(manifest.id, secret.name);
            await this.syncSecret?.(manifest.id, secret.name);
          }
        }
      }

      statements.push(savedFile.statement);
      statements.push({
        sql: `INSERT INTO addons (id, name, version, manifestJson, approvedJson, packageHash, isEnabled, originJson, createdAt, updatedAt)
              VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
              ON CONFLICT (id) DO UPDATE SET name = excluded.name, version = excluded.version, manifestJson = excluded.manifestJson,
                approvedJson = excluded.approvedJson, packageHash = excluded.packageHash, isEnabled = 1,
                originJson = excluded.originJson, lastErrorJson = NULL, updatedAt = excluded.updatedAt`,
        params: [
          manifest.id,
          manifest.name,
          manifest.version,
          JSON.stringify(manifest),
          JSON.stringify(
            approvalFor(
              manifest,
              item.old && isSameSource(item.old.origin, origin)
                ? item.old.approval?.limits
                : undefined,
            ),
          ),
          savedFile.hash,
          JSON.stringify(origin),
          now,
          now,
        ],
      });
      statements.push(...this.requireStatements(manifest));
      statements.push({
        sql: "DELETE FROM addon_storage WHERE addonId = ? AND key = ?",
        params: [manifest.id, FROM],
      });
    }

    await store.batch(statements, { erase: eraseData });
    this.waitingInstalls.delete(input.id);

    // Stop any running addon that became paused after this update (e.g. version range no longer fits).
    const pausedAfter = await this.pausedMap();
    for (const id of [...this.running.keys()]) {
      if (pausedAfter.has(id)) this.shut(id);
    }

    for (const item of plan.packages) {
      this.failures.delete(item.pkg.manifest.id);
    }
    for (const item of plan.packages) {
      await this.ready(item.pkg.manifest.id).catch(() => undefined);
    }
    // Resume any enabled dependents that were paused waiting for one of these addons.
    for (const item of plan.packages) {
      await this.resumeDependents(item.pkg.manifest.id);
    }
    this.events.changed("addons", plan.primary.pkg.manifest.id);
  }

  /** Approves an installed addon again, after restoring a backup cleared every approval. */
  async approve(id: string): Promise<void> {
    const row = await this.row(id);
    const raw = JSON.parse(row.manifestJson) as unknown;
    if (isLegacyManifest(raw)) {
      throw new EngineError(
        "ADDON_FAILED",
        `${row.name} needs an update for this version of the app`,
      );
    }
    const manifest = raw as Manifest;
    await this.store.batch([
      {
        sql: "UPDATE addons SET approvedJson = ?, updatedAt = ? WHERE id = ?",
        params: [JSON.stringify(approvalFor(manifest)), this.store.now(), id],
      },
    ]);
    await this.setEnabled({ id, isEnabled: true });
  }

  private async resumeDependents(id: string): Promise<void> {
    if (!this.sandbox) return;
    const deps = await this.dependents(id);
    if (deps.length === 0) return;
    const paused = await this.pausedMap();
    for (const dep of deps) {
      if (paused.has(dep.id)) continue;
      const row = await this.store.one<Row>("SELECT * FROM addons WHERE id = ?", [dep.id]);
      if (row && row.isEnabled === 1) {
        await this.ready(dep.id).catch(() => undefined);
      }
    }
  }

  async setEnabled(input: { id: string; isEnabled: boolean }): Promise<void> {
    const row = await this.row(input.id);
    if (input.isEnabled && isLegacyManifest(JSON.parse(row.manifestJson))) {
      throw new EngineError(
        "ADDON_FAILED",
        `${row.name} needs an update for this version of the app`,
      );
    }
    await this.store.batch([
      {
        sql: "UPDATE addons SET isEnabled = ?, lastErrorJson = CASE WHEN ? THEN NULL ELSE lastErrorJson END, updatedAt = ? WHERE id = ?",
        params: [input.isEnabled ? 1 : 0, input.isEnabled ? 1 : 0, this.store.now(), input.id],
      },
    ]);
    this.shut(input.id);
    this.failures.delete(input.id);
    if (!input.isEnabled) {
      for (const dep of await this.dependents(input.id)) this.shut(dep.id);
    } else if (this.sandbox) {
      await this.ready(input.id).catch(() => undefined);
      await this.resumeDependents(input.id);
    }
    this.events.changed("addons", input.id);
  }

  async setLimits(input: { id: string; limits: Partial<AddonLimits> }): Promise<void> {
    const row = await this.row(input.id);
    const approval = this.approvalOf(row);
    if (!approval) throw new EngineError("ADDON_NOT_APPROVED", "Approve the addon first");
    Object.assign(approval.limits, input.limits);
    await this.store.batch([
      {
        sql: "UPDATE addons SET approvedJson = ?, updatedAt = ? WHERE id = ?",
        params: [JSON.stringify(approval), this.store.now(), input.id],
      },
    ]);
    const run = this.running.get(input.id);
    if (run) Object.assign(run.approval.limits, input.limits);
    this.events.changed("addons", input.id);
  }

  /** The addon with this id that is installed, or whose data was kept when it was removed. */
  private async previous(id: string): Promise<PreviousAddon | undefined> {
    const row = (await this.store.all<Row>("SELECT * FROM addons WHERE id = ?", [id]))[0];
    if (row) {
      const isLegacy = isLegacyManifest(JSON.parse(row.manifestJson));
      return {
        version: row.version,
        origin: row.originJson ? (JSON.parse(row.originJson) as AddonOrigin) : null,
        approval: isLegacy ? undefined : this.approvalOf(row),
        isRemoved: false,
        isLegacy,
      };
    }
    const kept = await this.store.one<{ valueJson: string }>(
      "SELECT valueJson FROM addon_storage WHERE addonId = ? AND scope = 'kv' AND key = ?",
      [id, FROM],
    );
    if (!kept) return undefined;
    const { version, origin } = JSON.parse(kept.valueJson) as {
      version: string;
      origin: AddonOrigin | null;
    };
    return { version, origin, approval: undefined, isRemoved: true, isLegacy: false };
  }

  private dataStatements(id: string): SqlStatement[] {
    const now = this.store.now();
    return [
      { sql: "DELETE FROM addon_storage WHERE addonId = ?", params: [id] },
      // Unrecorded, or every story the addon was used in would count as changed. The other
      // devices erase the same data when the note below reaches them.
      ...this.store.unrecorded([
        { sql: "DELETE FROM node_state WHERE addonId = ?", params: [id] },
        { sql: "DELETE FROM chat_addons WHERE addonId = ?", params: [id] },
        { sql: "DELETE FROM preset_addons WHERE addonId = ?", params: [id] },
      ]),
      ...(this.store.syncing
        ? [
            {
              sql: "INSERT INTO addon_storage (addonId, scope, key, valueJson, updatedAt) VALUES (?, 'kv', ?, ?, ?)",
              params: [id, ERASED, JSON.stringify(now), now],
            },
          ]
        : []),
      { sql: "DELETE FROM addon_windows WHERE addonId = ?", params: [id] },
      { sql: "DELETE FROM addon_files WHERE addonId = ?", params: [id] },
    ];
  }

  async remove(input: { id: string; keepData: boolean }): Promise<void> {
    const row = await this.row(input.id);
    if (row.isBundled)
      throw new EngineError("INVALID", "This addon comes with the app. Turn it off");
    const deps = await this.dependents(input.id);
    this.shut(input.id);
    for (const dep of deps) this.shut(dep.id);
    await this.platform.addonSecrets.delete(input.id);
    await this.syncSecret?.(input.id, null);
    await this.store.batch(
      [
        { sql: "DELETE FROM addon_requires WHERE addonId = ?", params: [input.id] },
        { sql: "DELETE FROM addons WHERE id = ?", params: [input.id] },
        ...(input.keepData
          ? [
              {
                sql: `INSERT INTO addon_storage (addonId, scope, key, valueJson, updatedAt) VALUES (?, 'kv', ?, ?, ?)
                      ON CONFLICT (addonId, scope, key) DO UPDATE SET valueJson = excluded.valueJson, updatedAt = excluded.updatedAt`,
                params: [
                  input.id,
                  FROM,
                  JSON.stringify({
                    version: row.version,
                    origin: row.originJson ? JSON.parse(row.originJson) : null,
                  }),
                  this.store.now(),
                ],
              },
            ]
          : this.dataStatements(input.id)),
      ],
      { erase: !input.keepData },
    );
    this.events.changed("addons", input.id);
  }

  // Running

  private shut(id: string): void {
    const run = this.running.get(id);
    this.running.delete(id);
    this.shuts.set(id, (this.shuts.get(id) ?? 0) + 1);
    this.studio?.removeAddon(id);
    if (run) this.dropOpenWork(run, "The addon was turned off");
    run?.process?.die(new Error("The addon was turned off"), true);
  }

  /** Nothing the addon left open can be finished any more: questions, windows, `later` work. */
  private dropOpenWork(run: RunningAddon, reason: string): void {
    this.dropQuestions(run);
    run.earlyLater.clear();
    for (const win of [...this.windows.values()]) {
      if (win.addonId === run.id) this.closeWindow(win.addonId, win.id, undefined, { kind: "app" });
    }
    for (const [key, job] of [...this.laterJobs]) {
      if (job.addonId !== run.id) continue;
      clearTimeout(job.timer);
      this.laterJobs.delete(key);
      this.endLater(job, reason, { kind: "app" }).catch((error) =>
        console.error("Couldn't mark a tool as stopped", error),
      );
    }
  }

  /** False once the addon was turned off, removed or replaced. */
  isCurrent(run: RunningAddon): boolean {
    return this.running.get(run.id) === run;
  }

  private dropQuestions(run: RunningAddon): void {
    for (const [askId, question] of this.questions) {
      if (question.run === run) this.answer({ askId, yes: false });
    }
  }

  private async spendingOf(id: string): Promise<Spending[]> {
    const row = await this.store.one<{ valueJson: string }>(
      "SELECT valueJson FROM addon_storage WHERE addonId = ? AND scope = 'local' AND key = ?",
      [id, SPENT],
    );
    const known = this.spent.get(id) ?? (row ? (JSON.parse(row.valueJson) as Spending[]) : []);
    this.spent.set(id, known);
    return known;
  }

  saveSpending(run: RunningAddon): void {
    const entries = run.spending.map(({ at, tokens }) => ({ at, tokens }));
    this.store
      .batch([
        {
          sql: `INSERT INTO addon_storage (addonId, scope, key, valueJson, updatedAt) VALUES (?, 'local', ?, ?, ?)
                ON CONFLICT (addonId, scope, key) DO UPDATE SET valueJson = excluded.valueJson, updatedAt = excluded.updatedAt`,
          params: [run.id, SPENT, JSON.stringify(entries), this.store.now()],
        },
      ])
      .catch((error) => console.error("Couldn't save what an addon spent", error));
  }

  private async packageOf(row: Row): Promise<AddonPackage> {
    if (row.isBundled) {
      const found = this.bundled.find((b) => readManifest(b.manifest, true).id === row.id);
      if (!found) throw new EngineError("NOT_FOUND", "The addon isn't part of this app");
      return {
        manifest: readManifest(found.manifest, true),
        main: found.main,
        ...(found.chatCss !== undefined && { chatCss: found.chatCss }),
        frames: new Map(Object.entries(found.frames ?? {})),
        assets: found.assets ?? new Map(),
      };
    }
    const file = await this.platform.files.get(row.packageHash ?? "");
    if (!file) throw new EngineError("NOT_FOUND", "The addon's file is missing");
    const bytes = new Uint8Array(await file.arrayBuffer());
    // The stored file is checked every time before its code runs.
    if ((await sha256Hex(bytes)) !== row.packageHash) {
      throw new EngineError("INVALID_FILE", "The addon's file was changed or damaged");
    }
    return readPackage(bytes);
  }

  /** Gives the addon back once it runs. Starts it if it has to. */
  private async ready(id: string): Promise<RunningAddon> {
    let run = this.running.get(id);
    if (!run) {
      const shuts = this.shuts.get(id);
      const row = await this.row(id);
      const raw = JSON.parse(row.manifestJson) as unknown;
      if (isLegacyManifest(raw)) {
        throw new EngineError("ADDON_FAILED", `${row.name} needs an update`);
      }
      if (!row.isEnabled) throw new EngineError("ADDON_FAILED", `${row.name} is turned off`);
      const paused = (await this.pausedMap()).get(id);
      if (paused?.length) {
        throw new EngineError("ADDON_FAILED", `${row.name} is paused (needs ${paused.join(", ")})`);
      }
      const approval = this.approvalOf(row);
      const spending = await this.spendingOf(id);
      const pkg = await this.packageOf(row);
      if (!approval || !isCovered(pkg.manifest, approval)) {
        throw new EngineError("ADDON_NOT_APPROVED", `${row.name} isn't approved`);
      }
      if (this.shuts.get(id) !== shuts) {
        throw new EngineError("ADDON_FAILED", `${row.name} was turned off`);
      }
      run = this.running.get(id) ?? new RunningAddon(id, pkg.manifest, approval, pkg, spending);
      this.running.set(id, run);
    }
    if (run.process && !run.process.isDead) return run;
    run.starting ??= this.start(run).finally(() => {
      (run as RunningAddon).starting = undefined;
    });
    await run.starting;
    return run;
  }

  private async start(run: RunningAddon): Promise<void> {
    if (!this.sandbox) throw new EngineError("ADDON_FAILED", "Addons don't work here yet");
    run.registered = undefined;
    const name = run.manifest.name;
    const { id } = run;
    const process = await AddonProcess.start(
      this.sandbox,
      { addonId: id, code: run.pkg.main },
      {
        call: async (method, args, jobId, isOutside) => {
          if (!this.isCurrent(run)) {
            throw new AddonError("PERMISSION_DENIED", "The addon was turned off");
          }
          // When a call carries an explicit id, use that exact job (finished/unknown -> none).
          // When a call arrives without an id (e.g. after ordinary awaits), it belongs to the prompt
          // work in progress, if any, else to the addon's one live state-changing job. While work
          // under `later` or an event listener runs too, it may be theirs, so it isn't held to the
          // prompt's rules.
          const job =
            jobId !== undefined
              ? run.jobs.get(jobId)
              : (!isOutside && [...run.jobs.values()].find((j) => j.kind === "inject")) ||
                run.stateJob;
          return handleCall(this.callContext(run, job), method, args);
        },
        message: (message) => {
          if (message.t === "registered") {
            try {
              run.registered = this.checkRegistered(run, message.d);
              this.syncPictureProviders(run);
              this.events.changed("addons", id);
            } catch (error) {
              run.process?.die(error as Error);
            }
          } else if (message.t === "toast") {
            this.events.emit("addon", { addonId: id, name, kind: "toast", text: message.text });
          } else if (message.t === "frame") {
            this.events.emit("addon", {
              addonId: id,
              name,
              kind: "frameMessage",
              frameId: message.frame,
              ...(message.copy && { copy: message.copy }),
              data: message.d,
            });
          } else if (message.t === "refresh") {
            this.refresh(run, message.part);
          } else if (message.t === "closeWindow") {
            this.closeWindow(id, message.id, message.answer as JsonValue | undefined, {
              kind: "addon",
              addonId: id,
            });
          } else if (message.t === "sharedSet") {
            this.handleSharedSet(run, message);
          } else if (message.t === "toolProgress") {
            this.handleToolProgress(run, message);
          } else if (message.t === "toolLater") {
            this.receiveLater(run, message);
          }
        },
        died: (error) => void this.failed(run, error),
      },
    );
    if (!this.isCurrent(run)) {
      process.die(new Error("The addon was turned off"), true);
      throw new EngineError("ADDON_FAILED", `${name} was turned off`);
    }
    run.process = process;
    try {
      const { r } = await process.call("start", {}, LIMIT.start);
      run.registered = this.checkRegistered(run, r);
      this.syncPictureProviders(run);
      await this.store.batch([
        {
          sql: "UPDATE addons SET lastErrorJson = NULL WHERE id = ? AND lastErrorJson IS NOT NULL",
          params: [id],
        },
      ]);
    } catch (error) {
      process.die(error instanceof Error ? error : new Error(String(error)));
      throw error;
    }
  }

  /** Lists what the addon offers in the picture settings, or takes it off the list when it stopped. */
  private syncPictureProviders(run: RunningAddon): void {
    const { studio } = this;
    if (!studio) return;
    const offered = this.isCurrent(run) && !run.process?.isDead ? run.registered : undefined;
    if (!offered || (offered.pictureWriters.length === 0 && offered.painters.length === 0)) {
      studio.removeAddon(run.id);
      return;
    }
    const can = (p: Approval["permissions"][number]) => run.approval.permissions.includes(p);
    const work = (chatId: string | null) => ({ kind: "other" as const, chatId });
    const writers: SceneWriter[] = offered.pictureWriters.map(({ id, name }) => ({
      id,
      name,
      write: async (scene: Scene, signal: AbortSignal): Promise<PictureRequest> => {
        try {
          const sent = {
            ...scene,
            messages: can("story.read") ? scene.messages : [],
            people: scene.people.map(({ picture, ...person }) => ({
              ...person,
              picture: picture ? { hash: picture } : null,
            })),
          };
          const { r } = await this.perform(
            run,
            work(scene.chatId),
            "pictureWrite",
            { id, scene: sent },
            LIMIT.pictureWrite,
            signal,
          );
          const request = PictureRequestSchema.parse(r);
          return { ...request, references: request.references.map(({ hash }) => hash) };
        } catch (error) {
          throw this.fail(run, error);
        }
      },
    }));
    const painters: Painter[] = offered.painters.map(({ id, name, maxReferences }) => {
      const room = can("library.read") ? maxReferences : 0;
      return {
        id,
        name,
        maxReferences: room,
        paint: async (request: PictureRequest, signal: AbortSignal) => {
          try {
            const sent = {
              ...request,
              references: request.references.slice(0, room).map((hash) => ({ hash })),
            };
            const { r } = await this.perform(
              run,
              work(null),
              "paint",
              { id, request: sent },
              LIMIT.picturePaint,
              signal,
            );
            const { hash } = PictureResultSchema.parse(r);
            const owned = await this.store.one(
              "SELECT 1 AS x FROM addon_files WHERE addonId = ? AND hash = ?",
              [run.id, hash],
            );
            const file = owned
              ? await this.store.one<{ mimeType: string }>(
                  "SELECT mimeType FROM files WHERE hash = ?",
                  [hash],
                )
              : undefined;
            const stored = file ? await this.platform.files.get(hash) : undefined;
            if (!owned || !file || !stored) {
              throw new EngineError(
                "ADDON_FAILED",
                `${run.manifest.name} gave back a picture that isn't its own`,
              );
            }
            return { bytes: new Blob([stored], { type: file.mimeType }) };
          } catch (error) {
            throw this.fail(run, error);
          }
        },
      };
    });
    studio.setAddonProviders({ id: run.id, name: run.manifest.name }, { writers, painters });
  }

  refresh(
    run: RunningAddon,
    part?: Parameters<Events["emit"]>[1] extends never ? never : import("@thelazyinn/sdk").Part,
  ): void {
    this.events.emit("addon", {
      addonId: run.id,
      name: run.manifest.name,
      kind: "refresh",
      ...(part && { part }),
    });
  }

  private checkRegistered(run: RunningAddon, raw: unknown): Registered {
    const parsed = RegisteredSchema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new Error(`It registered something wrong: ${issue?.path.join(".")} ${issue?.message}`);
    }
    const { approval } = run;
    const {
      tools,
      parts,
      looks,
      marks,
      takeover,
      pages,
      change,
      presetAdditions,
      inject,
      fields,
      memory,
      catalog,
      pictureWriters,
      painters,
      syncStorages,
    } = parsed.data;
    const need = (isFine: boolean, what: string) => {
      if (!isFine) throw new Error(`It tried to use ${what} without asking for it`);
    };
    const can = (p: Approval["permissions"][number]) => approval.permissions.includes(p);

    for (const part of parts) {
      if (part.how === "wrap" || part.how === "replace" || part.how === "hide") {
        need(can("chat.look"), "`chat.look`");
      }
    }
    need(looks.length === 0 || can("chat.look"), "`chat.look`");
    if (marks.length > 0) {
      need(can("chat.look"), "`chat.look`");
      need(can("story.read"), "`story.read`");
    }
    if (takeover) {
      need(can("chat.look"), "`chat.look`");
      need(can("story.read"), "`story.read`");
      need(takeover.frame in approval.frames, `the frame ${takeover.frame}`);
    }
    for (const page of pages) {
      if (page.frame) need(page.frame in approval.frames, `the frame ${page.frame}`);
    }
    if (change.message || change.prompt || change.toolCall || change.toolResult || change.reply) {
      need(can("prompt"), "`prompt`");
      need(can("story.read"), "`story.read`");
    }
    if (change.speaker || change.tools || inject || presetAdditions.length > 0) {
      need(can("prompt"), "`prompt`");
    }
    for (const addition of presetAdditions) {
      for (const line of addition.lines ?? []) {
        if (line.how !== "hide" && line.text === undefined) {
          throw new Error(`Preset line edit "${line.target}" requires text`);
        }
      }
    }
    if (change.liveText) {
      need(can("chat.look"), "`chat.look`");
      need(can("story.read"), "`story.read`");
    }
    if (change.afterReply) {
      need(can("story.read"), "`story.read`");
    }
    for (const tool of tools) need(tool.name in approval.tools, `the tool ${tool.name}`);
    need(!memory || approval.slots.includes("memory"), "the memory slot");
    need(!catalog || approval.slots.includes("catalog"), "the catalog slot");
    need(
      (pictureWriters.length === 0 && painters.length === 0) || approval.slots.includes("image"),
      "the image slot",
    );
    need(pictureWriters.length === 0 || can("story.read"), "`story.read`");
    need(syncStorages.length === 0 || approval.slots.includes("sync"), "the sync slot");
    for (const field of fields) {
      if (field.kind === "server") need(can("network"), "`network`");
      if (field.kind === "secret") {
        need(can("network"), "`network`");
        need(approval.hosts.includes(field.host), field.host);
      }
    }
    return parsed.data;
  }

  /** Counts a crash or missed time limit. Three in ten minutes turn the addon off. */
  private async failed(run: RunningAddon, error: Error): Promise<void> {
    const { id } = run;
    if (!this.isCurrent(run)) return;
    this.studio?.removeAddon(id);
    this.dropOpenWork(run, "The addon stopped working");
    const now = this.store.now();
    const recent = [...(this.failures.get(id) ?? []), now].filter(
      (at) => now - at < FAILURES.within,
    );
    this.failures.set(id, recent);
    const isOff = recent.length >= FAILURES.count;
    if (isOff) {
      this.running.delete(id);
      for (const dep of await this.dependents(id)) this.shut(dep.id);
    }
    this.events.emit("notice", {
      addonId: id,
      code: isOff ? "ADDON_TURNED_OFF" : "ADDON_FAILED",
      details: { name: run.manifest.name, message: error.message.slice(0, 500) },
    });
    try {
      await this.store.batch([
        {
          sql: `UPDATE addons SET lastErrorJson = ?, isEnabled = CASE WHEN ? THEN 0 ELSE isEnabled END WHERE id = ?`,
          params: [
            JSON.stringify({ message: error.message.slice(0, 500), at: now }),
            isOff ? 1 : 0,
            id,
          ],
        },
      ]);
    } catch {
      // The app may be closing. The notice above already told the user.
    }
    this.events.changed("addons", id);
  }

  // Calls from the addon

  private callContext(run: RunningAddon, job: Work | undefined): CallContext {
    return {
      host: this,
      run,
      job,
      openChatId: this.openChatId,
      askToKeep: (what, itemName) => {
        const askId = this.store.id();
        return new Promise<boolean>((resolve) => {
          const resume = this.waitForUser(run, job);
          this.questions.set(askId, {
            run,
            answer: (yes) => {
              resume();
              resolve(yes);
            },
          });
          this.events.emit("addon", {
            addonId: run.id,
            name: run.manifest.name,
            kind: "keep",
            askId,
            what,
            itemName,
          });
        });
      },
    };
  }

  /**
   * While the user decides, the waiting job's time limit stands still, and other work of the addon
   * goes on. Gives back what ends the wait.
   */
  private waitForUser(run: RunningAddon, job: Work | undefined): () => void {
    const { process } = run;
    const waiting: Work[] = [];
    for (let work = job; work; work = work.parent) waiting.push(work);
    for (const work of waiting) {
      process?.pause(work.id);
      if (!work.release) continue;
      work.wasReleased = true;
      work.release();
    }
    return () => {
      for (const work of waiting) process?.resume(work.id);
    };
  }

  answer(input: { askId: string; yes: boolean }): void {
    const question = this.questions.get(input.askId);
    this.questions.delete(input.askId);
    question?.answer(input.yes);
  }

  // Shared feed

  setOpenStory(chatId: string | null): void {
    if (this.openChatId === chatId) return;
    const prev = this.openChatId;
    this.openChatId = chatId;
    if (prev) {
      for (const win of [...this.windows.values()]) {
        if (win.chatId === prev) {
          this.closeWindow(win.addonId, win.id, undefined, { kind: "app" });
        }
      }
      this.emitFeed("story.closed", { chatId: prev }, { kind: "user" });
    }
    if (chatId) {
      this.emitFeed("story.opened", { chatId }, { kind: "user" });
      void this.restoreRememberedWindows(chatId).catch(() => undefined);
    }
  }

  notifyScreen(screen: Screen, by: By = { kind: "app" }): void {
    this.emitFeed("screen.changed", screen, by);
  }

  notifyTheme(by: By = { kind: "app" }): void {
    this.emitFeed("theme.changed", {}, by);
  }

  /** Sends one event on the shared feed to all eligible running addons and their open frames. */
  emitFeed<K extends keyof FeedEvents>(
    name: K,
    data: FeedEvents[K],
    by: By,
    options?: { onlyAddonId?: string },
  ): void {
    const payload = { ...data, by };
    const chatId =
      typeof data === "object" &&
      data !== null &&
      "chatId" in data &&
      typeof data.chatId === "string"
        ? data.chatId
        : null;

    for (const run of this.running.values()) {
      if (options?.onlyAddonId && run.id !== options.onlyAddonId) continue;
      if (chatId) {
        if (!run.manifest.worksIn.includes("story")) continue;
        if (this.storyDisabled.has(`${run.id}:${chatId}`)) continue;
      }
      if (!this.mayReceiveEvent(run, name, data)) continue;
      run.process?.send({ t: "event", name, d: payload });
      this.events.emit("addon", {
        addonId: run.id,
        name: run.manifest.name,
        kind: "frameEvent",
        event: name,
        data: payload,
      });
    }
  }

  private mayReceiveEvent<K extends keyof FeedEvents>(
    run: RunningAddon,
    name: K,
    data: FeedEvents[K],
  ): boolean {
    if (NO_PERM_EVENTS.has(name)) return true;
    const perms = run.approval.permissions;
    if (name === "library.changed") return perms.includes("library.read");
    if (name === "tool.changed") {
      const call = (data as FeedEvents["tool.changed"]).call;
      if (call.addonId === run.id) return true;
      return perms.includes("story.read");
    }
    return perms.includes("story.read");
  }

  async isEnabledInStory(addonId: string, chatId: string): Promise<boolean> {
    if (this.storyDisabled.has(`${addonId}:${chatId}`)) return false;
    const row = await this.store.one<{ isEnabled: number }>(
      "SELECT isEnabled FROM chat_addons WHERE chatId = ? AND addonId = ?",
      [chatId, addonId],
    );
    return row ? row.isEnabled === 1 : true;
  }

  async readMessages(
    chatId: string,
    opts: { before?: string; count?: number } = {},
  ): Promise<{ messages: Message[]; hasMore: boolean }> {
    const page = await readBranch(this.store, chatId, {
      before: opts.before,
      limit: opts.count ?? 50,
    });
    const originals = new Set(
      (
        await this.store.all<{ messageId: string }>(
          "SELECT messageId FROM message_originals WHERE chatId = ?",
          [chatId],
        )
      ).map((r) => r.messageId),
    );
    return {
      messages: page.messages.map((msg) => toSdkMessage(msg, chatId, originals.has(msg.id))),
      hasMore: page.hasOlder,
    };
  }

  async readMessage(chatId: string, messageId: string): Promise<Message> {
    const info = await this.partInfo(
      { approval: { permissions: ["story.read"] } } as RunningAddon,
      chatId,
      messageId,
    );
    if (!info.message) throw new AddonError("NOT_FOUND", "The message doesn't exist");
    return info.message;
  }

  addonNames(): ReadonlyMap<string, string> {
    return new Map([...this.running.values()].map((r) => [r.id, r.manifest.name]));
  }

  adjustReplySpend(by: By, tokens: number): void {
    if (by.kind !== "addon") return;
    const run = this.running.get(by.addonId);
    const last = run?.spending.at(-1);
    if (run && last && tokens > last.tokens) {
      last.tokens = tokens;
      this.saveSpending(run);
    }
  }

  async setMemoryStart(chatId: string, messageId: string | null): Promise<void> {
    await setContextStart(this.store, chatId, messageId);
    this.events.changed("messages", chatId);
  }

  // Stories & state

  private async stateAt(
    run: RunningAddon,
    chatId: string,
    messageId: string | null | undefined,
  ): Promise<State> {
    const saved = await readNodeState(this.store, chatId, run.id, messageId);
    if (!saved) return {};
    const unpacked = unpackNodeState(saved.state as JsonValue);
    const up =
      unpacked.value === undefined
        ? {}
        : await this.upgraded(run, unpacked.value, saved.dataVersion);
    return {
      ...up,
      ...(unpacked.shared && { shared: unpacked.shared }),
    };
  }

  /** Turns a value from an older version of the addon into today's shape. */
  async upgraded(run: RunningAddon, value: JsonValue, version: number): Promise<State> {
    const wanted = run.manifest.stateVersion;
    if (version === wanted) return { value };
    if (version > wanted) return { isTooOld: true };
    try {
      const result = await run.process?.call("upgrade", { value, version }, LIMIT.screen);
      return { value: result?.r as JsonValue };
    } catch {
      return { isTooOld: true };
    }
  }

  private async wire(
    run: RunningAddon,
    story: Story,
    input: {
      messageId: string | null;
      speakerId?: string | null;
      state: State;
      mayRead?: boolean;
      writable: boolean;
    },
  ) {
    const mayRead = input.mayRead ?? run.approval.permissions.includes("story.read");
    const messages: ChatMessage[] = mayRead ? sdkMessages(story) : [];
    const settings = await this.settingValues(run, story.chat.id);
    return {
      chatId: story.chat.id,
      messageId: input.messageId,
      participants: sdkParticipants(story.cast),
      speakerId: input.speakerId ?? null,
      messages,
      settings,
      writable: input.writable,
      ...(input.state.value !== undefined && { state: input.state.value }),
      ...(input.state.isTooOld && { isStateTooOld: true }),
    };
  }

  /** The addon's work that can change a story, one after another. */
  private enqueue<T>(run: RunningAddon, work: (release: () => void) => Promise<T>): Promise<T> {
    const before = run.queue;
    let release = () => {};
    run.queue = new Promise<void>((resolve) => {
      release = resolve;
    });
    return before.then(() => work(release)).finally(release);
  }

  /** Runs one piece of work. Story work waits for its turn, and its time limit starts then. */
  async perform(
    run: RunningAddon,
    workInput: Omit<Work, "id">,
    method: string,
    args: unknown,
    limit: number,
    signal?: AbortSignal,
    options?: { bypassQueue?: boolean; maxTotal?: number; reuseJobId?: string },
  ): Promise<{ r: unknown; s?: unknown; sh?: Record<string, unknown> }> {
    const isStateJob =
      workInput.kind !== "screen" && workInput.kind !== "other" && workInput.kind !== "inject";
    const starter = workInput.turnId
      ? [...run.jobs.values()].find((job) => job.startedTurnIn === workInput.chatId)
      : undefined;
    const go = async () => {
      signal?.throwIfAborted();
      if (!run.process || run.process.isDead) throw new Error("The addon stopped");
      const reuse = options?.reuseJobId;
      // The same object, so the caller sees what happened to its job.
      const work: Work = Object.assign(workInput, {
        id: reuse ?? this.store.id(),
        ...(signal && { signal }),
        ...(starter && { parent: starter }),
      });
      const { state } = work;
      const before = state && { ...state };
      const prevJob = reuse ? run.jobs.get(reuse) : undefined;
      if (!prevJob) run.jobs.set(work.id, work);
      const prevStateJob = run.stateJob;
      if (isStateJob && !prevJob) run.stateJob = work;
      try {
        return await run.process.call(method, args, limit, signal, work.id, options?.maxTotal);
      } catch (error) {
        // Shared values are set while the work runs. Work that failed leaves nothing behind.
        if (state && before) {
          state.shared = before.shared;
          state.isChanged = before.isChanged;
        }
        throw error;
      } finally {
        if (!prevJob) run.jobs.delete(work.id);
        if (run.stateJob === work) {
          run.stateJob = prevStateJob && run.jobs.has(prevStateJob.id) ? prevStateJob : undefined;
        }
      }
    };
    if (workInput.kind === "screen") return run.process ? run.process.draw(go) : go();
    if (workInput.kind === "other" || options?.bypassQueue || starter) return go();
    return this.enqueue(run, go);
  }

  private static takeState(
    state: State,
    result: { s?: unknown; sh?: Record<string, unknown> },
  ): void {
    const hasS = "s" in result;
    const hasSh = result.sh && Object.keys(result.sh).length > 0;
    if (!hasS && !hasSh) return;
    const nextValue = hasS
      ? result.s === null
        ? undefined
        : (result.s as JsonValue)
      : state.value;
    const nextShared = hasSh
      ? { ...(state.shared ?? {}), ...(result.sh as Record<string, JsonValue>) }
      : state.shared;
    const packed = packNodeState({ value: nextValue, shared: nextShared });
    if (JSON.stringify(packed).length > MAX_STATE) {
      throw new AddonError("LIMIT", "The addon's state for a message is larger than 256 KB");
    }
    state.value = nextValue;
    if (nextShared) state.shared = nextShared;
    state.isChanged = true;
  }

  /** Enabled story addons in the user's order, started when needed. One that fails is left out. */
  private async active(chatId?: string): Promise<RunningAddon[]> {
    if (!this.sandbox) return [];
    const { addonOrder } = await readSettings(this.store);
    const rows = await this.rows("isEnabled = 1");
    const paused = await this.pausedMap(rows);
    const disabledInChat = chatId
      ? new Set(
          (
            await this.store.all<{ addonId: string }>(
              "SELECT addonId FROM chat_addons WHERE chatId = ? AND isEnabled = 0",
              [chatId],
            )
          ).map((r) => r.addonId),
        )
      : new Set<string>();
    const at = (id: string) => {
      const index = addonOrder.indexOf(id);
      return index < 0 ? addonOrder.length : index;
    };
    rows.sort((a, b) => at(a.id) - at(b.id));
    const eligible = rows.filter((row) => {
      if (paused.has(row.id)) return false;
      if (chatId && disabledInChat.has(row.id)) return false;
      const raw = JSON.parse(row.manifestJson) as { worksIn?: unknown };
      if (!Array.isArray(raw.worksIn) || !raw.worksIn.includes("story")) return false;
      return true;
    });
    const runs = await Promise.all(
      eligible.map((row) => this.ready(row.id).catch(() => undefined)),
    );
    return runs.filter((run): run is RunningAddon => run?.registered !== undefined);
  }

  private async memoryAddon(runs: readonly RunningAddon[]): Promise<RunningAddon | undefined> {
    const { addonSlots } = await readSettings(this.store);
    return runs.find((run) => run.id === addonSlots.memory && run.registered?.memory);
  }

  beginTurn(chatId: string, turnId: string, signal: AbortSignal): AddonTurn {
    const states = new Map<string, State>();
    this.activeTurnStates.set(chatId, states);
    let runs: Promise<RunningAddon[]> | undefined;
    const active = () => {
      runs ??= this.active(chatId);
      return runs;
    };
    const stateOf = async (run: RunningAddon, leafId: string | null) => {
      const known = states.get(run.id);
      if (known) return known;
      const state = await this.stateAt(run, chatId, leafId);
      states.set(run.id, state);
      return state;
    };
    /** A failed addon is skipped, and the user is told. The reply goes on. */
    const skip = (run: RunningAddon, error: unknown) => {
      if (signal.aborted) throw signal.reason;
      // A crash or missed time limit has already been reported.
      if (run.process?.isDead) return;
      this.events.emit("notice", {
        chatId,
        addonId: run.id,
        code: "ADDON_SKIPPED",
        details: {
          name: run.manifest.name,
          message: error instanceof Error ? error.message.slice(0, 500) : String(error),
        },
      });
    };

    let liveRunsCache: RunningAddon[] | undefined;
    const cleanup = () => {
      if (this.activeTurnStates.get(chatId) === states) {
        this.activeTurnStates.delete(chatId);
      }
    };
    let liveSeq = 0;

    return {
      changeMessage: async ({ story, userText }) => {
        let currentText = userText;
        for (const run of await active()) {
          if (!run.registered?.change.message) continue;
          try {
            const state = await stateOf(run, story.leafId);
            const wire = await this.wire(run, story, {
              messageId: null,
              speakerId: null,
              state,
              writable: true,
            });
            const answer = await this.perform(
              run,
              { kind: "change", chatId, turnId, state },
              "changeMessage",
              { text: currentText, story: wire },
              LIMIT.changeMessage,
              signal,
            );
            const given = ChangeMessageSchema.parse(answer.r ?? {});
            Addons.takeState(state, answer);
            if (given.cancel !== undefined) {
              return { text: currentText, cancel: `${run.manifest.name}: ${given.cancel}` };
            }
            if (given.text !== undefined) currentText = given.text;
          } catch (error) {
            skip(run, error);
          }
        }
        return { text: currentText };
      },

      changeSpeaker: async ({ story, speakerId }) => {
        const result: { speakerId?: string } = {};
        let currentSpeaker: string | null = speakerId ?? null;
        for (const run of await active()) {
          if (!run.registered?.change.speaker) continue;
          try {
            const state = await stateOf(run, story.leafId);
            const wire = await this.wire(run, story, {
              messageId: null,
              speakerId: currentSpeaker,
              state,
              writable: true,
            });
            const answer = await this.perform(
              run,
              { kind: "change", chatId, turnId, state },
              "changeSpeaker",
              { speakerId: currentSpeaker, story: wire },
              LIMIT.changeSpeaker,
              signal,
            );
            Addons.takeState(state, answer);
            if (typeof answer.r === "string" && answer.r) {
              currentSpeaker = answer.r;
              result.speakerId = answer.r;
            }
          } catch (error) {
            skip(run, error);
          }
        }
        return result;
      },

      layerPreset: async ({ story, speakerId, preset, values, expandMacro, isPreview }) => {
        const all = await active();
        liveRunsCache = all;
        const disabled = await this.disabledAddonIdsForPreset(preset.id);
        const entries: PresetAdditionEntry[] = [];
        for (const run of all) {
          if (disabled.has(run.id)) continue;
          const additions = run.registered?.presetAdditions ?? [];
          if (additions.length === 0) continue;
          const matching = additions.filter(
            (a) => !a.presets?.length || a.presets.includes(preset.id),
          );
          if (matching.length === 0) continue;
          for (const addition of matching) {
            let fillTexts: Record<string, string> | undefined;
            if (addition.hasFill) {
              try {
                const state = await stateOf(run, story.leafId);
                const ownPreview = applyPresetLayers(preset, [
                  { addonId: run.id, addonName: run.manifest.name, addition },
                ]);
                const resolvedAll = resolvePresetControlValues(ownPreview.preset, values);
                const fillValues: Record<string, PresetControlValues[string]> = {};
                for (const [k, v] of Object.entries(resolvedAll)) {
                  if (!k.includes("/")) fillValues[k] = v;
                }
                for (const [k, v] of Object.entries(resolvedAll)) {
                  if (k.startsWith(`${run.id}/`)) {
                    fillValues[k.slice(run.id.length + 1)] = v;
                  }
                }
                const answer = await this.perform(
                  run,
                  { kind: "inject", chatId, turnId },
                  "presetFill",
                  {
                    id: addition.id,
                    story: await this.wire(run, story, {
                      messageId: null,
                      speakerId,
                      state,
                      writable: false,
                    }),
                    values: fillValues,
                  },
                  LIMIT.inject,
                  signal,
                );
                if (isPlainRecord(answer.r)) {
                  fillTexts = {};
                  for (const [k, v] of Object.entries(answer.r)) {
                    if (typeof v === "string") fillTexts[k] = v;
                  }
                }
              } catch (error) {
                skip(run, error);
              }
            }
            entries.push({
              addonId: run.id,
              addonName: run.manifest.name,
              addition,
              ...(fillTexts && { fillTexts }),
              maxTokens: run.approval.limits.promptTokens,
            });
          }
        }
        const layered = applyPresetLayers(preset, entries, {
          forPrompt: true,
          expandMacro,
          controlValues: values,
          totalTokenBudget: ALL_PROMPT_TOKENS,
          countTokens: estimateTokens,
        });
        if (!isPreview && layered.notices.some((n) => n.kind === "tokenLimit")) {
          this.events.emit("notice", { chatId, code: "ADDON_TEXT_LEFT_OUT" });
        }
        return layered;
      },

      inject: async ({ story, speakerId, isPreview, usedPresetTokens, totalPresetTokens }) => {
        const all = await active();
        liveRunsCache = all;
        const memory = await this.memoryAddon(all);
        const given = await Promise.all(
          all.map(async (run): Promise<Injection[]> => {
            const isMemory = run === memory;
            if (!run.registered?.inject && !isMemory) return [];
            try {
              const state = await stateOf(run, story.leafId);
              const found: Injection["injection"][] = [];
              for (const method of ["inject", "recall"] as const) {
                if (method === "inject" ? !run.registered?.inject : !isMemory) continue;
                const answer = await this.perform(
                  run,
                  { kind: "inject", chatId, turnId },
                  method,
                  {
                    story: await this.wire(run, story, {
                      messageId: null,
                      speakerId,
                      state,
                      writable: false,
                      ...(method === "recall" && { mayRead: true }),
                    }),
                    isPreview,
                  },
                  LIMIT.inject,
                  signal,
                );
                found.push(...InjectionsSchema.parse(answer.r ?? []));
              }
              const used = usedPresetTokens?.get(run.id) ?? 0;
              return this.fitPrompt(
                run,
                found,
                Math.max(0, run.approval.limits.promptTokens - used),
              );
            } catch (error) {
              skip(run, error);
              return [];
            }
          }),
        );
        const sorted = given
          .flat()
          .sort((a, b) => (b.injection.priority ?? 0) - (a.injection.priority ?? 0));
        const budget = Math.max(0, ALL_PROMPT_TOKENS - (totalPresetTokens ?? 0));
        const kept = keepWithin(sorted, budget);
        if (kept.length < sorted.length && !isPreview) {
          this.events.emit("notice", { chatId, code: "ADDON_TEXT_LEFT_OUT" });
        }
        return kept;
      },

      tools: async ({ story, speakerId, onProgress }) => {
        const found: TurnTool[] = [];
        const isTaken = (name: string) => found.some((t) => t.tool.name === name);
        const all = await active();
        liveRunsCache = all;
        for (const run of all) {
          const tools = run.registered?.tools ?? [];
          if (tools.length === 0) continue;
          try {
            const state = await stateOf(run, story.leafId);
            const wire = (writable: boolean) =>
              this.wire(run, story, { messageId: null, speakerId, state, writable });
            let on = tools.map((tool) => tool.name);
            if (tools.some((tool) => tool.hasCheck)) {
              const answer = await this.perform(
                run,
                { kind: "inject", chatId, turnId },
                "enabledTools",
                { story: await wire(false) },
                LIMIT.inject,
                signal,
              );
              on = Array.isArray(answer.r) ? answer.r.map(String) : [];
            }
            for (const tool of tools.filter((t) => on.includes(t.name))) {
              const listed = run.manifest.tools.find((t) => t.name === tool.name);
              if (!listed) continue;
              const aiToolName = nameOfTool(run.id, tool.name, isTaken);
              const isHidden = tool.display === "hidden";
              const hasCustomDisplay = tool.display === "custom";
              found.push({
                addonId: run.id,
                ownName: tool.name,
                label: listed.label,
                isHidden,
                othersMayChange: Boolean(tool.othersMayChange),
                tool: {
                  name: aiToolName,
                  label: listed.label,
                  description: listed.description,
                  parameters: tool.parameters,
                  executionMode: "sequential",
                  execute: async (callId, args, stop) => {
                    const callObj: ToolCall = {
                      id: callId,
                      addonId: run.id,
                      tool: tool.name,
                      args: (args ?? {}) as JsonObject,
                      status: "running",
                      isHidden,
                    };
                    if (onProgress) this.activeToolProgress.set(callId, onProgress);
                    const stateBackup = {
                      value: state.value,
                      shared: state.shared ? { ...state.shared } : undefined,
                      isChanged: state.isChanged,
                    };
                    let answer: { r: unknown; s?: unknown; sh?: Record<string, unknown> };
                    try {
                      answer = await this.perform(
                        run,
                        { kind: "tool", chatId, turnId, state },
                        "tool",
                        { name: tool.name, args, call: callObj, story: await wire(true) },
                        LIMIT.tool,
                        stop ?? signal,
                        { maxTotal: LIMIT.toolTotal },
                      );
                    } catch (err) {
                      state.value = stateBackup.value;
                      state.shared = stateBackup.shared;
                      state.isChanged = stateBackup.isChanged;
                      throw err;
                    } finally {
                      this.activeToolProgress.delete(callId);
                    }
                    const result = ToolResultSchema.parse(answer.r);
                    if (result.isError) {
                      state.value = stateBackup.value;
                      state.shared = stateBackup.shared;
                      state.isChanged = stateBackup.isChanged;
                    } else {
                      Addons.takeState(state, answer);
                    }
                    let savedView: View | undefined;
                    if (hasCustomDisplay && !result.laterId) {
                      const finishedCall: ToolCall = {
                        ...callObj,
                        status: result.isError ? "failed" : "done",
                        result: {
                          text: result.text,
                          ...(result.data !== undefined && { data: result.data }),
                          ...(result.pictures && { pictures: result.pictures }),
                        },
                      };
                      const rendered = await this.toolDisplay({
                        addonId: run.id,
                        toolName: tool.name,
                        call: finishedCall,
                      }).catch(() => null);
                      if (rendered && !viewHasFrame(rendered)) savedView = rendered;
                    }
                    return {
                      content: [{ type: "text", text: result.text }],
                      details: {
                        ...(result.data !== undefined && { data: result.data }),
                        ...(result.pictures && { pictures: result.pictures }),
                        ...(savedView && { view: savedView }),
                        ...(result.laterId && { laterId: result.laterId }),
                      },
                      isError: result.isError ?? false,
                    };
                  },
                } as TurnTool["tool"],
              });
            }
          } catch (error) {
            skip(run, error);
          }
        }
        // `change.tools`: one addon after another in user's order; enforces `othersMayChange`.
        let list = found;
        for (const run of all) {
          if (!run.registered?.change.tools || list.length === 0) continue;
          try {
            const state = await stateOf(run, story.leafId);
            const wireStory = await this.wire(run, story, {
              messageId: null,
              speakerId,
              state,
              writable: false,
            });
            const summary = list.map((t) => ({
              addonId: t.addonId,
              name: t.tool.name,
              description: t.tool.description,
            }));
            const answer = await this.perform(
              run,
              { kind: "change", chatId, turnId },
              "changeTools",
              { tools: summary, story: wireStory },
              LIMIT.changeTools,
              signal,
            );
            const editsList = ChangeToolsSchema.parse(answer.r ?? []);
            for (const edits of editsList) {
              if (edits.remove?.length) {
                const toRemove = new Set(edits.remove);
                list = list.filter((t) => {
                  if (!toRemove.has(t.tool.name)) return true;
                  return t.addonId !== run.id && !t.othersMayChange;
                });
              }
              if (edits.describe) {
                for (const [toolName, desc] of Object.entries(edits.describe)) {
                  const target = list.find((t) => t.tool.name === toolName);
                  if (!target) continue;
                  if (target.addonId !== run.id && !target.othersMayChange) continue;
                  target.tool = { ...target.tool, description: desc };
                }
              }
            }
          } catch (error) {
            skip(run, error);
          }
        }
        return list;
      },

      changePrompt: async ({ parts: initialParts, story, isPreview }) => {
        const all = await active();
        liveRunsCache = all;
        let parts = initialParts.map((p) => ({ ...p }));
        const removedParts: RemovedPromptPart[] = [];
        const applyEdits = (run: RunningAddon, edits: PromptEdits) => {
          const actor = { addonId: run.id, name: run.manifest.name };
          if (edits.replace) {
            for (const [targetId, newText] of Object.entries(edits.replace)) {
              const target = parts.find((p) => p.id === targetId);
              if (!target) continue;
              if (target.ownerAddonId && target.ownerAddonId !== run.id) continue;
              target.text = newText;
              target.tokens = estimateTokens(newText) + 4;
              target.wasEdited = true;
              target.editedBy = [...(target.editedBy ?? []), actor];
            }
          }
          if (edits.remove?.length) {
            const toRemove = new Set(edits.remove);
            parts = parts.filter((p) => {
              if (!toRemove.has(p.id)) return true;
              if (p.ownerAddonId && p.ownerAddonId !== run.id) return true;
              removedParts.push({
                id: p.id,
                source: p.source,
                role: p.role,
                text: p.text,
                removedBy: actor,
              });
              return false;
            });
          }
          if (edits.add?.length) {
            for (const entry of edits.add) {
              if (!entry.text.trim()) continue;
              liveSeq += 1;
              const added: PromptPart = {
                id: `addon:${run.id}:prompt:${liveSeq}`,
                kind: "addons",
                role: entry.role ?? "system",
                text: entry.text,
                source: `addon:${run.id}:prompt`,
                pictures: [],
                tokens: estimateTokens(entry.text) + 4,
                ownerAddonId: run.id,
                addedBy: actor,
              };
              if (entry.before) {
                const idx = parts.findIndex((p) => p.id === entry.before);
                if (idx >= 0) {
                  parts.splice(idx, 0, added);
                  continue;
                }
              }
              if (entry.after) {
                const idx = parts.findIndex((p) => p.id === entry.after);
                if (idx >= 0) {
                  parts.splice(idx + 1, 0, added);
                  continue;
                }
              }
              parts.push(added);
            }
          }
        };

        for (const run of all) {
          if (!run.registered?.change.prompt) continue;
          try {
            const state = await stateOf(run, story.leafId);
            const sdkParts: SdkPromptPart[] = parts.map((p) => ({
              id: p.id,
              source: p.source,
              role: p.role,
              text: p.text,
            }));
            const wireStory = await this.wire(run, story, {
              messageId: null,
              speakerId: null,
              state,
              writable: false,
            });
            const answer = await this.perform(
              run,
              { kind: "change", chatId, turnId },
              "changePrompt",
              { parts: sdkParts, story: wireStory, isPreview },
              LIMIT.changePrompt,
              signal,
            );
            const editsList = ChangePromptSchema.parse(answer.r ?? []);
            for (const edits of editsList) applyEdits(run, edits);
          } catch (error) {
            skip(run, error);
          }
        }
        return { parts, removedParts };
      },

      hasLiveText: () =>
        (liveRunsCache ?? []).some((run) => Boolean(run.registered?.change.liveText)),

      liveText: async (text) => {
        const all = liveRunsCache ?? (await active());
        let current = text;
        for (const run of all) {
          if (!run.registered?.change.liveText) continue;
          const callStop = new AbortController();
          const timer = setTimeout(
            () => callStop.abort(new Error("liveText timeout")),
            LIMIT.changeLiveText,
          );
          const onTurnAbort = () => callStop.abort(signal.reason);
          signal.addEventListener("abort", onTurnAbort, { once: true });
          try {
            const answer = await this.perform(
              run,
              { kind: "change", chatId, turnId },
              "changeLiveText",
              { text: current },
              LIMIT.changeLiveText * 4,
              callStop.signal,
              { bypassQueue: true },
            );
            if (typeof answer.r === "string") current = answer.r;
          } catch {
            // Too slow or failed on liveText: skip this addon's transform for this chunk.
          } finally {
            clearTimeout(timer);
            signal.removeEventListener("abort", onTurnAbort);
          }
        }
        return current;
      },

      changeToolCall: async ({ call, ownerAddonId, othersMayChange, story }) => {
        let currentCall = call;
        let args: JsonObject | undefined;
        for (const run of await active()) {
          if (!run.registered?.change.toolCall) continue;
          if (run.id !== ownerAddonId && !othersMayChange) continue;
          try {
            const state = await stateOf(run, story.leafId);
            const wireStory = await this.wire(run, story, {
              messageId: null,
              speakerId: null,
              state,
              writable: false,
            });
            const answer = await this.perform(
              run,
              { kind: "change", chatId, turnId },
              "changeToolCall",
              { call: currentCall, story: wireStory },
              LIMIT.changeToolCall,
              signal,
            );
            const given = ChangeToolCallSchema.parse(answer.r ?? {});
            if (given.cancel !== undefined) {
              return { cancel: `${run.manifest.name}: ${given.cancel}` };
            }
            if (given.args) {
              args = given.args as JsonObject;
              currentCall = { ...currentCall, args };
            }
          } catch (error) {
            skip(run, error);
          }
        }
        return args ? { args } : {};
      },

      changeToolResult: async ({ call, ownerAddonId, othersMayChange, story }) => {
        let currentCall = call;
        let text: string | undefined;
        let data: JsonValue | undefined;
        for (const run of await active()) {
          if (!run.registered?.change.toolResult) continue;
          if (run.id !== ownerAddonId && !othersMayChange) continue;
          try {
            const state = await stateOf(run, story.leafId);
            const wireStory = await this.wire(run, story, {
              messageId: null,
              speakerId: null,
              state,
              writable: false,
            });
            const answer = await this.perform(
              run,
              { kind: "change", chatId, turnId },
              "changeToolResult",
              { call: currentCall, story: wireStory },
              LIMIT.changeToolResult,
              signal,
            );
            const given = ChangeToolResultSchema.parse(answer.r ?? {});
            if (given.text !== undefined) text = given.text;
            if (given.data !== undefined) data = given.data as JsonValue;
            if (given.text !== undefined || given.data !== undefined) {
              currentCall = {
                ...currentCall,
                ...(currentCall.result && {
                  result: {
                    ...currentCall.result,
                    ...(text !== undefined && { text }),
                    ...(data !== undefined && { data }),
                  },
                }),
              };
            }
          } catch (error) {
            skip(run, error);
          }
        }
        return { ...(text !== undefined && { text }), ...(data !== undefined && { data }) };
      },

      reRenderToolDisplay: async ({ addonId, toolName, call }) => {
        const run = this.running.get(addonId);
        const toolReg = run?.registered?.tools.find((t) => t.name === toolName);
        if (!run || toolReg?.display !== "custom") return undefined;
        const rendered = await this.toolDisplay({ addonId, toolName, call }).catch(() => null);
        return rendered && !viewHasFrame(rendered) ? rendered : undefined;
      },

      changeReply: async ({ parts: inputParts, story }) => {
        const all = await active();
        const editors = all.filter((run) => Boolean(run.registered?.change.reply));
        if (editors.length === 0) return { parts: inputParts, changed: false };
        const textIndices: number[] = [];
        inputParts.forEach((p, idx) => {
          if (p.type === "text") textIndices.push(idx);
        });
        if (textIndices.length === 0) return { parts: inputParts, changed: false };
        const parts = inputParts.map((p) => ({ ...p }));
        let changed = false;
        const count = textIndices.length;
        for (let pieceIdx = 0; pieceIdx < count; pieceIdx += 1) {
          const partIndex = textIndices[pieceIdx] as number;
          const part = parts[partIndex] as Extract<MessagePart, { type: "text" }>;
          let current = part.text;
          for (const run of editors) {
            try {
              const state = await stateOf(run, story.leafId);
              const wireStory = await this.wire(run, story, {
                messageId: null,
                speakerId: null,
                state,
                writable: false,
              });
              const answer = await this.perform(
                run,
                { kind: "change", chatId, turnId },
                "changeReply",
                { text: current, story: wireStory, piece: { index: pieceIdx, count } },
                LIMIT.changeReply,
                signal,
              );
              if (typeof answer.r === "string" && answer.r !== current) {
                current = answer.r;
              }
            } catch (error) {
              skip(run, error);
            }
          }
          if (current !== part.text) {
            changed = true;
            const { signature: _dropped, ...rest } = part;
            parts[partIndex] = { ...rest, text: current };
          }
        }
        return { parts, changed };
      },

      stateStatements: (messageId) =>
        [...states].flatMap(([addonId, state]) => {
          const run = this.running.get(addonId);
          if (!state.isChanged || !run) return [];
          state.isChanged = false;
          return [
            nodeStateStatement(
              this.store,
              chatId,
              messageId,
              addonId,
              packNodeState(state),
              run.manifest.stateVersion,
            ),
          ];
        }),

      cleanup,

      postTurn: async ({ messageId, signal: skipped }) => {
        try {
          const all = await active();
          const memory = await this.memoryAddon(all);
          const busy = all.filter(
            (run) =>
              run.registered?.change.afterReply ||
              (run === memory && run.registered?.memory?.learns),
          );
          for (const run of all) if (states.has(run.id)) this.refresh(run);
          if (busy.length === 0) return;
          const story = await loadStory(this.store, chatId, messageId);
          for (const run of busy) {
            if (skipped.aborted) return;
            const methods = [
              ...(run.registered?.change.afterReply ? ["afterReply"] : []),
              ...(run === memory && run.registered?.memory?.learns ? ["learn"] : []),
            ];
            for (const method of methods) {
              try {
                const state = await this.stateAt(run, chatId, messageId);
                const loaded = packedText(state);
                const answer = await this.perform(
                  run,
                  { kind: "afterReply", chatId, turnId, state },
                  method,
                  {
                    story: await this.wire(run, story, {
                      messageId,
                      speakerId: story.messages.at(-1)?.participantId ?? null,
                      state,
                      writable: true,
                      ...(method === "learn" && { mayRead: true }),
                    }),
                  },
                  LIMIT.afterReply,
                  skipped,
                );
                Addons.takeState(state, answer);
                if (!state.isChanged) continue;
                // The press that asked for this reply may have saved in the meantime.
                if (packedText(await this.stateAt(run, chatId, messageId)) !== loaded) {
                  throw new AddonError("CONFLICT", "Its data changed while it was working");
                }
                await this.saveState(run, chatId, messageId, state);
              } catch (error) {
                if (skipped.aborted) return;
                skip(run, error);
              }
            }
          }
        } finally {
          cleanup();
        }
      },
    };
  }

  /** Whole texts, most important first, until the addon's share is used up. */
  private fitPrompt(
    run: RunningAddon,
    given: Injection["injection"][],
    limit = run.approval.limits.promptTokens,
  ): Injection[] {
    const fitting = given
      .filter(
        (i) => i.content.trim() && estimateTokens(i.content) <= (i.maxTokens ?? Number.MAX_VALUE),
      )
      .map((injection) => ({ addonId: run.id, injection }))
      .sort((a, b) => (b.injection.priority ?? 0) - (a.injection.priority ?? 0));
    return keepWithin(fitting, limit);
  }

  // Presets layering & per-preset switches

  private async disabledAddonIdsForPreset(presetId: string): Promise<Set<string>> {
    const rows = await this.store.all<{ addonId: string }>(
      "SELECT addonId FROM preset_addons WHERE presetId = ? AND isEnabled = 0",
      [presetId],
    );
    return new Set(rows.map((r) => r.addonId));
  }

  async setPresetAddonEnabled(input: {
    presetId: string;
    addonId: string;
    enabled: boolean;
  }): Promise<void> {
    const exists = await this.store.one("SELECT 1 FROM presets WHERE id = ?", [input.presetId]);
    if (!exists) throw new EngineError("NOT_FOUND", "The preset doesn't exist");
    await this.store.batch([
      {
        sql: `INSERT INTO preset_addons (presetId, addonId, isEnabled, updatedAt)
              VALUES (?, ?, ?, ?)
              ON CONFLICT (presetId, addonId) DO UPDATE SET isEnabled = excluded.isEnabled, updatedAt = excluded.updatedAt`,
        params: [input.presetId, input.addonId, input.enabled ? 1 : 0, this.store.now()],
      },
    ]);
    this.events.changed("presets", input.presetId);
  }

  async layeredPresetForScreen(input: { presetId?: string; chatId?: string }): Promise<{
    id: string;
    isBuiltIn: boolean;
    rawPreset: PresetV1;
    defaults: Record<string, PresetControlValues[string]>;
    layered: LayeredPresetResult;
    switches: { addonId: string; addonName: string; isEnabled: boolean }[];
  }> {
    const settings = await readSettings(this.store);
    let preset: PresetV1;
    let id: string;
    let isBuiltIn = false;
    let defaults: Record<string, PresetControlValues[string]> = {};
    if (input.presetId) {
      const loaded = await this.library.preset(input.presetId);
      preset = loaded.preset;
      id = loaded.id;
      isBuiltIn = loaded.isBuiltIn;
      defaults = loaded.defaults as Record<string, PresetControlValues[string]>;
    } else if (input.chatId) {
      const chat = await readChat(this.store, input.chatId);
      const found = await presetFor(this.store, chat, settings);
      preset = found.preset;
      id = found.id ?? found.preset.id;
      defaults = found.values as Record<string, PresetControlValues[string]>;
      const row = await this.store.one<{ isBuiltIn: number }>(
        "SELECT isBuiltIn FROM presets WHERE id = ?",
        [id],
      );
      isBuiltIn = row?.isBuiltIn === 1;
    } else {
      const wantedId = settings.defaultPresetId ?? HEARTHSIDE_DEFAULT_PRESET.id;
      const loaded = await this.library.preset(wantedId).catch(() => null);
      if (loaded) {
        preset = loaded.preset;
        id = loaded.id;
        isBuiltIn = loaded.isBuiltIn;
        defaults = loaded.defaults as Record<string, PresetControlValues[string]>;
      } else {
        preset = HEARTHSIDE_DEFAULT_PRESET;
        id = preset.id;
        isBuiltIn = true;
      }
    }

    const runs = await this.active(input.chatId);
    const disabled = await this.disabledAddonIdsForPreset(id);
    const switches: { addonId: string; addonName: string; isEnabled: boolean }[] = [];
    const entries: PresetAdditionEntry[] = [];
    for (const run of runs) {
      const matching = (run.registered?.presetAdditions ?? []).filter(
        (a) => !a.presets?.length || a.presets.includes(preset.id),
      );
      if (matching.length === 0) continue;
      const isEnabled = !disabled.has(run.id);
      switches.push({ addonId: run.id, addonName: run.manifest.name, isEnabled });
      if (!isEnabled) continue;
      for (const addition of matching) {
        entries.push({ addonId: run.id, addonName: run.manifest.name, addition });
      }
    }
    const layered = applyPresetLayers(preset, entries, { forPrompt: false });
    return { id, isBuiltIn, rawPreset: preset, defaults, layered, switches };
  }

  async currentPresetForStory(chatId: string): Promise<{
    preset: PresetV1;
    values: Record<string, PresetControlValues[string]>;
  }> {
    const chat = await readChat(this.store, chatId);
    const settings = await readSettings(this.store);
    const { preset, values } = await presetFor(this.store, chat, settings);
    const runs = await this.active(chatId);
    const disabled = await this.disabledAddonIdsForPreset(preset.id);
    const entries: PresetAdditionEntry[] = [];
    for (const run of runs) {
      if (disabled.has(run.id)) continue;
      for (const addition of run.registered?.presetAdditions ?? []) {
        if (addition.presets?.length && !addition.presets.includes(preset.id)) continue;
        entries.push({ addonId: run.id, addonName: run.manifest.name, addition });
      }
    }
    const layered = applyPresetLayers(preset, entries, { forPrompt: false });
    return {
      preset: layered.preset,
      values: resolvePresetControlValues(layered.preset, values),
    };
  }

  private async saveState(
    run: RunningAddon,
    chatId: string,
    messageId: string | null,
    state: State,
  ): Promise<void> {
    if (messageId) {
      const row = await this.store.one(
        "SELECT 1 FROM messages WHERE id = ? AND chatId = ? AND isDeleted = 0",
        [messageId, chatId],
      );
      if (!row) return;
    }
    await this.store.batch([
      nodeStateStatement(
        this.store,
        chatId,
        messageId,
        run.id,
        packNodeState(state),
        run.manifest.stateVersion,
      ),
    ]);
    this.refresh(run);
  }

  // The screens

  private async get(id: string): Promise<RunningAddon> {
    const row = await this.row(id);
    if (!row.isEnabled) throw new EngineError("ADDON_FAILED", `${row.name} is turned off`);
    try {
      return await this.ready(row.id);
    } catch (error) {
      if (error instanceof EngineError) throw error;
      throw new EngineError("ADDON_FAILED", `${row.name} couldn't start`, { cause: error });
    }
  }

  private fail(run: RunningAddon, error: unknown): EngineError {
    if (error instanceof EngineError) return error;
    const why = error instanceof Error ? error.message : String(error);
    return new EngineError("ADDON_FAILED", `${run.manifest.name}: ${why.slice(0, 500)}`, {
      details: { addonId: run.id, name: run.manifest.name },
      cause: error,
    });
  }

  /**
   * Something the user pressed, or a drawing. State changes are saved at the message a part belongs
   * to, or at the newest one, and never while a reply is being written.
   */
  private async inStory(
    run: RunningAddon,
    input: { chatId: string | null; messageId?: string | null },
    work: Work["kind"],
    method: string,
    args: Record<string, unknown>,
    limitOverride?: number,
  ): Promise<unknown> {
    const isPress = work === "press";
    const limit = limitOverride ?? (isPress ? LIMIT.press : LIMIT.screen);
    const go = async (release?: () => void): Promise<unknown> => {
      if (!input.chatId) {
        const { r } = await this.perform(
          run,
          { kind: work, chatId: null, ...(release && { release }) },
          method,
          { ...args, story: null },
          limit,
          undefined,
          { bypassQueue: true },
        );
        return r;
      }
      const { chatId } = input;
      const story = await loadStory(this.store, chatId, input.messageId ?? undefined);
      const at = input.messageId ?? story.leafId;
      const state = await this.stateAt(run, chatId, at);
      const job: Omit<Work, "id"> = {
        kind: work,
        chatId,
        ...(release && { release }),
        ...(isPress && { state }),
      };
      const loaded = isPress ? await this.newestState(run, chatId) : { leafId: null, state: "" };
      const answer = await this.perform(
        run,
        job,
        method,
        {
          ...args,
          story: await this.wire(run, story, {
            messageId: input.messageId ?? null,
            state,
            writable: isPress,
          }),
        },
        limit,
        undefined,
        { bypassQueue: true },
      );
      if (isPress && ("s" in answer || (answer.sh && Object.keys(answer.sh).length > 0))) {
        await this.savePress(run, { job, chatId, at, state, loaded }, answer);
      }
      return answer.r;
    };
    try {
      return await (work === "screen" ? go() : this.enqueue(run, go));
    } catch (error) {
      throw this.fail(run, error);
    }
  }

  private async newestState(run: RunningAddon, chatId: string): Promise<NewestState> {
    const { currentLeafId: leafId } = await StoryTree.load(this.store, chatId);
    return { leafId, state: packedText(await this.stateAt(run, chatId, leafId)) };
  }

  /** Saves what a press changed, unless the story or the addon's state went on without it. */
  private async savePress(
    run: RunningAddon,
    from: {
      job: Omit<Work, "id">;
      chatId: string;
      at: string | null;
      state: State;
      loaded: NewestState;
    },
    answer: { s?: unknown; sh?: Record<string, unknown> },
  ): Promise<void> {
    const { job, chatId, at, state, loaded } = from;
    const isOwnTurn = job.startedTurnIn === chatId;
    const live = isOwnTurn ? this.activeTurnStates.get(chatId)?.get(run.id) : undefined;
    if (!isOwnTurn) {
      if (this.turns.activeIn(chatId)) {
        throw new EngineError("BUSY", "Wait for the reply to finish, then try again");
      }
      const now = await loadStory(this.store, chatId);
      const path = now.tree.pathTo(now.leafId).map((row) => row.id);
      if (at !== null && !path.includes(at)) {
        throw new EngineError("NOT_FOUND", "The story moved on. Try again");
      }
    }
    // Other work of the addon can run while a press waits for the user or for the reply it started.
    const isStale = (await this.newestState(run, chatId)).state !== loaded.state;
    if (isStale || (live && packedText(live) !== loaded.state)) {
      throw new AddonError(
        "CONFLICT",
        isOwnTurn
          ? "The reply it started had already changed this addon's data"
          : "The story moved on. Try again",
      );
    }
    Addons.takeState(state, answer);
    // The reply began with the older state, and is saved last.
    if (live) Object.assign(live, state);
    await this.saveState(run, chatId, at, state);
    if (!isOwnTurn || at !== loaded.leafId) return;
    const now = await this.newestState(run, chatId);
    if (now.state !== packedText(state)) await this.saveState(run, chatId, now.leafId, state);
  }

  async press(input: {
    addonId: string;
    buttonId: string;
    chatId: string;
    messageId?: string;
  }): Promise<void> {
    const run = await this.get(input.addonId);
    if (!run.manifest.worksIn.includes("story")) {
      throw new EngineError("ADDON_FAILED", `${run.manifest.name} doesn't run in stories`);
    }
    await this.inStory(run, input, "press", "button", { id: input.buttonId });
    this.refresh(run);
  }

  private view(run: RunningAddon, raw: unknown): View | null {
    if (raw === null || raw === undefined) return null;
    const parsed = ViewSchema.safeParse(raw);
    if (parsed.success) return parsed.data;
    const issue = parsed.error.issues[0];
    throw this.fail(
      run,
      new Error(`It drew something wrong: ${issue?.path.join(".")} ${issue?.message}`),
    );
  }

  private async partInfo(
    run: RunningAddon,
    chatId: string,
    messageId?: string,
    callId?: string,
  ): Promise<PartInfo> {
    const info: { message?: Message; call?: ToolCall } = {};
    if (!messageId) return info;
    const canRead = run.approval.permissions.includes("story.read");
    const row = await this.store.one<{
      id: string;
      parentMessageId: string | null;
      participantId: string | null;
      role: "user" | "assistant" | "system";
      status: "streaming" | "complete" | "stopped" | "failed";
      partsJson: string;
      errorJson: string | null;
      connectionId: string | null;
      modelId: string | null;
      createdAt: number;
      updatedAt: number;
    }>(
      `SELECT id, parentMessageId, participantId, role, status, partsJson, errorJson, connectionId,
              modelId, createdAt, updatedAt
       FROM messages WHERE id = ? AND chatId = ? AND isDeleted = 0`,
      [messageId, chatId],
    );
    if (!row) return info;
    const parts = JSON.parse(row.partsJson) as MessagePart[];
    if (canRead) {
      const siblings = await this.store.all<{ id: string }>(
        `SELECT id FROM messages WHERE chatId = ? AND parentMessageId IS ? AND isDeleted = 0 ORDER BY createdAt, id`,
        [chatId, row.parentMessageId],
      );
      const versionIds = siblings.map((s) => s.id);
      const versionIndex = Math.max(0, versionIds.indexOf(row.id));
      const stored: StoredMessage = {
        id: row.id,
        parentMessageId: row.parentMessageId,
        participantId: row.participantId,
        role: row.role,
        status: row.status,
        parts,
        error: row.errorJson ? JSON.parse(row.errorJson) : null,
        connectionId: row.connectionId,
        modelId: row.modelId,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        versionIndex,
        versionCount: Math.max(1, versionIds.length),
        versionIds,
      };
      const hasOrig = Boolean(
        await this.store.one("SELECT 1 FROM message_originals WHERE messageId = ?", [messageId]),
      );
      info.message = toSdkMessage(stored, chatId, hasOrig);
    }
    if (callId) {
      const part = parts.find(
        (p): p is Extract<MessagePart, { type: "tool_call" }> =>
          p.type === "tool_call" && p.id === callId,
      );
      if (part && (part.addonId === run.id || canRead)) {
        info.call = toSdkToolCall(part);
      }
    }
    return info;
  }

  async part(input: {
    addonId: string;
    partId: string;
    chatId: string;
    messageId?: string;
    callId?: string;
  }): Promise<View | null> {
    const run = await this.get(input.addonId);
    if (!run.manifest.worksIn.includes("story")) return null;
    if (!(await this.isEnabledInStory(run.id, input.chatId))) return null;
    const info = await this.partInfo(run, input.chatId, input.messageId, input.callId);
    return this.view(
      run,
      await this.inStory(run, input, "screen", "part", { id: input.partId, info }),
    );
  }

  async partAction(input: {
    addonId: string;
    partId: string;
    chatId: string;
    messageId?: string;
    callId?: string;
    action: Action;
  }): Promise<void> {
    const run = await this.get(input.addonId);
    if (!run.manifest.worksIn.includes("story")) {
      throw new EngineError("ADDON_FAILED", `${run.manifest.name} doesn't run in stories`);
    }
    if (!(await this.isEnabledInStory(run.id, input.chatId))) {
      throw new EngineError("NOT_FOUND", "The addon is turned off in this story");
    }
    const info = await this.partInfo(run, input.chatId, input.messageId, input.callId);
    await this.inStory(run, input, "press", "partAction", {
      id: input.partId,
      action: input.action,
      info,
    });
    this.refresh(run);
  }

  async marks(input: {
    addonId: string;
    markId: string;
    chatId: string;
    text: string;
  }): Promise<Mark[]> {
    const run = await this.get(input.addonId);
    if (!run.manifest.worksIn.includes("story")) return [];
    if (!(await this.isEnabledInStory(run.id, input.chatId))) return [];
    if (
      !run.approval.permissions.includes("chat.look") ||
      !run.approval.permissions.includes("story.read")
    ) {
      return [];
    }
    try {
      const { r } = await this.perform(
        run,
        { kind: "screen", chatId: input.chatId },
        "marks",
        { id: input.markId, text: input.text },
        LIMIT.screen,
      );
      if (!Array.isArray(r)) return [];
      const limit = input.text.length;
      const out: Mark[] = [];
      for (const item of r) {
        if (out.length >= 200) break;
        const parsed = MarkSchema.safeParse(item);
        if (!parsed.success) continue;
        const mark = parsed.data;
        if (mark.start >= 0 && mark.end > mark.start && mark.end <= limit) out.push(mark);
      }
      return out;
    } catch (error) {
      throw this.fail(run, error);
    }
  }

  async markAction(input: {
    addonId: string;
    markId: string;
    chatId: string;
    messageId: string;
    action: Action;
  }): Promise<void> {
    const run = await this.get(input.addonId);
    if (!run.manifest.worksIn.includes("story")) {
      throw new EngineError("ADDON_FAILED", `${run.manifest.name} doesn't run in stories`);
    }
    if (!(await this.isEnabledInStory(run.id, input.chatId))) {
      throw new EngineError("NOT_FOUND", "The addon is turned off in this story");
    }
    if (
      !run.approval.permissions.includes("chat.look") ||
      !run.approval.permissions.includes("story.read")
    ) {
      throw new EngineError("ADDON_FAILED", `${run.manifest.name} can't read or draw marks`);
    }
    const info = await this.partInfo(run, input.chatId, input.messageId);
    await this.inStory(run, input, "press", "markAction", {
      id: input.markId,
      action: input.action,
      info,
    });
    this.refresh(run);
  }

  async setStoryEnabled(input: {
    chatId: string;
    addonId: string;
    enabled: boolean;
  }): Promise<void> {
    await readChat(this.store, input.chatId);
    const key = `${input.addonId}:${input.chatId}`;
    if (input.enabled) this.storyDisabled.delete(key);
    else this.storyDisabled.add(key);
    const now = this.store.now();
    await this.store.batch([
      {
        sql: `INSERT INTO chat_addons (chatId, addonId, isEnabled, settingsJson, updatedAt)
              VALUES (?, ?, ?, '{}', ?)
              ON CONFLICT (chatId, addonId) DO UPDATE SET isEnabled = excluded.isEnabled, updatedAt = excluded.updatedAt`,
        params: [input.chatId, input.addonId, input.enabled ? 1 : 0, now],
      },
    ]);
    this.events.changed("addons", input.addonId);
    this.events.changed("chats", input.chatId);
  }

  async storyDraw(chatId: string): Promise<{
    disabledAddonIds: string[];
    styles: {
      addonId: string;
      name: string;
      css: string;
      fonts: { name: string; file: string }[];
    }[];
    takeover: {
      configuredAddonId: string | null;
      active: {
        addonId: string;
        name: string;
        frame: string;
        title: string;
        keepBox: boolean;
      } | null;
    };
  }> {
    const chat = await readChat(this.store, chatId);
    const settings = await readSettings(this.store);
    const disabledRows = await this.store.all<{ addonId: string }>(
      "SELECT addonId FROM chat_addons WHERE chatId = ? AND isEnabled = 0",
      [chatId],
    );
    const disabledSet = new Set(disabledRows.map((r) => r.addonId));
    const at = (id: string) => {
      const idx = settings.addonOrder.indexOf(id);
      return idx < 0 ? settings.addonOrder.length : idx;
    };
    const runs = [...this.running.values()].sort((a, b) => at(a.id) - at(b.id));
    const styles: {
      addonId: string;
      name: string;
      css: string;
      fonts: { name: string; file: string }[];
    }[] = [];
    for (const run of runs) {
      if (!run.process || run.process.isDead) continue;
      if (!run.manifest.worksIn.includes("story") || disabledSet.has(run.id)) continue;
      if (!run.approval.permissions.includes("chat.look")) continue;
      if (run.pkg.chatCss !== undefined || run.manifest.fonts.length > 0) {
        styles.push({
          addonId: run.id,
          name: run.manifest.name,
          css: run.pkg.chatCss ?? "",
          fonts: run.manifest.fonts,
        });
      }
    }
    const configuredAddonId =
      chat.takeoverAddonId !== null
        ? chat.takeoverAddonId || null
        : settings.takeoverAddonId || null;
    let active: {
      addonId: string;
      name: string;
      frame: string;
      title: string;
      keepBox: boolean;
    } | null = null;
    if (configuredAddonId) {
      const target = this.running.get(configuredAddonId);
      const takeover =
        target?.process && !target.process.isDead ? target.registered?.takeover : null;
      if (
        target &&
        takeover &&
        target.manifest.worksIn.includes("story") &&
        !disabledSet.has(target.id) &&
        target.approval.permissions.includes("chat.look") &&
        target.approval.permissions.includes("story.read")
      ) {
        active = { addonId: target.id, name: target.manifest.name, ...takeover };
      }
    }
    return {
      disabledAddonIds: [...disabledSet],
      styles,
      takeover: { configuredAddonId, active },
    };
  }

  async panel(input: {
    addonId: string;
    panelId: string;
    chatId: string | null;
    data?: JsonValue;
  }): Promise<View | null> {
    const run = await this.get(input.addonId);
    return this.view(
      run,
      await this.inStory(run, input, "screen", "panel", {
        id: input.panelId,
        data: input.data ?? null,
      }),
    );
  }

  async page(input: { addonId: string; pageId: string }): Promise<View | null> {
    const run = await this.get(input.addonId);
    return this.view(
      run,
      await this.inStory(run, { chatId: null }, "screen", "page", { id: input.pageId }),
    );
  }

  async pageAction(input: { addonId: string; pageId: string; action: Action }): Promise<void> {
    const run = await this.get(input.addonId);
    await this.inStory(
      run,
      { chatId: null },
      "page",
      "pageAction",
      { id: input.pageId, action: input.action },
      LIMIT.press,
    );
    this.refresh(run);
  }

  async storyAddons(chatId: string): Promise<
    {
      addonId: string;
      name: string;
      status: string;
      isEnabledInStory: boolean;
      takeover: { frame: string; title: string; keepBox: boolean } | null;
      fields: Setting[];
      values: Record<string, JsonValue>;
      generalValues: Record<string, JsonValue>;
      overriddenKeys: string[];
    }[]
  > {
    await readChat(this.store, chatId);
    const { addonOrder } = await readSettings(this.store);
    const rows = await this.rows("isEnabled = 1");
    const paused = await this.pausedMap(rows);
    const at = (id: string) => {
      const idx = addonOrder.indexOf(id);
      return idx < 0 ? addonOrder.length : idx;
    };
    rows.sort((a, b) => at(a.id) - at(b.id));
    const chatRows = await this.store.all<{
      addonId: string;
      isEnabled: number;
      settingsJson: string;
    }>("SELECT addonId, isEnabled, settingsJson FROM chat_addons WHERE chatId = ?", [chatId]);
    const chatMap = new Map(chatRows.map((r) => [r.addonId, r]));

    const out: {
      addonId: string;
      name: string;
      status: string;
      isEnabledInStory: boolean;
      takeover: { frame: string; title: string; keepBox: boolean } | null;
      fields: Setting[];
      values: Record<string, JsonValue>;
      generalValues: Record<string, JsonValue>;
      overriddenKeys: string[];
    }[] = [];

    for (const row of rows) {
      if (paused.has(row.id)) continue;
      const raw = JSON.parse(row.manifestJson) as unknown;
      if (isLegacyManifest(raw)) continue;
      const manifest = raw as Manifest;
      if (!manifest.worksIn.includes("story")) continue;
      const run = await this.ready(row.id).catch(() => undefined);
      const chatRow = chatMap.get(row.id);
      const isEnabledInStory = chatRow ? chatRow.isEnabled === 1 : true;
      const overrides = chatRow ? (JSON.parse(chatRow.settingsJson) as JsonObject) : {};
      const perStoryFields = (run?.registered?.fields ?? []).filter(
        (f): f is Setting => "perStory" in f && f.perStory === true,
      );
      const generalSaved = await this.readPrivate(row.id, "$settings");
      const generalValues: Record<string, JsonValue> = {};
      const values: Record<string, JsonValue> = {};
      for (const f of perStoryFields) {
        const gen = generalSaved[f.name] ?? ("value" in f ? f.value : undefined);
        if (gen !== undefined) generalValues[f.name] = gen;
        const val = overrides[f.name] ?? gen;
        if (val !== undefined) values[f.name] = val;
      }
      out.push({
        addonId: row.id,
        name: row.name,
        status: run?.registered ? "running" : "stopped",
        isEnabledInStory,
        takeover: run?.registered?.takeover ?? null,
        fields: perStoryFields,
        values,
        generalValues,
        overriddenKeys: Object.keys(overrides).filter((k) =>
          perStoryFields.some((f) => f.name === k),
        ),
      });
    }
    return out;
  }

  async saveStorySettings(input: {
    chatId: string;
    addonId: string;
    values: Record<string, JsonValue | null>;
  }): Promise<void> {
    await readChat(this.store, input.chatId);
    const run = await this.get(input.addonId);
    const perStoryFields = new Map(
      (run.registered?.fields ?? [])
        .filter((f): f is Setting => "perStory" in f && f.perStory === true)
        .map((f) => [f.name, f]),
    );
    const existing = await this.store.one<{ isEnabled: number; settingsJson: string }>(
      "SELECT isEnabled, settingsJson FROM chat_addons WHERE chatId = ? AND addonId = ?",
      [input.chatId, input.addonId],
    );
    const overrides: Record<string, JsonValue> = existing
      ? (JSON.parse(existing.settingsJson) as Record<string, JsonValue>)
      : {};
    for (const [keyName, value] of Object.entries(input.values)) {
      const field = perStoryFields.get(keyName);
      if (!field) continue;
      if (value === null || value === undefined) {
        delete overrides[keyName];
        continue;
      }
      const type = { number: "number", toggle: "boolean" }[field.kind as string] ?? "string";
      if (typeof value !== type) throw new EngineError("INVALID", `${field.label} isn't right`);
      overrides[keyName] = value;
    }
    const isEnabled = existing ? existing.isEnabled : 1;
    await this.store.batch([
      {
        sql: `INSERT INTO chat_addons (chatId, addonId, isEnabled, settingsJson, updatedAt)
              VALUES (?, ?, ?, ?, ?)
              ON CONFLICT (chatId, addonId) DO UPDATE SET settingsJson = excluded.settingsJson, updatedAt = excluded.updatedAt`,
        params: [
          input.chatId,
          input.addonId,
          isEnabled,
          JSON.stringify(overrides),
          this.store.now(),
        ],
      },
    ]);
    this.emitFeed("settings.changed", {}, { kind: "user" }, { onlyAddonId: run.id });
    this.refresh(run);
    this.events.changed("addons", run.id);
    this.events.changed("chats", input.chatId);
  }

  async panelAction(input: {
    addonId: string;
    panelId: string;
    chatId: string | null;
    action: Action;
  }): Promise<void> {
    const run = await this.get(input.addonId);
    const { panelId: id, action } = input;
    const win = this.windows.get(`${input.addonId}:${id}`);
    const ownerJob = win?.ownerJobId ? run.jobs.get(win.ownerJobId) : undefined;
    if (ownerJob) {
      // Presses inside a window opened by a waiting job belong to that job:
      // run immediately without deadlocking `run.queue` and share its live state.
      const chatId = ownerJob.chatId ?? input.chatId;
      if (!chatId) {
        await this.perform(
          run,
          { kind: "press", chatId: null, turnId: ownerJob.turnId },
          "panelAction",
          { id, action, story: null },
          LIMIT.press,
          ownerJob.signal,
          { bypassQueue: true },
        );
        this.refresh(run);
        return;
      }
      const story = await loadStory(this.store, chatId);
      const state = ownerJob.state ?? (await this.stateAt(run, chatId, story.leafId));
      const answer = await this.perform(
        run,
        { kind: "press", chatId, turnId: ownerJob.turnId, state },
        "panelAction",
        {
          id,
          action,
          story: await this.wire(run, story, { messageId: null, state, writable: true }),
        },
        LIMIT.press,
        ownerJob.signal,
        { bypassQueue: true, reuseJobId: ownerJob.id },
      );
      if ("s" in answer || (answer.sh && Object.keys(answer.sh).length > 0)) {
        Addons.takeState(state, answer);
        if (!ownerJob.state) {
          await this.saveState(run, chatId, story.leafId, state);
        }
      }
      this.refresh(run);
      return;
    }
    await this.inStory(run, input, "press", "panelAction", { id, action });
    this.refresh(run);
  }

  async toolDisplay(input: {
    addonId: string;
    toolName: string;
    call: ToolCall;
  }): Promise<View | null> {
    const run = await this.get(input.addonId);
    try {
      const { r } = await this.perform(
        run,
        { kind: "screen", chatId: null },
        "toolDisplay",
        { name: input.toolName, call: input.call },
        LIMIT.screen,
      );
      return this.view(run, r);
    } catch {
      return null;
    }
  }

  async toolAction(input: {
    addonId: string;
    toolName: string;
    chatId: string;
    messageId: string;
    call: ToolCall;
    action: Action;
  }): Promise<void> {
    const run = await this.get(input.addonId);
    if (!run.manifest.worksIn.includes("story")) {
      throw new EngineError("ADDON_FAILED", `${run.manifest.name} doesn't run in stories`);
    }
    if (!(await this.isEnabledInStory(run.id, input.chatId))) {
      throw new EngineError("NOT_FOUND", "The addon is turned off in this story");
    }
    await this.inStory(
      run,
      { chatId: input.chatId, messageId: input.messageId },
      "press",
      "toolAction",
      {
        name: input.toolName,
        call: input.call,
        action: input.action,
      },
    );
    this.refresh(run);
  }

  async messageAction(input: {
    addonId: string;
    chatId: string;
    messageId: string;
    action: Action;
  }): Promise<void> {
    const run = await this.get(input.addonId);
    if (!run.manifest.worksIn.includes("story")) {
      throw new EngineError("ADDON_FAILED", `${run.manifest.name} doesn't run in stories`);
    }
    if (!(await this.isEnabledInStory(run.id, input.chatId))) {
      throw new EngineError("NOT_FOUND", "The addon is turned off in this story");
    }
    await this.inStory(
      run,
      { chatId: input.chatId, messageId: input.messageId },
      "press",
      "messageAction",
      { action: input.action },
    );
    this.refresh(run);
  }

  // story.run & shared

  async runInStory(
    run: RunningAddon,
    chatId: string,
    runId: string,
    callerJob?: Work,
  ): Promise<unknown> {
    const go = async (release?: () => void): Promise<unknown> => {
      const story = await loadStory(this.store, chatId);
      const at = story.leafId;
      const state = await this.stateAt(run, chatId, at);
      const loaded = await this.newestState(run, chatId);
      const job: Omit<Work, "id"> = {
        kind: "storyRun",
        chatId,
        state,
        ...(release ? { release } : callerJob && { parent: callerJob }),
      };
      const answer = await this.perform(
        run,
        job,
        "storyRun",
        {
          runId,
          story: await this.wire(run, story, { messageId: null, state, writable: true }),
        },
        LIMIT.press,
        undefined,
        { bypassQueue: true },
      );
      if ("s" in answer || (answer.sh && Object.keys(answer.sh).length > 0)) {
        await this.savePress(run, { job, chatId, at, state, loaded }, answer);
      }
      return answer.r;
    };
    return callerJob !== undefined && callerJob === run.stateJob ? go() : this.enqueue(run, go);
  }

  private handleSharedSet(
    run: RunningAddon,
    message: { job?: string; name: string; value?: unknown; hasStory: boolean },
  ): void {
    const val = (message.value ?? null) as JsonValue;
    if (!message.hasStory) {
      run.sharedGlobal.set(message.name, val);
    } else {
      const job = message.job ? run.jobs.get(message.job) : run.stateJob;
      if (job?.state) {
        job.state.shared = { ...(job.state.shared ?? {}), [message.name]: val };
        job.state.isChanged = true;
      }
    }
    this.emitFeed(
      "shared.changed",
      { addonId: run.id, name: message.name },
      { kind: "addon", addonId: run.id },
    );
  }

  private checkRequires(
    run: RunningAddon,
    targetId: string,
  ): { isSelf: boolean; optional: boolean } {
    if (targetId === run.id) return { isSelf: true, optional: false };
    const req = run.manifest.requires.find((r) => r.id === targetId);
    if (!req) {
      throw new AddonError(
        "PERMISSION_DENIED",
        `${run.manifest.name} doesn't list ${targetId} in requires`,
      );
    }
    return { isSelf: false, optional: Boolean(req.optional) };
  }

  async sharedGet(
    run: RunningAddon,
    targetId: string,
    keyName: string,
    chatId: string | null,
  ): Promise<JsonValue | undefined> {
    const req = this.checkRequires(run, targetId);
    const target = this.running.get(targetId);
    if (!target) {
      if (req.optional) return undefined;
      throw new AddonError("NOT_FOUND", `${targetId} isn't running`);
    }
    if (!chatId) return target.sharedGlobal.get(keyName);
    const live = this.activeTurnStates.get(chatId)?.get(targetId);
    if (live) return live.shared?.[keyName];
    const story = await loadStory(this.store, chatId);
    const state = await this.stateAt(target, chatId, story.leafId);
    return state.shared?.[keyName];
  }

  async sharedChange(
    run: RunningAddon,
    targetId: string,
    keyName: string,
    wanted: JsonValue,
    chatId: string | null,
  ): Promise<JsonValue> {
    this.checkRequires(run, targetId);
    const target = this.running.get(targetId);
    if (!target) throw new AddonError("NOT_FOUND", `${targetId} isn't running`);
    if (!target.registered?.sharedAllow.includes(keyName)) {
      throw new AddonError(
        "PERMISSION_DENIED",
        `${target.manifest.name} doesn't allow changing ${keyName}`,
      );
    }
    const go = () => this.changeShared(run, target, keyName, wanted, chatId);
    // A press of the target that asked for this reply is waiting for it, so it can't wait for the press.
    const startedThis =
      chatId !== null && [...target.jobs.values()].some((job) => job.startedTurnIn === chatId);
    return target === run || startedThis ? go() : this.enqueue(target, go);
  }

  private async changeShared(
    run: RunningAddon,
    target: RunningAddon,
    keyName: string,
    wanted: JsonValue,
    chatId: string | null,
  ): Promise<JsonValue> {
    const targetId = target.id;
    let state: State | undefined;
    let leafId: string | null = null;
    let wireStory: unknown = null;
    let liveInTurn = false;
    if (chatId) {
      const story = await loadStory(this.store, chatId);
      leafId = story.leafId;
      const live = this.activeTurnStates.get(chatId)?.get(targetId);
      if (live) {
        state = live;
        liveInTurn = true;
      } else {
        state = await this.stateAt(target, chatId, leafId);
      }
      wireStory = await this.wire(target, story, { messageId: null, state, writable: true });
    }
    const answer = await this.perform(
      target,
      { kind: "press", chatId, ...(state && { state }) },
      "sharedAllow",
      { name: keyName, wanted, from: { addonId: run.id }, story: wireStory },
      LIMIT.press,
      undefined,
      { bypassQueue: true },
    );
    if (answer.r === undefined) {
      throw new AddonError("PERMISSION_DENIED", `${target.manifest.name} refused the change`);
    }
    const kept = answer.r as JsonValue;
    if (chatId && state) {
      Addons.takeState(state, {
        ...answer,
        sh: { ...(answer.sh ?? {}), [keyName]: kept },
      });
      if (!liveInTurn) await this.saveState(target, chatId, leafId, state);
    } else {
      target.sharedGlobal.set(keyName, kept);
    }
    this.emitFeed(
      "shared.changed",
      { addonId: targetId, name: keyName },
      { kind: "addon", addonId: run.id },
    );
    this.refresh(target);
    return kept;
  }

  async sharedCall(
    run: RunningAddon,
    targetId: string,
    fnName: string,
    input: JsonValue,
  ): Promise<JsonValue> {
    this.checkRequires(run, targetId);
    const target = this.running.get(targetId);
    if (!target) throw new AddonError("NOT_FOUND", `${targetId} isn't running`);
    if (!target.registered?.sharedOffers.includes(fnName)) {
      throw new AddonError("NOT_FOUND", `${target.manifest.name} doesn't offer ${fnName}`);
    }
    const answer = await this.perform(
      target,
      { kind: "other", chatId: null },
      "sharedOffer",
      { name: fnName, input, from: { addonId: run.id } },
      LIMIT.press,
    );
    return (answer.r ?? null) as JsonValue;
  }

  // Tools progress & `later`

  private handleToolProgress(
    run: RunningAddon,
    message: { job?: string; laterId?: string; callId: string; progress: Progress },
  ): void {
    if (message.job) run.process?.resetLimit(message.job);
    const later = message.laterId && this.laterJobs.get(laterKey(run.id, message.laterId));
    if (later) {
      this.changeLaterCall(later, (part) => ({ ...part, progress: message.progress }), {
        kind: "addon",
        addonId: run.id,
      }).catch((error) => console.error("Couldn't save a tool's progress", error));
      return;
    }
    this.activeToolProgress.get(message.callId)?.(message.callId, message.progress);
  }

  /**
   * Changes a call that was left running: in the reply while it's being written, else in the saved
   * message and in its original, so putting that back doesn't bring back a spinner.
   */
  private async changeLaterCall(
    later: Pick<LaterJob, "chatId" | "messageId" | "callId" | "reply">,
    change: (part: ToolPart) => ToolPart,
    by: By,
    from: ToolPart["status"] = "running",
  ): Promise<ToolPart | undefined> {
    const { chatId, messageId, callId, reply } = later;
    let changed: ToolPart | undefined;
    if (reply.isOpen) {
      changed = reply.change(callId, from, change);
    } else {
      const write = Promise.all([this.laterWrites, reply.saved]).then(async () => {
        const apply = (partsJson: string) =>
          (JSON.parse(partsJson) as MessagePart[]).map((part) => {
            if (part.type !== "tool_call" || part.id !== callId || part.status !== from) {
              return part;
            }
            changed = change(part);
            return changed;
          });
        const row = await this.store.one<{ partsJson: string }>(
          "SELECT partsJson FROM messages WHERE id = ? AND chatId = ? AND isDeleted = 0",
          [messageId, chatId],
        );
        const original = await this.store.one<{ partsJson: string }>(
          "SELECT partsJson FROM message_originals WHERE messageId = ?",
          [messageId],
        );
        const originalParts = original && apply(original.partsJson);
        const parts = row && apply(row.partsJson);
        if (!changed) return;
        await this.store.batch([
          ...(originalParts
            ? [
                {
                  sql: "UPDATE message_originals SET partsJson = ? WHERE messageId = ?",
                  params: [JSON.stringify(originalParts), messageId],
                },
              ]
            : []),
          ...(parts
            ? [
                {
                  sql: "UPDATE messages SET partsJson = ?, searchText = ?, updatedAt = ? WHERE id = ?",
                  params: [JSON.stringify(parts), searchTextOf(parts), this.store.now(), messageId],
                },
              ]
            : []),
        ]);
        this.events.changed("messages", chatId);
      });
      this.laterWrites = write.catch(() => undefined);
      await write;
    }
    if (changed) {
      this.emitFeed("tool.changed", { chatId, messageId, call: toSdkToolCall(changed) }, by);
    }
    return changed;
  }

  attachLater(input: {
    laterId: string;
    addonId: string;
    chatId: string;
    messageId: string;
    callId: string;
    reply: OpenReply;
  }): void {
    const key = laterKey(input.addonId, input.laterId);
    const finish = (message: LaterMessage) => {
      const run = this.running.get(input.addonId);
      if (run) this.receiveLater(run, message);
    };
    const timer = setTimeout(
      () => finish({ laterId: input.laterId, ok: false, e: "It took too long to finish" }),
      LIMIT.toolLater,
    );
    this.laterJobs.set(key, { ...input, timer });
    const run = this.running.get(input.addonId);
    const early = run?.earlyLater.get(input.laterId);
    if (early) {
      run?.earlyLater.delete(input.laterId);
      finish(early);
    } else if (!run?.process || run.process.isDead) {
      clearTimeout(timer);
      this.laterJobs.delete(key);
      void this.endLater(input, "The addon stopped working", { kind: "app" });
    }
  }

  /**
   * Continue writes to a message again, so calls still running in it change the new reply from now
   * on. Resolves once everything before that is in the saved message.
   */
  async reopenLater(messageId: string, reply: OpenReply): Promise<string[]> {
    const jobs = [...this.laterJobs.values()].filter((job) => job.messageId === messageId);
    for (const job of jobs) job.reply = reply;
    await this.laterWrites;
    return jobs.map((job) => job.callId);
  }

  private receiveLater(run: RunningAddon, message: LaterMessage): void {
    const key = laterKey(run.id, message.laterId);
    const later = this.laterJobs.get(key);
    if (!later) {
      if (run.earlyLater.size < MAX_EARLY) run.earlyLater.set(message.laterId, message);
      return;
    }
    clearTimeout(later.timer);
    this.laterJobs.delete(key);
    this.finishLater(run, later, message).catch((error) =>
      console.error("Couldn't save what a tool finished", error),
    );
  }

  private async finishLater(
    run: RunningAddon,
    later: LaterJob,
    message: LaterMessage,
  ): Promise<void> {
    const by: By = { kind: "addon", addonId: run.id };
    if (!message.ok) {
      await this.endLater(later, message.e ?? "Failed", by);
      return;
    }
    const parsed = LateResultSchema.safeParse(message.r ?? {});
    if (!parsed.success) {
      await this.endLater(later, "The tool returned an invalid late result", by);
      return;
    }
    const { text, data, pictures } = parsed.data;
    const done = await this.changeLaterCall(
      later,
      (part) => ({
        ...part,
        status: "done",
        result: {
          text: text ?? part.result?.text ?? "Done",
          ...(part.result?.data !== undefined && { data: part.result.data }),
          ...(data !== undefined && { data }),
          ...(part.result?.pictures && { pictures: part.result.pictures }),
          ...(pictures && { pictures }),
          isError: false,
        },
      }),
      by,
    );
    const display = run.registered?.tools.find((t) => t.name === done?.tool)?.display;
    if (!done || display !== "custom") return;
    const view = await this.toolDisplay({
      addonId: run.id,
      toolName: done.tool,
      call: toSdkToolCall(done),
    });
    if (!view || viewHasFrame(view)) return;
    const withView = (part: ToolPart): ToolPart =>
      part.result ? { ...part, result: { ...part.result, view } } : part;
    await this.changeLaterCall(later, withView, by, "done");
  }

  /** Marks a call that can't finish any more as failed. */
  private async endLater(
    later: Pick<LaterJob, "chatId" | "messageId" | "callId" | "reply">,
    text: string,
    by: By,
  ): Promise<void> {
    await this.changeLaterCall(
      later,
      (part) => ({
        ...part,
        status: "failed",
        result: { ...(part.result ?? {}), text, isError: true },
      }),
      by,
    );
  }

  async cancelLater(input: {
    chatId: string;
    messageId?: string;
    markFailed?: boolean;
  }): Promise<void> {
    for (const [key, job] of [...this.laterJobs]) {
      if (job.chatId !== input.chatId) continue;
      if (input.messageId && job.messageId !== input.messageId) continue;
      clearTimeout(job.timer);
      this.laterJobs.delete(key);
      this.running.get(job.addonId)?.process?.send({ t: "cancelLater", laterId: job.laterId });
      if (input.markFailed) await this.endLater(job, "Stopped", { kind: "user" });
    }
  }

  // Windows (`ui.open` / `ui.close`)

  listWindows(): OpenWindowInfo[] {
    return [...this.windows.values()].map(
      ({ resolve: _r, cleanup: _c, ownerJobId: _j, ...info }) => info,
    );
  }

  async openWindow(
    run: RunningAddon,
    job: Work | undefined,
    id: string,
    data: JsonValue,
    options: WindowOptions,
  ): Promise<JsonValue | undefined> {
    const panel = run.registered?.panels.find((p) => p.id === id);
    const isFrame = id in run.approval.frames;
    if (!panel && !isFrame) {
      throw new AddonError("NOT_FOUND", `This addon has no panel or frame "${id}"`);
    }
    const kind = panel ? ("panel" as const) : ("frame" as const);
    const chatId = job?.chatId ?? this.openChatId;
    // With no story open, only windows opened from the addon's own page appear.
    if (!chatId && job?.kind !== "page") return undefined;
    if (chatId && !(await this.isEnabledInStory(run.id, chatId))) return undefined;

    const key = `${run.id}:${id}`;

    const row = await this.store.one<{ allowAutoOpen: number }>(
      "SELECT allowAutoOpen FROM addons WHERE id = ?",
      [run.id],
    );
    const allowAutoOpen = row ? row.allowAutoOpen === 1 : true;
    const isAutoOpened = job?.kind !== "press" && job?.kind !== "page";
    const pendingNotice = isAutoOpened && !allowAutoOpen;
    const as = options.as ?? "side";

    const chatKey = chatId ?? "";
    const savedRectRow = await this.store.one<{
      x: number | null;
      y: number | null;
      width: number | null;
      height: number | null;
    }>(
      "SELECT x, y, width, height FROM addon_windows WHERE addonId = ? AND windowId = ? AND chatId = ?",
      [run.id, id, chatKey],
    );
    const rect =
      savedRectRow &&
      savedRectRow.x !== null &&
      savedRectRow.y !== null &&
      savedRectRow.width !== null &&
      savedRectRow.height !== null
        ? {
            x: savedRectRow.x,
            y: savedRectRow.y,
            width: savedRectRow.width,
            height: savedRectRow.height,
          }
        : undefined;

    if (options.remember) {
      await this.store.batch([
        {
          sql: `INSERT INTO addon_windows (addonId, windowId, chatId, x, y, width, height, isOpen, updatedAt, optionsJson)
                VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
                ON CONFLICT (addonId, windowId, chatId) DO UPDATE SET isOpen = 1, updatedAt = excluded.updatedAt, optionsJson = excluded.optionsJson`,
          params: [
            run.id,
            id,
            chatKey,
            rect?.x ?? null,
            rect?.y ?? null,
            rect?.width ?? null,
            rect?.height ?? null,
            this.store.now(),
            JSON.stringify({ ...options, as, data } satisfies RememberedWindow),
          ],
        },
      ]);
    }

    // Re-check after awaits so concurrent `ui.open` calls for the same id never leak a wait.
    const existing = this.windows.get(key);
    if (existing) {
      this.windows.delete(key);
      existing.resolve(undefined);
    }

    return new Promise<JsonValue | undefined>((resolve) => {
      if (job?.signal?.aborted) {
        resolve(undefined);
        return;
      }
      const resume = this.waitForUser(run, job);
      let settled = false;
      const finish = (value: JsonValue | undefined) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      };
      const onAbort = () => {
        this.closeWindow(run.id, id, undefined, { kind: "user" });
      };
      const cleanup = () => {
        resume();
        job?.signal?.removeEventListener("abort", onAbort);
      };
      job?.signal?.addEventListener("abort", onAbort);

      const entry: OpenWindow = {
        key,
        addonId: run.id,
        addonName: run.manifest.name,
        id,
        kind,
        as,
        title: options.title ?? panel?.title ?? run.manifest.name,
        data,
        ...(options.width !== undefined && { width: options.width }),
        ...(options.height !== undefined && { height: options.height }),
        remember: Boolean(options.remember),
        chatId,
        pendingNotice,
        isAutoOpened,
        ...(rect && { rect }),
        ...(job && { ownerJobId: job.id }),
        resolve: finish,
        cleanup,
      };
      this.windows.set(key, entry);
      this.emitFeed("window.opened", { addonId: run.id, id }, { kind: "addon", addonId: run.id });
      this.events.emit("addon", { addonId: run.id, name: run.manifest.name, kind: "windows" });
    });
  }

  closeWindow(addonId: string, id: string, answer?: JsonValue, by: By = { kind: "user" }): void {
    const key = `${addonId}:${id}`;
    const win = this.windows.get(key);
    if (!win) return;
    this.windows.delete(key);
    if (win.remember && by.kind === "user") {
      this.store
        .batch([
          {
            sql: "UPDATE addon_windows SET isOpen = 0, updatedAt = ? WHERE addonId = ? AND windowId = ? AND chatId = ?",
            params: [this.store.now(), addonId, id, win.chatId ?? ""],
          },
        ])
        .catch(() => undefined);
    }
    this.emitFeed("window.closed", { addonId, id }, by);
    this.events.emit("addon", { addonId, name: win.addonName, kind: "windows" });
    win.resolve(answer);
  }

  acceptWindowNotice(addonId: string, id: string): void {
    const win = this.windows.get(`${addonId}:${id}`);
    if (!win?.pendingNotice) return;
    win.pendingNotice = false;
    this.events.emit("addon", { addonId, name: win.addonName, kind: "windows" });
  }

  async saveWindowRect(
    addonId: string,
    id: string,
    rect: { x: number; y: number; width: number; height: number },
  ): Promise<void> {
    const win = this.windows.get(`${addonId}:${id}`);
    if (win) win.rect = rect;
    const chatKey = win?.chatId ?? "";
    await this.store.batch([
      {
        sql: `INSERT INTO addon_windows (addonId, windowId, chatId, x, y, width, height, isOpen, updatedAt)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT (addonId, windowId, chatId) DO UPDATE SET x = excluded.x, y = excluded.y, width = excluded.width, height = excluded.height, updatedAt = excluded.updatedAt`,
        params: [
          addonId,
          id,
          chatKey,
          rect.x,
          rect.y,
          rect.width,
          rect.height,
          win?.remember ? 1 : 0,
          this.store.now(),
        ],
      },
    ]);
  }

  private async restoreRememberedWindows(chatId: string): Promise<void> {
    const rows = await this.store.all<{
      addonId: string;
      windowId: string;
      optionsJson: string | null;
    }>("SELECT addonId, windowId, optionsJson FROM addon_windows WHERE chatId = ? AND isOpen = 1", [
      chatId,
    ]);
    for (const row of rows) {
      const run = this.running.get(row.addonId);
      if (!run?.manifest.worksIn.includes("story")) continue;
      if (!(await this.isEnabledInStory(run.id, chatId))) continue;
      if (this.windows.has(`${run.id}:${row.windowId}`)) continue;
      const { data, ...options } = JSON.parse(
        row.optionsJson ?? '{"as":"floating","data":null}',
      ) as RememberedWindow;
      void this.openWindow(run, undefined, row.windowId, data, {
        ...options,
        remember: true,
      }).catch(() => undefined);
    }
  }

  /** Runs `/name args`. What it gives back goes into the story under the addon's name. */
  async command(input: {
    addonId: string;
    name: string;
    args: string;
    chatId: string;
  }): Promise<void> {
    const run = await this.get(input.addonId);
    if (!run.manifest.worksIn.includes("story")) {
      throw new EngineError("ADDON_FAILED", `${run.manifest.name} doesn't run in stories`);
    }
    if (!(await this.isEnabledInStory(run.id, input.chatId))) {
      throw new EngineError("NOT_FOUND", "The addon is turned off in this story");
    }
    if (this.turns.activeIn(input.chatId)) {
      throw new EngineError("BUSY", "Wait for the reply to finish, then try again");
    }
    const raw = await this.inStory(run, { chatId: input.chatId }, "press", "command", {
      name: input.name,
      args: input.args,
    });
    const parsed = CommandResultSchema.safeParse(raw);
    if (!parsed.success) throw this.fail(run, new Error("It answered with something wrong"));
    if (parsed.data) await this.addMessage(run, input.chatId, parsed.data);
    this.refresh(run);
  }

  async addMessage(
    run: RunningAddon,
    chatId: string,
    given: {
      text?: string;
      view?: View;
      files?: { hash: string; mimeType: string; alt?: string }[];
    },
  ): Promise<string> {
    if (!given.text?.trim() && !given.view && !given.files?.length) return "";
    if (this.turns.activeIn(chatId)) throw new AddonError("BUSY", "A reply is being written");
    const { name } = run.manifest;
    const parts: MessagePart[] = [
      { type: "addon", addonId: run.id, name, ...(given.view && { view: given.view }) },
      ...(given.text?.trim() ? [{ type: "text" as const, text: given.text.trim() }] : []),
      ...(given.files ?? []).map((f) => ({ type: "image" as const, ...f })),
    ];
    const messageId = await addMessage(this.store, chatId, {
      role: "system",
      participantId: null,
      parts,
      status: "complete",
    });
    this.events.changed("messages", chatId);
    this.emitFeed("message.added", { chatId, messageId }, { kind: "addon", addonId: run.id });
    return messageId;
  }

  async asset(input: { addonId: string; path: string }): Promise<Blob> {
    const row = await this.row(input.addonId);
    return assetBlob(this.running.get(row.id)?.pkg ?? (await this.packageOf(row)), input.path);
  }

  /** One declared frame of an addon, ready to open in a sandboxed iframe. */
  async frame(input: { addonId: string; frameId: string }) {
    const run = await this.get(input.addonId);
    const approved = run.approval.frames[input.frameId];
    const bundle = run.pkg.frames.get(input.frameId);
    if (!approved || !bundle) {
      throw new EngineError("NOT_FOUND", `This addon has no frame ${input.frameId}`);
    }
    const assets = Object.fromEntries(
      [...run.pkg.assets.keys()].map((path) => [path, assetBlob(run.pkg, path)]),
    );
    return {
      id: input.frameId,
      title: run.manifest.name,
      code: bundle.js,
      css: bundle.css,
      wasm: approved.wasm && bundle.wasm,
      assets,
    };
  }

  /** Runs a `FrameApi` RPC call from a frame, with no job and full permission checks. */
  async frameCall(input: {
    addonId: string;
    frameId: string;
    method: string;
    args: unknown[];
  }): Promise<unknown> {
    const run = await this.get(input.addonId);
    if (!(input.frameId in run.approval.frames)) {
      throw new AddonError("NOT_FOUND", `Unknown frame ${input.frameId}`);
    }
    return handleCall(this.callContext(run, undefined), input.method, input.args);
  }

  /** Delivers a message from an open frame copy to the addon's worker (no job). */
  frameMessage(input: {
    addonId: string;
    frameId: string;
    copy: string;
    messageId?: string | null;
    data: JsonValue;
  }): void {
    this.running.get(input.addonId)?.process?.send({
      t: "frame",
      frame: input.frameId,
      copy: input.copy,
      messageId: input.messageId ?? null,
      d: input.data,
    });
  }

  // Settings

  async settings(addonId: string) {
    const run = await this.get(addonId);
    const values = await this.settingValues(run);
    const secrets = await this.platform.addonSecrets.list(addonId);
    return {
      fields: (run.registered?.fields ?? []) as Setting[],
      values,
      savedSecrets: secrets.map((secret) => secret.name),
    };
  }

  async settingValues(run: RunningAddon, chatId?: string): Promise<Record<string, JsonValue>> {
    const saved = await this.readPrivate(run.id, "$settings");
    const servers = await this.readPrivate(run.id, "$servers");
    const storyRow = chatId
      ? await this.store.one<{ settingsJson: string }>(
          "SELECT settingsJson FROM chat_addons WHERE chatId = ? AND addonId = ?",
          [chatId, run.id],
        )
      : undefined;
    const perStory = storyRow ? (JSON.parse(storyRow.settingsJson) as JsonObject) : {};
    const values: Record<string, JsonValue> = {};
    for (const field of run.registered?.fields ?? []) {
      if (field.kind === "secret") continue;
      const from = field.kind === "server" ? servers : saved;
      const override = "perStory" in field && field.perStory ? perStory[field.name] : undefined;
      const value = override ?? from[field.name] ?? ("value" in field ? field.value : undefined);
      if (value !== undefined) values[field.name] = value;
    }
    return values;
  }

  /** Addresses the user typed. Kept apart from settings, so an addon can't turn text into one. */
  async servers(run: RunningAddon): Promise<string[]> {
    const saved = await this.readPrivate(run.id, "$servers");
    return (run.registered?.fields ?? []).flatMap((field) => {
      const value = field.kind === "server" ? saved[field.name] : undefined;
      return typeof value === "string" && value ? [value] : [];
    });
  }

  /** Keys starting with `$` are the app's own. Addons can't read or write them. */
  private async readPrivate(addonId: string, key: string): Promise<JsonObject> {
    const row = await this.store.one<{ valueJson: string }>(
      "SELECT valueJson FROM addon_storage WHERE addonId = ? AND scope = 'kv' AND key = ?",
      [addonId, key],
    );
    return row ? (JSON.parse(row.valueJson) as JsonObject) : {};
  }

  async saveSettings(input: {
    addonId: string;
    values: Record<string, JsonValue>;
    /** New secrets by field name. An empty text removes one. */
    secrets?: Record<string, string>;
  }): Promise<void> {
    const run = await this.get(input.addonId);
    const { store } = this;
    const saved: Record<string, JsonValue> = {};
    const servers: Record<string, JsonValue> = {};
    for (const field of run.registered?.fields ?? []) {
      const value = input.values[field.name];
      if (value === undefined || field.kind === "secret") continue;
      if (field.kind === "server") {
        const address = String(value).trim();
        if (address) servers[field.name] = serverOrigin(address);
      } else {
        const type = { number: "number", toggle: "boolean" }[field.kind as string] ?? "string";
        if (typeof value !== type) throw new EngineError("INVALID", `${field.label} isn't right`);
        saved[field.name] = value;
      }
    }
    for (const field of run.registered?.fields ?? []) {
      const secret = field.kind === "secret" ? input.secrets?.[field.name] : undefined;
      if (field.kind !== "secret" || secret === undefined) continue;
      if (secret) {
        await this.platform.addonSecrets.set(run.id, field.name, secret, field.host);
      } else {
        await this.platform.addonSecrets.delete(run.id, field.name);
      }
      await this.syncSecret?.(run.id, field.name);
    }
    await store.batch(
      [["$settings", saved] as const, ["$servers", servers] as const].map(([key, value]) => ({
        sql: `INSERT INTO addon_storage (addonId, scope, key, valueJson, updatedAt) VALUES (?, 'kv', ?, ?, ?)
              ON CONFLICT (addonId, scope, key) DO UPDATE SET valueJson = excluded.valueJson, updatedAt = excluded.updatedAt`,
        params: [run.id, key, JSON.stringify(value), store.now()],
      })),
    );
    this.emitFeed("settings.changed", {}, { kind: "user" }, { onlyAddonId: run.id });
    this.refresh(run);
  }

  // Discover

  async browse(input: { addonId: string; text: string; page: number }): Promise<{
    items: CatalogItem[];
    hasMore: boolean;
  }> {
    const run = await this.get(input.addonId);
    try {
      const work = { kind: "other" as const, chatId: null };
      const query = { text: input.text, page: input.page };
      const { r } = await this.perform(run, work, "catalog", { query }, LIMIT.catalog);
      return CatalogPageSchema.parse(r);
    } catch (error) {
      throw this.fail(run, error);
    }
  }

  async download(input: {
    addonId: string;
    itemId: string;
  }): Promise<{ name: string; content: Blob }> {
    const run = await this.get(input.addonId);
    try {
      const work = { kind: "other" as const, chatId: null };
      const { r } = await this.perform(run, work, "download", { id: input.itemId }, LIMIT.catalog);
      const { name, data } = DownloadSchema.parse(r);
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      return { name, content: new Blob([bytes]) };
    } catch (error) {
      throw this.fail(run, error);
    }
  }

  // Sync storage slot

  listSyncStorages(): {
    addonId: string;
    providerId: string;
    name: string;
    description?: string;
    sharedLimit?: boolean;
  }[] {
    const out: {
      addonId: string;
      providerId: string;
      name: string;
      description?: string;
      sharedLimit?: boolean;
    }[] = [];
    for (const run of this.running.values()) {
      if (!this.isCurrent(run) || run.process?.isDead || !run.registered) continue;
      for (const provider of run.registered.syncStorages) {
        out.push({
          addonId: run.id,
          providerId: provider.id,
          name: provider.name,
          ...(provider.description !== undefined && { description: provider.description }),
          ...(provider.sharedLimit !== undefined && { sharedLimit: provider.sharedLimit }),
        });
      }
    }
    return out;
  }

  getSyncStorage(addonId: string, providerId: string): SyncStorage | undefined {
    const run = this.running.get(addonId);
    if (!run || !this.isCurrent(run) || run.process?.isDead || !run.registered) return undefined;
    const provider = run.registered.syncStorages.find((p) => p.id === providerId);
    if (!provider) return undefined;
    const work = { kind: "other" as const, chatId: null };
    const mapError = (error: unknown): never => {
      const wrapped = this.fail(run, error);
      const rawCode = (error as { code?: string })?.code?.toLowerCase() ?? "";
      const code: StorageErrorCode =
        rawCode === "offline" || rawCode === "busy" || rawCode === "denied" || rawCode === "full"
          ? rawCode
          : "other";
      throw new StorageError(code, wrapped.message, { cause: wrapped });
    };
    const call = async (op: string, payload: Record<string, unknown>) => {
      try {
        const active = this.running.get(addonId);
        if (!active || !this.isCurrent(active) || active.process?.isDead) {
          throw new StorageError("offline", `The sync addon "${provider.name}" isn't running`);
        }
        return (await this.perform(active, work, op, { id: providerId, ...payload }, LIMIT.sync)).r;
      } catch (error) {
        if (error instanceof StorageError) throw error;
        return mapError(error);
      }
    };
    return {
      ...(provider.sharedLimit !== undefined && { sharedLimit: provider.sharedLimit }),
      async list(folder) {
        return SyncListSchema.parse(await call("syncList", { folder }));
      },
      async read(path, tag) {
        const found = SyncReadSchema.parse(await call("syncRead", { path, tag }));
        if (found === null || found === "same") return found;
        return {
          bytes: fromBase64(found.bytes),
          ...(found.tag !== undefined && { tag: found.tag }),
        };
      },
      async write(path, bytes) {
        return SyncWriteSchema.parse(await call("syncWrite", { path, bytes: toBase64(bytes) }));
      },
      async delete(path) {
        await call("syncDelete", { path });
      },
    };
  }
}

function keepWithin(sorted: readonly Injection[], limit: number): Injection[] {
  let left = limit;
  return sorted.filter(({ injection }) => {
    const size = estimateTokens(injection.content);
    if (size > left) return false;
    left -= size;
    return true;
  });
}

function serverOrigin(address: string): string {
  let url: URL;
  try {
    url = new URL(address);
  } catch (cause) {
    throw new EngineError("INVALID", "That address isn't complete", { cause });
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) {
    throw new EngineError("INVALID", "Use a plain web address, without a name or password");
  }
  return url.origin;
}
