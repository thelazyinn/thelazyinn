import type { PlatformBridge, SqlStatement } from "@thelazyinn/platform";
import type {
  AddonAction,
  CatalogItem,
  ChatMessage,
  JsonObject,
  JsonValue,
  SettingsField,
  View,
} from "@thelazyinn/sdk";
import type { MessagePart, Store } from "../db/store.js";
import { EngineError } from "../engine/errors.js";
import type { Events } from "../engine/events.js";
import type { Library } from "../engine/library.js";
import {
  estimateTokens,
  type Injection,
  loadStory,
  type Story,
  sdkMessages,
  sdkParticipants,
} from "../engine/prompt.js";
import { readSettings } from "../engine/settings.js";
import type { AddonPort, AddonTurn, Turns, TurnTool } from "../engine/turns.js";
import { sha256Hex, storeFile } from "../library/characters.js";
import { addMessage, nodeStateStatement, readNodeState } from "../stories/tree.js";
import { type CallContext, handleCall } from "./calls.js";
import {
  type AddonLimits,
  type Approval,
  approvalFor,
  canLeak,
  isCovered,
  type Manifest,
  readManifest,
} from "./manifest.js";
import { type AddonPackage, assetBlob, readPackage } from "./package.js";
import {
  AddonError,
  AddonProcess,
  CatalogPageSchema,
  CommandResultSchema,
  DownloadSchema,
  InjectionsSchema,
  PreTurnSchema,
  type Registered,
  RegisteredSchema,
  type Sandbox,
  ToolResultSchema,
  ViewSchema,
} from "./protocol.js";

export type BundledAddon = { manifest: unknown; main: string };
export type AddonOrigin = {
  /** `backup`: it came with a restored backup, so nobody here knows where it was from. */
  kind: "file" | "link" | "registry" | "backup";
  address?: string;
};

const LIMIT = {
  start: 10_000,
  preTurn: 30_000,
  inject: 2_000,
  tool: 60_000,
  postTurn: 120_000,
  screen: 10_000,
  press: 120_000,
  catalog: 30_000,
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

type Row = {
  id: string;
  name: string;
  version: string;
  manifestJson: string;
  approvedJson: string;
  packageHash: string | null;
  isBundled: number;
  isEnabled: number;
  originJson: string | null;
  lastErrorJson: string | null;
};

type State = { value?: JsonValue; isTooOld?: boolean; isChanged?: boolean };
/** What an addon is busy with. Its calls to the app are judged by this, never by what it says. */
export type Work = {
  kind: "preTurn" | "inject" | "tool" | "postTurn" | "press" | "screen" | "other";
  chatId: string | null;
  turnId?: string;
  signal?: AbortSignal;
  /** One press may ask for one reply. */
  hasReplied?: boolean;
};

export type Spending = {
  at: number;
  tokens: number;
  /** The turn or button press it belongs to. */
  during?: string | Work;
};

export class RunningAddon {
  process: AddonProcess | undefined;
  registered: Registered | undefined;
  /** Work in progress. Story work goes one at a time; drawing may run beside it. */
  readonly work = new Set<Work>();
  queue: Promise<unknown> = Promise.resolve();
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

const nameOfTool = (addonId: string, tool: string, isTaken: (name: string) => boolean): string => {
  if (!isTaken(tool)) return tool;
  const short = addonId.replace(/[^a-z0-9]+/g, "_").slice(-15);
  const longer = `${short}_${tool}`.slice(0, 60);
  let name = longer;
  for (let n = 2; isTaken(name); n += 1) name = `${longer}_${n}`;
  return name;
};

/** Installs addons, runs each in its own sandbox, and lets them take part in stories. */
export class Addons implements AddonPort {
  private readonly running = new Map<string, RunningAddon>();
  private readonly failures = new Map<string, number[]>();
  private readonly waitingInstalls = new Map<string, { bytes: Uint8Array; pkg: AddonPackage }>();
  private readonly questions = new Map<
    string,
    { run: RunningAddon; answer: (yes: boolean) => void }
  >();
  private readonly spent = new Map<string, Spending[]>();
  /** Goes up whenever an addon is shut, so a start that was under way notices. */
  private readonly shuts = new Map<string, number>();
  private openChatId: string | null = null;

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
    const statements = this.bundled.map(({ manifest: raw }): SqlStatement => {
      const manifest = readManifest(raw, true);
      const now = this.store.now();
      return {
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
      };
    });
    if (statements.length > 0) await this.store.batch(statements);
  }

  async startAll(): Promise<void> {
    if (!this.sandbox) return;
    const rows = await this.rows("isEnabled = 1");
    await Promise.all(rows.map((row) => this.ready(row.id).catch(() => undefined)));
    this.events.changed("addons");
  }

  stopAll(): void {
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
    return approval.permissions ? approval : undefined;
  }

  async list() {
    const { addonOrder } = await readSettings(this.store);
    const rows = await this.rows();
    const at = (id: string) => {
      const index = addonOrder.indexOf(id);
      return index < 0 ? addonOrder.length : index;
    };
    rows.sort((a, b) => at(a.id) - at(b.id));
    return rows.map((row) => {
      const manifest = JSON.parse(row.manifestJson) as Manifest;
      const run = this.running.get(row.id);
      const isApproved = isCovered(manifest, this.approvalOf(row));
      const isOn = row.isEnabled === 1;
      const registered = run?.process && !run.process.isDead ? run.registered : undefined;
      return {
        id: row.id,
        name: row.name,
        version: row.version,
        manifest,
        isBundled: row.isBundled === 1,
        isEnabled: isOn,
        status: !this.sandbox
          ? ("unsupported" as const)
          : !isApproved
            ? ("needsApproval" as const)
            : !isOn
              ? ("off" as const)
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
        canLeak: canLeak(manifest),
        /** What it adds to the screens. Empty while it isn't running. */
        commands: registered?.commands ?? [],
        buttons: registered?.buttons ?? [],
        cards: registered?.cards ?? [],
        panels: registered?.panels ?? [],
        fields: registered?.fields ?? [],
        hasOwnPanel: manifest.panel !== undefined,
        catalog: registered?.catalog?.name ?? null,
        hasMemory: registered?.memory != null,
      };
    });
  }

  /** Reads an addon package and says what it would be allowed to do. Nothing is installed yet. */
  async inspect(input: {
    file: Blob;
    origin?: AddonOrigin;
    sha256?: string;
    /** What a registry listed. The file has to be that addon and no other. */
    listed?: { id: string; version: string };
  }) {
    const bytes = new Uint8Array(await input.file.arrayBuffer());
    const hash = await sha256Hex(bytes);
    if (input.sha256 && hash !== input.sha256.toLowerCase()) {
      throw new EngineError("INVALID_FILE", "The download doesn't match what was published");
    }
    const pkg = readPackage(bytes);
    const { manifest } = pkg;
    const { listed } = input;
    if (listed && (listed.id !== manifest.id || listed.version !== manifest.version)) {
      throw new EngineError("INVALID_FILE", "The download isn't the addon that was listed");
    }
    const old = await this.previous(manifest.id);
    const origin = input.origin ?? { kind: "file" as const };
    const id = this.store.id();
    // One at a time: choosing another file forgets the first.
    this.waitingInstalls.clear();
    this.waitingInstalls.set(id, { bytes, pkg });
    return {
      id,
      manifest,
      sha256: hash,
      canLeak: canLeak(manifest),
      installed: old
        ? {
            version: old.version,
            origin: old.origin,
            isSameSource: isSameSource(old.origin, origin),
            /** It was removed, and only its data is still here. */
            isRemoved: old.isRemoved,
            asksForMore: !isCovered(manifest, old.approval),
          }
        : null,
    };
  }

  /**
   * Installs what `inspect` read, with everything its screen listed approved. An addon from another
   * source may only take over the old one's data when the user says it is the same addon.
   */
  async install(input: { id: string; origin?: AddonOrigin; keepData?: boolean }): Promise<void> {
    const waiting = this.waitingInstalls.get(input.id);
    if (!waiting) throw new EngineError("NOT_FOUND", "Choose the addon again");
    const { bytes, pkg } = waiting;
    const { manifest } = pkg;
    const { store } = this;
    const old = await this.previous(manifest.id);
    const origin = input.origin ?? { kind: "file" as const };
    this.shut(manifest.id);
    if (!input.keepData) {
      await this.platform.addonSecrets.delete(manifest.id);
      await store.batch(this.dataStatements(manifest.id), { erase: true });
    } else {
      for (const secret of await this.platform.addonSecrets.list(manifest.id)) {
        if (!manifest.hosts.includes(secret.host)) {
          await this.platform.addonSecrets.delete(manifest.id, secret.name);
        }
      }
    }
    const { hash, statement } = await storeFile(
      store,
      this.platform.files,
      bytes,
      "application/zip",
    );
    const now = store.now();
    await store.batch([
      statement,
      {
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
              old && isSameSource(old.origin, origin) ? old.approval?.limits : undefined,
            ),
          ),
          hash,
          JSON.stringify(origin),
          now,
          now,
        ],
      },
      {
        sql: "DELETE FROM addon_storage WHERE addonId = ? AND key = ?",
        params: [manifest.id, FROM],
      },
    ]);
    this.waitingInstalls.delete(input.id);
    this.failures.delete(manifest.id);
    await this.ready(manifest.id).catch(() => undefined);
    this.events.changed("addons", manifest.id);
  }

  /** Approves an installed addon again, after restoring a backup cleared every approval. */
  async approve(id: string): Promise<void> {
    const row = await this.row(id);
    const manifest = JSON.parse(row.manifestJson) as Manifest;
    await this.store.batch([
      {
        sql: "UPDATE addons SET approvedJson = ?, updatedAt = ? WHERE id = ?",
        params: [JSON.stringify(approvalFor(manifest)), this.store.now(), id],
      },
    ]);
    await this.setEnabled({ id, isEnabled: true });
  }

  async setEnabled(input: { id: string; isEnabled: boolean }): Promise<void> {
    await this.row(input.id);
    await this.store.batch([
      {
        sql: "UPDATE addons SET isEnabled = ?, lastErrorJson = CASE WHEN ? THEN NULL ELSE lastErrorJson END, updatedAt = ? WHERE id = ?",
        params: [input.isEnabled ? 1 : 0, input.isEnabled ? 1 : 0, this.store.now(), input.id],
      },
    ]);
    this.shut(input.id);
    this.failures.delete(input.id);
    if (input.isEnabled && this.sandbox) {
      await this.ready(input.id).catch(() => undefined);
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
  private async previous(id: string) {
    const row = (await this.store.all<Row>("SELECT * FROM addons WHERE id = ?", [id]))[0];
    if (row) {
      return {
        version: row.version,
        origin: row.originJson ? (JSON.parse(row.originJson) as AddonOrigin) : null,
        approval: this.approvalOf(row),
        isRemoved: false,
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
    return { version, origin, approval: undefined, isRemoved: true };
  }

  private dataStatements(id: string): SqlStatement[] {
    return [
      { sql: "DELETE FROM addon_storage WHERE addonId = ?", params: [id] },
      { sql: "DELETE FROM node_state WHERE addonId = ?", params: [id] },
    ];
  }

  async remove(input: { id: string; keepData: boolean }): Promise<void> {
    const row = await this.row(input.id);
    if (row.isBundled)
      throw new EngineError("INVALID", "This addon comes with the app. Turn it off");
    this.shut(input.id);
    await this.platform.addonSecrets.delete(input.id);
    await this.store.batch(
      [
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
    if (run) this.dropQuestions(run);
    run?.process?.die(new Error("The addon was turned off"), true);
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
      return { manifest: readManifest(found.manifest, true), main: found.main, assets: new Map() };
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
      if (!row.isEnabled) throw new EngineError("ADDON_FAILED", `${row.name} is turned off`);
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
        call: async (method, args) => {
          if (!this.isCurrent(run)) {
            throw new AddonError("PERMISSION_DENIED", "The addon was turned off");
          }
          return handleCall(this.callContext(run), method, args);
        },
        message: (message) => {
          if (message.t === "registered") {
            try {
              run.registered = this.checkRegistered(run, message.d);
              this.events.changed("addons", id);
            } catch (error) {
              run.process?.die(error as Error);
            }
          } else if (message.t === "toast") {
            this.events.emit("addon", { addonId: id, name, kind: "toast", text: message.text });
          } else if (message.t === "openPanel") {
            // Only as an answer to the user, so an addon can't put itself in front.
            if (this.isPressed(run)) {
              this.events.emit("addon", {
                addonId: id,
                name,
                kind: "openPanel",
                panelId: message.id,
              });
            }
          } else if (message.t === "panel") {
            this.events.emit("addon", { addonId: id, name, kind: "panelMessage", data: message.d });
          } else {
            this.refresh(run);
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

  refresh(run: RunningAddon): void {
    this.events.emit("addon", { addonId: run.id, name: run.manifest.name, kind: "refresh" });
  }

  private checkRegistered(run: RunningAddon, raw: unknown): Registered {
    const parsed = RegisteredSchema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new Error(`It registered something wrong: ${issue?.path.join(".")} ${issue?.message}`);
    }
    const { approval } = run;
    const { hooks, tools, memory, catalog, fields } = parsed.data;
    const need = (isFine: boolean, what: string) => {
      if (!isFine) throw new Error(`It tried to use ${what} without asking for it`);
    };
    const can = (p: Approval["permissions"][number]) => approval.permissions.includes(p);
    need((!hooks.preTurn && !hooks.inject) || can("prompt"), "`prompt`");
    need(!hooks.postTurn || can("chat:read"), "`chat:read`");
    for (const tool of tools) need(tool.name in approval.tools, `the tool ${tool.name}`);
    need(!memory || approval.slots.includes("memory"), "the memory slot");
    need(!catalog || approval.slots.includes("catalog"), "the catalog slot");
    for (const field of fields) {
      if (field.kind === "server") need(can("network"), "`network`");
      if (field.kind === "secret") need(approval.hosts.includes(field.host), field.host);
    }
    return parsed.data;
  }

  /** Counts a crash or missed time limit. Three in ten minutes turn the addon off. */
  private async failed(run: RunningAddon, error: Error): Promise<void> {
    const { id } = run;
    if (!this.isCurrent(run)) return;
    this.dropQuestions(run);
    const now = this.store.now();
    const recent = [...(this.failures.get(id) ?? []), now].filter(
      (at) => now - at < FAILURES.within,
    );
    this.failures.set(id, recent);
    const isOff = recent.length >= FAILURES.count;
    if (isOff) this.running.delete(id);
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

  isPressed(run: RunningAddon): boolean {
    return [...run.work].some((work) => work.kind === "press");
  }

  private callContext(run: RunningAddon): CallContext {
    return {
      host: this,
      run,
      openChatId: this.openChatId,
      askToKeep: (what, itemName) => {
        const askId = this.store.id();
        return new Promise<boolean>((resolve) => {
          const { process } = run;
          if (process) process.paused += 1;
          this.questions.set(askId, {
            run,
            answer: (yes) => {
              if (process) process.paused -= 1;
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

  answer(input: { askId: string; yes: boolean }): void {
    const question = this.questions.get(input.askId);
    this.questions.delete(input.askId);
    question?.answer(input.yes);
  }

  // Stories

  setOpenStory(chatId: string | null): void {
    if (this.openChatId === chatId) return;
    this.openChatId = chatId;
    this.tell("story:opened", { chatId });
  }

  /** Only addons that may read stories learn which one is open. */
  tell(name: string, data: unknown): void {
    for (const run of this.running.values()) {
      const isStory = name.startsWith("story:");
      if (isStory && !run.approval.permissions.includes("chat:read")) continue;
      if (name === "lorebooks:changed" && !run.approval.permissions.includes("lorebooks:read")) {
        continue;
      }
      run.process?.send({ t: "event", name, d: data });
    }
  }

  storyChanged(chatId: string): void {
    if (chatId === this.openChatId) this.tell("story:changed", { chatId });
  }

  private async stateAt(
    run: RunningAddon,
    chatId: string,
    messageId: string | null | undefined,
  ): Promise<State> {
    const saved = await readNodeState(this.store, chatId, run.id, messageId);
    if (!saved) return {};
    return this.upgraded(run, saved.state as JsonValue, saved.dataVersion);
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

  private wire(
    run: RunningAddon,
    story: Story,
    input: {
      messageId: string | null;
      speakerId?: string | null;
      userText?: string;
      state: State;
      mayRead?: boolean;
    },
  ) {
    const mayRead = input.mayRead ?? run.approval.permissions.includes("chat:read");
    const messages: ChatMessage[] = mayRead ? sdkMessages(story) : [];
    return {
      chatId: story.chat.id,
      messageId: input.messageId,
      participants: sdkParticipants(story.cast),
      speakerId: input.speakerId ?? null,
      messages,
      userText: mayRead ? (input.userText ?? "") : "",
      ...(input.state.value !== undefined && { state: input.state.value }),
      ...(input.state.isTooOld && { isStateTooOld: true }),
    };
  }

  /** Runs one piece of work. Story work waits for its turn, and its time limit starts then. */
  async perform(
    run: RunningAddon,
    work: Work,
    method: string,
    args: unknown,
    limit: number,
    signal?: AbortSignal,
  ): Promise<{ r: unknown; s?: unknown }> {
    const go = async () => {
      signal?.throwIfAborted();
      if (!run.process || run.process.isDead) throw new Error("The addon stopped");
      if (signal) work.signal = signal;
      run.work.add(work);
      try {
        return await run.process.call(method, args, limit, signal);
      } finally {
        run.work.delete(work);
      }
    };
    if (work.kind === "screen" || work.kind === "other") return go();
    const result = run.queue.then(go);
    run.queue = result.catch(() => undefined);
    return result;
  }

  private static takeState(state: State, result: { s?: unknown }): void {
    if (!("s" in result)) return;
    if (JSON.stringify(result.s).length > MAX_STATE) {
      throw new AddonError("LIMIT", "The addon's state for a message is larger than 256 KB");
    }
    state.value = result.s === null ? undefined : (result.s as JsonValue);
    state.isChanged = true;
  }

  /** Enabled addons in the user's order, started when needed. One that fails is left out. */
  private async active(): Promise<RunningAddon[]> {
    if (!this.sandbox) return [];
    const { addonOrder } = await readSettings(this.store);
    const rows = await this.rows("isEnabled = 1");
    const at = (id: string) => {
      const index = addonOrder.indexOf(id);
      return index < 0 ? addonOrder.length : index;
    };
    rows.sort((a, b) => at(a.id) - at(b.id));
    const runs = await Promise.all(rows.map((row) => this.ready(row.id).catch(() => undefined)));
    return runs.filter((run): run is RunningAddon => run?.registered !== undefined);
  }

  private async memoryAddon(runs: readonly RunningAddon[]): Promise<RunningAddon | undefined> {
    const { addonSlots } = await readSettings(this.store);
    return runs.find((run) => run.id === addonSlots.memory && run.registered?.memory);
  }

  beginTurn(chatId: string, turnId: string, signal: AbortSignal): AddonTurn {
    const states = new Map<string, State>();
    let runs: Promise<RunningAddon[]> | undefined;
    const active = () => {
      runs ??= this.active();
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

    return {
      preTurn: async ({ story, userText, speakerId }) => {
        const result: { speakerId?: string; cancel?: string } = {};
        for (const run of await active()) {
          if (!run.registered?.hooks.preTurn) continue;
          try {
            const state = await stateOf(run, story.leafId);
            const wire = this.wire(run, story, {
              messageId: null,
              speakerId: speakerId ?? result.speakerId,
              userText,
              state,
            });
            const answer = await this.perform(
              run,
              { kind: "preTurn", chatId, turnId },
              "preTurn",
              { story: wire },
              LIMIT.preTurn,
              signal,
            );
            const given = PreTurnSchema.parse(answer.r ?? {});
            Addons.takeState(state, answer);
            if (given.cancel !== undefined) {
              return { cancel: `${run.manifest.name}: ${given.cancel}` };
            }
            if (given.speakerId) result.speakerId = given.speakerId;
          } catch (error) {
            skip(run, error);
          }
        }
        return result;
      },

      inject: async ({ story, speakerId, isPreview }) => {
        const all = await active();
        const memory = await this.memoryAddon(all);
        const given = await Promise.all(
          all.map(async (run): Promise<Injection[]> => {
            const isMemory = run === memory;
            if (!run.registered?.hooks.inject && !isMemory) return [];
            try {
              const state = await stateOf(run, story.leafId);
              const found: Injection["injection"][] = [];
              for (const method of ["inject", "recall"] as const) {
                if (method === "inject" ? !run.registered?.hooks.inject : !isMemory) continue;
                const answer = await this.perform(
                  run,
                  { kind: "inject", chatId, turnId },
                  method,
                  {
                    story: this.wire(run, story, {
                      messageId: null,
                      speakerId,
                      userText: "",
                      state,
                      ...(method === "recall" && { mayRead: true }),
                    }),
                    isPreview,
                  },
                  LIMIT.inject,
                  signal,
                );
                found.push(...InjectionsSchema.parse(answer.r ?? []));
              }
              return this.fitPrompt(run, found);
            } catch (error) {
              skip(run, error);
              return [];
            }
          }),
        );
        const sorted = given
          .flat()
          .sort((a, b) => (b.injection.priority ?? 0) - (a.injection.priority ?? 0));
        const kept = keepWithin(sorted, ALL_PROMPT_TOKENS);
        if (kept.length < sorted.length && !isPreview) {
          this.events.emit("notice", { chatId, code: "ADDON_TEXT_LEFT_OUT" });
        }
        return kept;
      },

      tools: async ({ story, speakerId }) => {
        const found: TurnTool[] = [];
        const isTaken = (name: string) => found.some((t) => t.tool.name === name);
        for (const run of await active()) {
          const tools = run.registered?.tools ?? [];
          if (tools.length === 0) continue;
          try {
            const state = await stateOf(run, story.leafId);
            const wire = () =>
              this.wire(run, story, { messageId: null, speakerId, userText: "", state });
            let on = tools.map((tool) => tool.name);
            if (tools.some((tool) => tool.hasCheck)) {
              const answer = await this.perform(
                run,
                { kind: "inject", chatId, turnId },
                "enabledTools",
                { story: wire() },
                LIMIT.inject,
                signal,
              );
              on = Array.isArray(answer.r) ? answer.r.map(String) : [];
            }
            for (const tool of tools.filter((t) => on.includes(t.name))) {
              const listed = run.manifest.tools.find((t) => t.name === tool.name);
              if (!listed) continue;
              found.push({
                addonId: run.id,
                label: listed.label,
                tool: {
                  name: nameOfTool(run.id, tool.name, isTaken),
                  label: listed.label,
                  description: listed.description,
                  parameters: tool.parameters,
                  executionMode: "sequential",
                  execute: async (_id, args, stop) => {
                    const answer = await this.perform(
                      run,
                      { kind: "tool", chatId, turnId },
                      "tool",
                      { name: tool.name, args, story: wire() },
                      LIMIT.tool,
                      stop ?? signal,
                    );
                    const result = ToolResultSchema.parse(answer.r);
                    if (!result.isError) Addons.takeState(state, answer);
                    return {
                      content: [{ type: "text", text: result.text }],
                      details: result.view,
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
        return found;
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
              state.value ?? null,
              run.manifest.stateVersion,
            ),
          ];
        }),

      postTurn: async ({ messageId, signal: skipped }) => {
        const all = await active();
        const memory = await this.memoryAddon(all);
        const busy = all.filter(
          (run) =>
            run.registered?.hooks.postTurn || (run === memory && run.registered?.memory?.learns),
        );
        for (const run of all) if (states.has(run.id)) this.refresh(run);
        if (busy.length === 0) return;
        const story = await loadStory(this.store, chatId, messageId);
        for (const run of busy) {
          if (skipped.aborted) return;
          const methods = [
            ...(run.registered?.hooks.postTurn ? ["postTurn"] : []),
            ...(run === memory && run.registered?.memory?.learns ? ["learn"] : []),
          ];
          for (const method of methods) {
            try {
              const state = await this.stateAt(run, chatId, messageId);
              const answer = await this.perform(
                run,
                { kind: "postTurn", chatId, turnId },
                method,
                {
                  story: this.wire(run, story, {
                    messageId,
                    speakerId: story.messages.at(-1)?.participantId ?? null,
                    state,
                    ...(method === "learn" && { mayRead: true }),
                  }),
                },
                LIMIT.postTurn,
                skipped,
              );
              Addons.takeState(state, answer);
              if (state.isChanged) await this.saveState(run, chatId, messageId, state);
            } catch (error) {
              if (skipped.aborted) return;
              skip(run, error);
            }
          }
        }
      },
    };
  }

  /** Whole texts, most important first, until the addon's share is used up. */
  private fitPrompt(run: RunningAddon, given: Injection["injection"][]): Injection[] {
    const fitting = given
      .filter(
        (i) => i.content.trim() && estimateTokens(i.content) <= (i.maxTokens ?? Number.MAX_VALUE),
      )
      .map((injection) => ({ addonId: run.id, injection }))
      .sort((a, b) => (b.injection.priority ?? 0) - (a.injection.priority ?? 0));
    return keepWithin(fitting, run.approval.limits.promptTokens);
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
        state.value ?? null,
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
   * Something the user pressed, or a drawing. State changes are saved at the message a card belongs
   * to, or at the newest one, and never while a reply is being written.
   */
  private async inStory(
    run: RunningAddon,
    input: { chatId: string | null; messageId?: string | null },
    work: Work["kind"],
    method: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    const isPress = work === "press";
    try {
      if (!input.chatId) {
        const { r } = await this.perform(
          run,
          { kind: work, chatId: null },
          method,
          { ...args, story: null },
          isPress ? LIMIT.press : LIMIT.screen,
        );
        return r;
      }
      const { chatId } = input;
      const story = await loadStory(this.store, chatId, input.messageId ?? undefined);
      const at = input.messageId ?? story.leafId;
      const state = await this.stateAt(run, chatId, at);
      const answer = await this.perform(
        run,
        { kind: work, chatId },
        method,
        {
          ...args,
          story: this.wire(run, story, { messageId: input.messageId ?? null, state }),
        },
        isPress ? LIMIT.press : LIMIT.screen,
      );
      if (isPress && "s" in answer) {
        if (this.turns.activeIn(chatId)) {
          throw new EngineError("BUSY", "Wait for the reply to finish, then try again");
        }
        const now = await loadStory(this.store, chatId);
        if (at !== null && !now.tree.pathTo(now.leafId).some((row) => row.id === at)) {
          throw new EngineError("NOT_FOUND", "The story moved on. Try again");
        }
        Addons.takeState(state, answer);
        await this.saveState(run, chatId, at, state);
      }
      return answer.r;
    } catch (error) {
      throw this.fail(run, error);
    }
  }

  async press(input: {
    addonId: string;
    buttonId: string;
    chatId: string;
    messageId?: string;
  }): Promise<void> {
    const run = await this.get(input.addonId);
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

  async card(input: {
    addonId: string;
    cardId: string;
    chatId: string;
    messageId?: string;
  }): Promise<View | null> {
    const run = await this.get(input.addonId);
    return this.view(run, await this.inStory(run, input, "screen", "card", { id: input.cardId }));
  }

  async cardAction(input: {
    addonId: string;
    cardId: string;
    chatId: string;
    messageId?: string;
    action: AddonAction;
  }): Promise<void> {
    const run = await this.get(input.addonId);
    const { cardId: id, action } = input;
    await this.inStory(run, input, "press", "cardAction", { id, action });
    this.refresh(run);
  }

  async panel(input: {
    addonId: string;
    panelId: string;
    chatId: string | null;
  }): Promise<View | null> {
    const run = await this.get(input.addonId);
    return this.view(run, await this.inStory(run, input, "screen", "panel", { id: input.panelId }));
  }

  async panelAction(input: {
    addonId: string;
    panelId: string;
    chatId: string | null;
    action: AddonAction;
  }): Promise<void> {
    const run = await this.get(input.addonId);
    const { panelId: id, action } = input;
    await this.inStory(run, input, "press", "panelAction", { id, action });
    this.refresh(run);
  }

  /** Runs `/name args`. What it gives back goes into the story under the addon's name. */
  async command(input: {
    addonId: string;
    name: string;
    args: string;
    chatId: string;
  }): Promise<void> {
    const run = await this.get(input.addonId);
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
    given: { text?: string; view?: View },
  ): Promise<void> {
    if (!given.text?.trim() && !given.view) return;
    if (this.turns.activeIn(chatId)) throw new AddonError("BUSY", "A reply is being written");
    const { name } = run.manifest;
    const parts: MessagePart[] = [
      { type: "addon", addonId: run.id, name, ...(given.view && { view: given.view }) },
      { type: "text", text: given.text?.trim() ?? "" },
    ];
    await addMessage(this.store, chatId, {
      role: "system",
      participantId: null,
      parts,
      status: "complete",
    });
    this.events.changed("messages", chatId);
  }

  async asset(input: { addonId: string; path: string }): Promise<Blob> {
    const row = await this.row(input.addonId);
    return assetBlob(this.running.get(row.id)?.pkg ?? (await this.packageOf(row)), input.path);
  }

  /** The code of a self-drawn panel, for the screen to open in a closed-off frame. */
  async ownPanel(input: { addonId: string }) {
    const run = await this.get(input.addonId);
    if (!run.pkg.panel || !run.approval.hasPanel) {
      throw new EngineError("NOT_FOUND", "This addon has no panel of its own");
    }
    const { js, css } = run.pkg.panel;
    const assets = Object.fromEntries(
      [...run.pkg.assets.keys()].map((path) => [path, assetBlob(run.pkg, path)]),
    );
    return { title: run.manifest.panel?.title ?? run.manifest.name, code: js, css, assets };
  }

  panelMessage(input: { addonId: string; data: JsonValue }): void {
    this.running.get(input.addonId)?.process?.send({ t: "panel", d: input.data });
  }

  // Settings

  async settings(addonId: string) {
    const run = await this.get(addonId);
    const values = await this.settingValues(run);
    const secrets = await this.platform.addonSecrets.list(addonId);
    return {
      fields: (run.registered?.fields ?? []) as SettingsField[],
      values,
      savedSecrets: secrets.map((secret) => secret.name),
    };
  }

  async settingValues(run: RunningAddon): Promise<Record<string, JsonValue>> {
    const saved = await this.readPrivate(run.id, "$settings");
    const servers = await this.readPrivate(run.id, "$servers");
    const values: Record<string, JsonValue> = {};
    for (const field of run.registered?.fields ?? []) {
      if (field.kind === "secret") continue;
      const from = field.kind === "server" ? servers : saved;
      const value = from[field.name] ?? ("value" in field ? field.value : undefined);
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
    }
    await store.batch(
      [["$settings", saved] as const, ["$servers", servers] as const].map(([key, value]) => ({
        sql: `INSERT INTO addon_storage (addonId, scope, key, valueJson, updatedAt) VALUES (?, 'kv', ?, ?, ?)
              ON CONFLICT (addonId, scope, key) DO UPDATE SET valueJson = excluded.valueJson, updatedAt = excluded.updatedAt`,
        params: [run.id, key, JSON.stringify(value), store.now()],
      })),
    );
    run.process?.send({ t: "event", name: "settings:changed", d: {} });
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
