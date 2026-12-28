import type { HttpRequest, JsonValue, Lorebook as SdkLorebook } from "@thelazyinn/sdk";
import { z } from "zod";
import { base64ToBytes, bytesToBase64 } from "../cards/base64.js";
import type { ModelRef } from "../engine/ai.js";
import { type Decided, decide } from "../engine/decide.js";
import { EngineError, toEngineError } from "../engine/errors.js";
import type { Lorebook } from "../engine/library.js";
import { estimateTokens, loadStory, sdkMessages, sdkParticipants } from "../engine/prompt.js";
import { readSettings } from "../engine/settings.js";
import { storeFile } from "../library/characters.js";
import { validatePresetV1 } from "../presets/schema.js";
import { safeFileName } from "../stories/export.js";
import { StoryTree } from "../stories/tree.js";
import type { Addons, RunningAddon, Spending, Work } from "./host.js";
import { type Approval, hostMatches } from "./manifest.js";
import { AddonError, ViewSchema } from "./protocol.js";

export type CallContext = {
  host: Addons;
  run: RunningAddon;
  job: Work | undefined;
  openChatId: string | null;
  askToKeep(what: "preset" | "lorebook", itemName: string): Promise<boolean>;
};
type Handler = (context: CallContext, args: unknown[]) => Promise<unknown>;

const MAX_VALUE = 1024 ** 2;
const MAX_STORAGE = 50 * 1024 ** 2;
const MAX_PICTURE_BYTES = 18 * 1024 * 1024;
const HOUR = 3_600_000;
const DECIDE_TIME = 30_000;
/** What a picture counts for against the addon's hourly limit. */
const PICTURE_TOKENS = 30_000;
/** Reading a letter aloud costs far more than writing it. */
const TOKENS_PER_LETTER_READ = 5;
const DECIDE_ANSWER_TOKENS = 2_048;

function matchesImageMagic(
  bytes: Uint8Array,
  mimeType: "image/png" | "image/jpeg" | "image/webp",
): boolean {
  if (mimeType === "image/png") {
    return (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }
  if (mimeType === "image/jpeg") {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  return (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  );
}

const need = (context: CallContext, permission: Approval["permissions"][number]) => {
  if (!context.run.approval.permissions.includes(permission)) {
    throw new AddonError("PERMISSION_DENIED", `The addon didn't ask for ${permission}`);
  }
};
const check = <T>(schema: z.ZodType<T>, value: unknown): T => {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  throw new AddonError("VALIDATION_ERROR", `${issue?.path.join(".")} ${issue?.message}`.trim());
};
/** The reply's own work in this addon mustn't wait for the job that asked for the reply. */
const startsTurn = ({ job }: CallContext, chatId: string) => {
  if (job) job.startedTurnIn = chatId;
};
/** `inject` has to be quick, so nothing in it may wait for the AI or the internet. */
const notWhileInjecting = ({ job }: CallContext) => {
  if (job?.kind === "inject") {
    throw new AddonError("PERMISSION_DENIED", "Not while adding to the prompt");
  }
};

const name = z.string().min(1).max(200);
const key = name.refine((value) => !value.startsWith("$"), "keys can't start with $");
const secretName = z.string().regex(/^[A-Za-z][\w-]{0,59}$/);
const pictureSchema = z.object({
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  alt: z.string().max(500).optional(),
});

const storage = (scope: "kv" | "local"): Record<string, Handler> => ({
  [`${scope}.get`]: async ({ host, run }, [k]) => {
    const row = await host.store.one<{ valueJson: string; dataVersion: number }>(
      "SELECT valueJson, dataVersion FROM addon_storage WHERE addonId = ? AND scope = ? AND key = ?",
      [run.id, scope, check(key, k)],
    );
    if (!row) return undefined;
    const state = await host.upgraded(run, JSON.parse(row.valueJson), row.dataVersion);
    if (state.isTooOld) throw new AddonError("STATE_TOO_OLD", "This value needs a converter");
    return state.value;
  },
  [`${scope}.set`]: async ({ host, run }, [k, value]) => {
    const json = JSON.stringify(value ?? null);
    if (json.length > MAX_VALUE) throw new AddonError("LIMIT", "A value can be at most 1 MB");
    const used = await host.store.one<{ size: number }>(
      "SELECT coalesce(sum(length(valueJson)), 0) AS size FROM addon_storage WHERE addonId = ? AND NOT (scope = ? AND key = ?)",
      [run.id, scope, check(key, k)],
    );
    if ((used?.size ?? 0) + json.length > MAX_STORAGE) {
      throw new AddonError("LIMIT", "The addon's storage is full");
    }
    await host.store.batch([
      {
        sql: `INSERT INTO addon_storage (addonId, scope, key, valueJson, dataVersion, updatedAt) VALUES (?, ?, ?, ?, ?, ?)
              ON CONFLICT (addonId, scope, key) DO UPDATE SET valueJson = excluded.valueJson, dataVersion = excluded.dataVersion, updatedAt = excluded.updatedAt`,
        params: [run.id, scope, check(key, k), json, run.manifest.stateVersion, host.store.now()],
      },
    ]);
  },
  [`${scope}.delete`]: async ({ host, run }, [k]) => {
    await host.store.batch([
      {
        sql: "DELETE FROM addon_storage WHERE addonId = ? AND scope = ? AND key = ?",
        params: [run.id, scope, check(key, k)],
      },
    ]);
  },
  [`${scope}.keys`]: async ({ host, run }) =>
    (
      await host.store.all<{ key: string }>(
        "SELECT key FROM addon_storage WHERE addonId = ? AND scope = ? AND key NOT LIKE '$%' ORDER BY key",
        [run.id, scope],
      )
    ).map((row) => row.key),
});

/** Takes one AI call from the addon's allowance, or fails and tells the user. */
function spend({ host, run, job }: CallContext, tokens: number): Spending {
  const now = host.store.now();
  const { limits } = run.approval;
  const { spending } = run;
  while (spending[0] && now - spending[0].at >= HOUR) spending.shift();
  const during = job?.turnId ?? (job?.kind === "press" ? job.id : undefined);
  const together = spending.filter((entry) => during && entry.during === during).length;
  const used = spending.reduce((sum, entry) => sum + entry.tokens, 0);
  if (
    together >= limits.callsPerTurn ||
    spending.length >= limits.callsPerHour ||
    used + tokens > limits.tokensPerHour
  ) {
    host.events.emit("notice", {
      addonId: run.id,
      code: "ADDON_LIMIT",
      details: { name: run.manifest.name },
    });
    throw new AddonError("LIMIT", "The addon used up its AI requests for now");
  }
  const entry: Spending = { at: now, tokens, ...(during && { during }) };
  spending.push(entry);
  host.saveSpending(run);
  return entry;
}

function unspend({ host, run }: CallContext, entry: Spending): void {
  const index = run.spending.indexOf(entry);
  if (index >= 0) {
    run.spending.splice(index, 1);
    host.saveSpending(run);
  }
}

const toSdkBook = (book: Lorebook): SdkLorebook => book as unknown as SdkLorebook;
const entrySchema = z.object({
  name: z.string().max(500),
  content: z.string().max(500_000),
  keys: z.array(z.string().max(2_000)).max(500),
  isEnabled: z.boolean(),
  rules: z.record(z.string(), z.json()),
  priority: z.int(),
  extras: z.record(z.string(), z.json()).optional(),
});
const bookSchema = z.object({
  id: name.optional(),
  name: z.string().trim().min(1).max(200),
  description: z.string().max(20_000),
  isGlobal: z.boolean(),
  isEnabled: z.boolean(),
  scanDepth: z.int().min(0).nullable(),
  tokenBudget: z.int().min(0).nullable(),
  recursiveScanning: z.boolean(),
  entries: z.array(entrySchema).max(5_000),
});

const headers = z.record(z.string().regex(/^[\w-]{1,100}$/), z.string().max(20_000));
const requestSchema: z.ZodType<HttpRequest> = z.object({
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]).optional(),
  headers: headers.optional(),
  secretHeaders: z.record(z.string().regex(/^[\w-]{1,100}$/), secretName).optional(),
  body: z.string().optional(),
});

const openStoryId = async (context: CallContext): Promise<string> => {
  if (!context.run.manifest.worksIn.includes("story")) {
    throw new AddonError("NOT_FOUND", "No story is open");
  }
  const chatId = context.job?.chatId ?? context.openChatId;
  if (!chatId) throw new AddonError("NOT_FOUND", "No story is open");
  if (!(await context.host.isEnabledInStory(context.run.id, chatId))) {
    throw new AddonError("NOT_FOUND", "No story is open");
  }
  return chatId;
};

const requireChats = (context: CallContext) => {
  const chats = context.host.chats;
  if (!chats) throw new AddonError("INTERNAL_ERROR", "Stories aren't ready");
  return chats;
};

async function resolvePictures(
  context: CallContext,
  pictures: readonly { hash: string; alt?: string }[] | undefined,
): Promise<{ hash: string; mimeType: string; alt?: string }[]> {
  if (!pictures?.length) return [];
  const out: { hash: string; mimeType: string; alt?: string }[] = [];
  for (const pic of pictures) {
    const row = await context.host.store.one<{ mimeType: string }>(
      "SELECT mimeType FROM files WHERE hash = ?",
      [pic.hash],
    );
    if (!row) throw new AddonError("NOT_FOUND", "The picture doesn't exist");
    out.push({ hash: pic.hash, mimeType: row.mimeType, ...(pic.alt && { alt: pic.alt }) });
  }
  return out;
}

function encodeModelRef(connectionId: string | null, modelId: string | null): string | null {
  return connectionId && modelId ? `${connectionId}::${modelId}` : null;
}

async function resolveModelRef(context: CallContext, raw: string | null): Promise<ModelRef | null> {
  if (raw === null) return null;
  const split = raw.indexOf("::");
  if (split <= 0) throw new AddonError("VALIDATION_ERROR", "Not a valid model id");
  const connectionId = raw.slice(0, split);
  const modelId = raw.slice(split + 2);
  const row = await context.host.store.one(
    "SELECT 1 FROM model_catalog WHERE connectionId = ? AND modelId = ?",
    [connectionId, modelId],
  );
  if (!row) throw new AddonError("NOT_FOUND", "That model doesn't exist");
  return { connectionId, modelId };
}

function toAddonError(error: unknown): AddonError {
  if (error instanceof AddonError) return error;
  if (error instanceof EngineError) {
    const map: Record<string, AddonError["code"]> = {
      BUSY: "BUSY",
      NOT_FOUND: "NOT_FOUND",
      CHARACTER_MISSING: "NOT_FOUND",
      INVALID: "VALIDATION_ERROR",
      INVALID_FILE: "VALIDATION_ERROR",
      ADDON_CANCELLED: "ABORTED",
      STORY_TOO_LARGE: "LIMIT",
      FIXED_PARTS_TOO_LARGE: "LIMIT",
      NO_MODEL: "AI_UNAVAILABLE",
      NOT_SUPPORTED: "AI_UNAVAILABLE",
      KEY_MISSING: "AI_UNAVAILABLE",
      KEY_REFUSED: "AI_UNAVAILABLE",
      KEY_NOT_ALLOWED: "AI_UNAVAILABLE",
      NO_CREDIT: "AI_UNAVAILABLE",
      CREDIT_IN_USE: "AI_UNAVAILABLE",
      SPENDING_LIMIT: "AI_UNAVAILABLE",
      RATE_LIMITED: "AI_UNAVAILABLE",
      DAILY_LIMIT: "AI_UNAVAILABLE",
      PROVIDER_ERROR: "AI_UNAVAILABLE",
      MODEL_NOT_FOUND: "AI_UNAVAILABLE",
      OFFLINE_OR_BLOCKED: "AI_UNAVAILABLE",
      REFUSED: "AI_UNAVAILABLE",
      EMPTY_REPLY: "AI_UNAVAILABLE",
    };
    return new AddonError(map[error.code] ?? "INTERNAL_ERROR", error.message);
  }
  return new AddonError("INTERNAL_ERROR", error instanceof Error ? error.message : String(error));
}

const mayReadStory = ({ job, openChatId }: CallContext, chatId: string) =>
  chatId === openChatId || job?.chatId === chatId;

async function readOwnOrAllowedPicture(
  context: CallContext,
  rawPicture: unknown,
): Promise<{ data: string; mimeType: string }> {
  const { hash } = check(pictureSchema, rawPicture);
  const owned = await context.host.store.one(
    "SELECT 1 FROM addon_files WHERE addonId = ? AND hash = ?",
    [context.run.id, hash],
  );
  const permissions = context.run.approval.permissions;
  const isPortrait =
    !owned &&
    !permissions.includes("story.read") &&
    permissions.includes("library.read") &&
    (await context.host.store.one(
      `SELECT 1 FROM characters WHERE avatarHash = ?1
       UNION SELECT 1 FROM personas WHERE avatarHash = ?1
       UNION SELECT 1 FROM chat_participants WHERE avatarHash = ?1
       UNION SELECT 1 FROM pictures WHERE hash = ?1 AND kind = 'portrait'`,
      [hash],
    ));
  if (!owned && !isPortrait) need(context, "story.read");
  const row = await context.host.store.one<{ mimeType: string }>(
    "SELECT mimeType FROM files WHERE hash = ?",
    [hash],
  );
  const blob = await context.host.platform.files.get(hash);
  if (!row || !blob) throw new AddonError("NOT_FOUND", "The picture doesn't exist");
  return {
    data: bytesToBase64(new Uint8Array(await blob.arrayBuffer())),
    mimeType: row.mimeType,
  };
}

const HANDLERS: Record<string, Handler> = {
  ...storage("kv"),
  ...storage("local"),

  "settings.get": ({ host, run }, [chatId]) =>
    host.settingValues(run, chatId === undefined ? undefined : check(name, chatId)),

  "ui.open": async (context, [rawId, data, rawOptions]) => {
    const id = check(name, rawId);
    const options = check(
      z.object({
        as: z.enum(["floating", "popup", "side", "full"]).optional(),
        title: z.string().max(120).optional(),
        width: z.number().min(120).max(2_400).optional(),
        height: z.number().min(120).max(2_000).optional(),
        remember: z.boolean().optional(),
      }),
      rawOptions ?? {},
    );
    return context.host.openWindow(
      context.run,
      context.job,
      id,
      (data ?? null) as JsonValue,
      options,
    );
  },

  "ui.saveFile": async (context, [file]) => {
    const { host, job } = context;
    const {
      name: fileName,
      text,
      picture,
    } = check(
      z.object({
        name,
        text: z.string().max(20_000_000).optional(),
        picture: pictureSchema.optional(),
      }),
      file,
    );
    if (job?.kind !== "press") {
      throw new AddonError("PERMISSION_DENIED", "Only right after the user presses something");
    }
    if (picture) {
      const { data, mimeType } = await readOwnOrAllowedPicture(context, picture);
      const ext = mimeType === "image/jpeg" ? ".jpg" : mimeType === "image/webp" ? ".webp" : ".png";
      const base = fileName.replace(/\.[^.]+$/, "");
      await host.platform.saveFile({
        name: `${safeFileName(base, "picture")}${ext}`,
        content: new Blob([base64ToBytes(data) as BlobPart], { type: mimeType }),
      });
      return;
    }
    if (!text) throw new AddonError("VALIDATION_ERROR", "Provide text or a picture to save");
    const dot = fileName.lastIndexOf(".");
    const ending =
      dot > 0
        ? fileName
            .slice(dot)
            .replace(/[^.\w]/g, "")
            .slice(0, 10)
        : ".txt";
    const base = dot > 0 ? fileName.slice(0, dot) : fileName;
    await host.platform.saveFile({
      name: `${safeFileName(base, "file")}${/^\.(json|txt|md|csv)$/i.test(ending) ? ending : ".txt"}`,
      content: new Blob([text], { type: "text/plain" }),
    });
  },

  "story.run": async (context, [rawRunId]) => {
    if (!context.run.manifest.worksIn.includes("story")) {
      throw new AddonError("NOT_FOUND", "No story is open");
    }
    const chatId = await openStoryId(context);
    if (context.host.turns.activeIn(chatId)) {
      throw new AddonError("BUSY", "A reply is already being written");
    }
    return context.host.runInStory(context.run, chatId, check(name, rawRunId), context.job);
  },

  "shared.get": async (context, [rawAddonId, rawName, hasStory]) => {
    const targetId = check(name, rawAddonId);
    const keyName = check(name, rawName);
    const chatId = hasStory ? await openStoryId(context) : null;
    return context.host.sharedGet(context.run, targetId, keyName, chatId);
  },

  "shared.change": async (context, [rawAddonId, rawName, value, hasStory]) => {
    const targetId = check(name, rawAddonId);
    const keyName = check(name, rawName);
    const chatId = hasStory ? await openStoryId(context) : null;
    return context.host.sharedChange(
      context.run,
      targetId,
      keyName,
      (value ?? null) as JsonValue,
      chatId,
    );
  },

  "shared.call": async (context, [rawAddonId, rawName, input]) => {
    const targetId = check(name, rawAddonId);
    const fnName = check(name, rawName);
    return context.host.sharedCall(context.run, targetId, fnName, (input ?? null) as JsonValue);
  },

  "ai.ask": async (context, [raw]) => {
    const { host, run, job } = context;
    need(context, "ai");
    notWhileInjecting(context);
    const request = check(
      z.object({
        model: z.enum(["helper", "main"]).default("helper"),
        system: z.string().max(400_000).default(""),
        prompt: z.string().min(1).max(2_000_000),
        maxTokens: z.int().min(1).max(64_000).optional(),
      }),
      raw,
    );
    const { mainModel, helperModel } = await readSettings(host.store);
    const ref = request.model === "helper" ? (helperModel ?? mainModel) : mainModel;
    if (!ref) throw new AddonError("AI_UNAVAILABLE", "No model is chosen yet");
    // The whole answer is set aside first, so many requests at once can't slip past the limit.
    const maxTokens = request.maxTokens ?? 2_048;
    const asked = estimateTokens(request.system + request.prompt);
    const entry = spend(context, asked + maxTokens);
    const chatId = job?.chatId ?? undefined;
    const signal = job?.signal;
    try {
      const text = await host.turns.ask({
        purpose: "addon",
        ref,
        system: request.system,
        text: request.prompt,
        addonId: run.id,
        ...(signal && { signal }),
        ...(chatId && { chatId }),
        maxTokens,
      });
      // Thinking isn't in the text, so a model's answer never counts as less than a tenth.
      entry.tokens = asked + Math.max(estimateTokens(text), Math.ceil(maxTokens / 10));
      host.saveSpending(run);
      return text;
    } catch (error) {
      // The address and the service's own words stay in the app.
      const code = error instanceof EngineError ? error.code : "INTERNAL";
      throw new AddonError("AI_UNAVAILABLE", `The AI didn't answer (${code})`);
    }
  },

  "ai.picture": async (context, [raw]) => {
    const { turns } = context.host;
    need(context, "ai");
    notWhileInjecting(context);
    const chatId = await openStoryId(context);
    const input = check(
      z.object({ messageId: name.optional(), what: z.string().max(2_000).optional() }),
      raw ?? {},
    );
    const messageId = input.messageId ?? (await loadStory(context.host.store, chatId)).leafId;
    const message =
      messageId &&
      (await context.host.store.one(
        "SELECT 1 FROM messages WHERE id = ? AND chatId = ? AND isDeleted = 0",
        [messageId, chatId],
      ));
    if (!messageId || !message) throw new AddonError("NOT_FOUND", "The message doesn't exist");
    if (!turns.studio) throw new AddonError("INTERNAL_ERROR", "Pictures aren't ready");
    await turns.studio.requirePainter();
    if (turns.isDrawing(chatId)) throw new AddonError("BUSY", "A picture is already being made");
    spend(context, PICTURE_TOKENS);
    void turns.illustrate(chatId, messageId, input.what);
  },
  "ai.readAloud": async (context, [raw]) => {
    const { host } = context;
    need(context, "ai");
    notWhileInjecting(context);
    const chatId = await openStoryId(context);
    // Only the story on the screen can play it.
    if (chatId !== context.openChatId) throw new AddonError("NOT_FOUND", "The story isn't open");
    const wanted = check(name.optional(), raw ?? undefined);
    const messageId = wanted ?? (await loadStory(host.store, chatId)).leafId;
    const message = await host.store.one<{ size: number }>(
      "SELECT length(searchText) AS size FROM messages WHERE id = ? AND chatId = ? AND isDeleted = 0",
      [messageId ?? "", chatId],
    );
    if (!messageId || !message) throw new AddonError("NOT_FOUND", "The message doesn't exist");
    if (!(await readSettings(host.store)).speechModel) {
      throw new AddonError("AI_UNAVAILABLE", "No voice is chosen in Settings");
    }
    spend(context, message.size * TOKENS_PER_LETTER_READ);
    host.events.emit("ui", { chatId, kind: "readAloud", messageId });
  },
  "ai.decide": async (context, [raw]) => {
    const { host, run, job } = context;
    need(context, "ai");
    notWhileInjecting(context);
    const word = z.string().min(1).max(100);
    const { state, questions } = check(
      z.object({
        state: z.string().max(400_000),
        questions: z
          .record(
            z.string().regex(/^[\w.-]{1,64}$/),
            z.object({
              question: z.string().min(1).max(2_000),
              options: z
                .record(word, z.string().min(1).max(1_000))
                .refine((all) => Object.keys(all).length >= 2 && Object.keys(all).length <= 26),
            }),
          )
          .refine((all) => Object.keys(all).length >= 1 && Object.keys(all).length <= 20),
      }),
      raw,
    );
    const settings = await readSettings(host.store);
    if (!(settings.decisionModel ?? settings.helperModel ?? settings.mainModel)) {
      throw new AddonError("AI_UNAVAILABLE", "No model is chosen yet");
    }
    const asked = estimateTokens(state + JSON.stringify(questions));
    const entry = spend(context, asked + DECIDE_ANSWER_TOKENS);
    const { answers, error } = await decide(
      { store: host.store, ai: host.turns.ai, turns: host.turns },
      {
        purpose: "addon",
        settings,
        fallback: settings.mainModel,
        state,
        keep: "end",
        questions,
        addonId: run.id,
        ...(job?.chatId && { chatId: job.chatId }),
        signal: AbortSignal.any([
          AbortSignal.timeout(DECIDE_TIME),
          ...(job?.signal ? [job.signal] : []),
        ]),
      },
    ).catch((failed: unknown): Decided => ({ answers: {}, error: toEngineError(failed) }));
    entry.tokens = asked + Math.ceil(DECIDE_ANSWER_TOKENS / 10);
    host.saveSpending(run);
    if (error) throw new AddonError("AI_UNAVAILABLE", `The AI didn't answer (${error.code})`);
    return Object.fromEntries(
      Object.keys(questions).map((name) => [name, answers[name]?.choice ?? null]),
    );
  },

  "secrets.set": async (context, [k, value, site]) => {
    need(context, "network");
    const target = check(name, site);
    if (!context.run.approval.hosts.includes(target)) {
      throw new AddonError("HOST_NOT_ALLOWED", `${target} isn't one of the addon's sites`);
    }
    const secret = check(z.string().min(1).max(20_000), value);
    const named = check(secretName, k);
    await context.host.platform.addonSecrets.set(context.run.id, named, secret, target);
    await context.host.syncSecret?.(context.run.id, named);
  },
  "secrets.has": async (context, [k]) => {
    need(context, "network");
    const wanted = check(secretName, k);
    return (await context.host.platform.addonSecrets.list(context.run.id)).some(
      (s) => s.name === wanted,
    );
  },
  "secrets.delete": async (context, [k]) => {
    need(context, "network");
    const named = check(secretName, k);
    await context.host.platform.addonSecrets.delete(context.run.id, named);
    await context.host.syncSecret?.(context.run.id, named);
  },
  "secrets.list": async (context) => {
    need(context, "network");
    return (await context.host.platform.addonSecrets.list(context.run.id)).map((s) => s.name);
  },

  "net.fetch": async (context, [rawUrl, rawRequest]) => {
    const { host, run } = context;
    need(context, "network");
    notWhileInjecting(context);
    const request = check(requestSchema, rawRequest ?? {});
    let url: URL;
    try {
      url = new URL(check(z.string().max(10_000), rawUrl));
    } catch {
      throw new AddonError("VALIDATION_ERROR", "Not a complete address");
    }
    const servers = await host.servers(run);
    const isServer = servers.includes(url.origin);
    if (!isServer && !hostMatches(run.approval.hosts, url.hostname)) {
      throw new AddonError("HOST_NOT_ALLOWED", `${url.hostname} isn't one of the addon's sites`);
    }
    const response = await host.platform.addonFetch({
      ...request,
      headers: request.headers ?? {},
      secretHeaders: request.secretHeaders ?? {},
      addonId: run.id,
      url: url.href,
      allowed: isServer ? [url.origin] : [url.hostname],
    });
    return {
      status: response.status,
      headers: Object.fromEntries(
        [...response.headers].filter(([header]) => !/^set-cookie/i.test(header)),
      ),
      body: bytesToBase64(new Uint8Array(await response.arrayBuffer())),
    };
  },

  "pictures.add": async (context, [rawData, rawMime, rawAlt]) => {
    const mimeType = check(z.enum(["image/png", "image/jpeg", "image/webp"]), rawMime);
    const alt = rawAlt == null ? undefined : check(z.string().max(500), rawAlt);
    const encoded = check(z.string().min(1), rawData);
    let bytes: Uint8Array;
    try {
      bytes = base64ToBytes(encoded);
    } catch {
      throw new AddonError("VALIDATION_ERROR", "Picture data isn't valid base64");
    }
    if (bytes.byteLength > MAX_PICTURE_BYTES) {
      throw new AddonError("LIMIT", "A picture can be at most 18 MB");
    }
    if (!matchesImageMagic(bytes, mimeType)) {
      throw new AddonError("VALIDATION_ERROR", "Picture bytes don't match the image format");
    }
    const saved = await storeFile(context.host.store, context.host.platform.files, bytes, mimeType);
    await context.host.store.batch([
      saved.statement,
      {
        sql: "INSERT INTO addon_files (addonId, hash, createdAt) VALUES (?, ?, ?) ON CONFLICT (addonId, hash) DO NOTHING",
        params: [context.run.id, saved.hash, context.host.store.now()],
      },
    ]);
    return { hash: saved.hash, ...(alt !== undefined && { alt }) };
  },
  "pictures.bytes": async (context, [rawPicture]) => {
    const { data } = await readOwnOrAllowedPicture(context, rawPicture);
    return data;
  },
  "frame.picture": (context, [rawPicture]) => readOwnOrAllowedPicture(context, rawPicture),

  // Library
  "library.character": async (context, [rawId]) => {
    need(context, "library.read");
    const id = check(name, rawId);
    const c = await context.host.library.character(id);
    const { nickname, description, personality, scenario, tags } = c;
    return { id, name: c.name, nickname, description, personality, scenario, tags };
  },
  "library.characters": async (context) => {
    need(context, "library.read");
    const list = await context.host.library.characters();
    return list.map((c) => ({
      id: c.id,
      name: c.name,
      tags: c.tags,
      portrait: c.avatarHash ? { hash: c.avatarHash } : null,
    }));
  },
  "library.personas": async (context) => {
    need(context, "library.read");
    const list = await context.host.library.personas();
    // Descriptions are left out on purpose (decision #108 review).
    return list.map((p) => ({
      id: p.id,
      name: p.name,
      portrait: p.avatarHash ? { hash: p.avatarHash } : null,
    }));
  },
  "library.presets.validate": async (_, [raw]) => validatePresetV1(raw),
  "library.presets.list": async (context) => {
    need(context, "library.read");
    return context.host.library.presets();
  },
  "library.presets.get": async (context, [id]) => {
    need(context, "library.read");
    return (await context.host.library.preset(check(name, id))).preset;
  },
  "library.presets.save": async (context, [preset, options]) => {
    const { host, run } = context;
    const { id } = check(z.object({ id: name.optional() }), options ?? {});
    const checked = validatePresetV1(preset);
    if (!checked.ok) {
      throw new AddonError("VALIDATION_ERROR", checked.issues[0]?.message ?? "Not a valid preset");
    }
    if (!run.approval.permissions.includes("library.write")) {
      if (id) need(context, "library.write");
      if (!(await context.askToKeep("preset", checked.preset.name))) {
        throw new AddonError("ABORTED", "The user didn't keep it");
      }
    }
    return host.library.savePreset({
      preset,
      origin: { addonId: run.id },
      by: { kind: "addon", addonId: run.id },
      ...(id && { id }),
    });
  },
  "library.presets.delete": async (context, [id]) => {
    need(context, "library.write");
    await context.host.library.deletePreset(check(name, id), {
      kind: "addon",
      addonId: context.run.id,
    });
  },
  "library.lorebooks.list": async (context) => {
    need(context, "library.read");
    const { library } = context.host;
    const books = await library.lorebooks();
    return Promise.all(books.map(async (book) => toSdkBook(await library.lorebook(book.id))));
  },
  "library.lorebooks.forStory": async (context, [rawId]) => {
    need(context, "library.read");
    const chatId = check(name, rawId);
    if (!mayReadStory(context, chatId)) {
      throw new AddonError("PERMISSION_DENIED", "Only for the story that is open");
    }
    if (!(await context.host.isEnabledInStory(context.run.id, chatId))) {
      throw new AddonError("NOT_FOUND", "No story is open");
    }
    return (await context.host.library.lorebooksFor(chatId)).map(toSdkBook);
  },
  "library.lorebooks.save": async (context, [raw]) => {
    need(context, "library.write");
    const book = check(bookSchema, raw);
    type Input = Parameters<typeof context.host.library.saveLorebook>[0];
    return context.host.library.saveLorebook({
      ...book,
      origin: { addonId: context.run.id },
      by: { kind: "addon", addonId: context.run.id },
    } as unknown as Input);
  },
  "library.lorebooks.delete": async (context, [id]) => {
    need(context, "library.write");
    await context.host.library.deleteLorebook(check(name, id), {
      kind: "addon",
      addonId: context.run.id,
    });
  },
  "preset.current": async (context) => {
    need(context, "prompt");
    if (!context.run.manifest.worksIn.includes("story")) return null;
    const chatId = context.job?.chatId ?? context.openChatId;
    if (!chatId) return null;
    if (!(await context.host.isEnabledInStory(context.run.id, chatId))) return null;
    return context.host.currentPresetForStory(chatId);
  },

  // Chat (all Section 5 controls with Section 15 permissions)
  "chat.current": async (context) => {
    if (!context.run.manifest.worksIn.includes("story")) return null;
    const chatId = context.job?.chatId ?? context.openChatId;
    if (!chatId) return null;
    if (!(await context.host.isEnabledInStory(context.run.id, chatId))) return null;
    const story = await loadStory(context.host.store, chatId);
    return {
      chatId: story.chat.id,
      title: story.chat.title,
      participants: sdkParticipants(story.cast),
    };
  },
  "chat.send": async (context, [raw]) => {
    need(context, "chat.control");
    notWhileInjecting(context);
    const chatId = await openStoryId(context);
    const input = check(
      z.object({
        text: z.string().max(200_000),
        pictures: z.array(pictureSchema).max(10).optional(),
      }),
      raw,
    );
    const files = await resolvePictures(context, input.pictures);
    if (!input.text.trim() && files.length === 0) {
      throw new AddonError("VALIDATION_ERROR", "Nothing to send");
    }
    const story = await loadStory(context.host.store, chatId);
    const words = sdkMessages(story).map((message) => message.text);
    words.push(input.text);
    if (context.host.turns.activeIn(chatId)) {
      throw new AddonError("BUSY", "A reply is already being written");
    }
    const entry = spend(context, estimateTokens(words.join("\n")) + 2_048);
    startsTurn(context, chatId);
    try {
      const { messageId } = await context.host.turns.send({
        chatId,
        text: input.text,
        files,
        by: { kind: "addon", addonId: context.run.id },
      });
      return { messageId };
    } catch (error) {
      if (context.job) context.job.startedTurnIn = undefined;
      unspend(context, entry);
      throw error;
    }
  },
  "chat.reply": async (context, [raw]) => {
    need(context, "chat.control");
    notWhileInjecting(context);
    const chatId = await openStoryId(context);
    const { speakerId } = check(z.object({ speakerId: name.optional() }), raw ?? {});
    const story = await loadStory(context.host.store, chatId);
    const words = sdkMessages(story).map((message) => message.text);
    if (context.host.turns.activeIn(chatId)) {
      throw new AddonError("BUSY", "A reply is already being written");
    }
    const entry = spend(context, estimateTokens(words.join("\n")) + 2_048);
    startsTurn(context, chatId);
    try {
      await context.host.turns.reply({
        chatId,
        ...(speakerId && { speakerId }),
        by: { kind: "addon", addonId: context.run.id },
      });
    } catch (error) {
      if (context.job) context.job.startedTurnIn = undefined;
      unspend(context, entry);
      throw error;
    }
  },
  "chat.regenerate": async (context, [rawMessageId, rawOptions]) => {
    need(context, "chat.control");
    notWhileInjecting(context);
    const chatId = await openStoryId(context);
    const messageId = check(name, rawMessageId);
    const { speakerId } = check(z.object({ speakerId: name.optional() }), rawOptions ?? {});
    const story = await loadStory(context.host.store, chatId);
    const words = sdkMessages(story).map((message) => message.text);
    if (context.host.turns.activeIn(chatId)) {
      throw new AddonError("BUSY", "A reply is already being written");
    }
    const entry = spend(context, estimateTokens(words.join("\n")) + 2_048);
    startsTurn(context, chatId);
    try {
      await context.host.turns.regenerate({
        chatId,
        messageId,
        ...(speakerId && { speakerId }),
        by: { kind: "addon", addonId: context.run.id },
      });
    } catch (error) {
      if (context.job) context.job.startedTurnIn = undefined;
      unspend(context, entry);
      throw error;
    }
  },
  "chat.continue": async (context, [rawMessageId]) => {
    need(context, "chat.control");
    notWhileInjecting(context);
    const chatId = await openStoryId(context);
    const messageId = check(name, rawMessageId);
    const story = await loadStory(context.host.store, chatId);
    const words = sdkMessages(story).map((message) => message.text);
    if (context.host.turns.activeIn(chatId)) {
      throw new AddonError("BUSY", "A reply is already being written");
    }
    const entry = spend(context, estimateTokens(words.join("\n")) + 2_048);
    startsTurn(context, chatId);
    try {
      await context.host.turns.continue({
        chatId,
        messageId,
        by: { kind: "addon", addonId: context.run.id },
      });
    } catch (error) {
      if (context.job) context.job.startedTurnIn = undefined;
      unspend(context, entry);
      throw error;
    }
  },
  "chat.stop": async (context) => {
    need(context, "chat.control");
    const chatId = await openStoryId(context);
    await context.host.turns.stop(chatId);
  },
  "chat.undo": async (context) => {
    need(context, "chat.control");
    notWhileInjecting(context);
    const chatId = await openStoryId(context);
    if (context.host.turns.activeIn(chatId)) {
      throw new AddonError("BUSY", "A reply is already being written");
    }
    const result = await context.host.turns.undo(chatId, {
      kind: "addon",
      addonId: context.run.id,
    });
    if (result) {
      const files = result.draftFiles.length
        ? await context.host.store.all<{ hash: string; mimeType: string }>(
            `SELECT hash, mimeType FROM files WHERE hash IN (${result.draftFiles.map(() => "?").join(",")})`,
            result.draftFiles,
          )
        : [];
      context.host.events.emit("composer", {
        chatId,
        kind: "set",
        text: result.draftText,
        files,
      });
    }
  },
  "chat.writeAsMe": async (context) => {
    need(context, "chat.control");
    notWhileInjecting(context);
    const chatId = await openStoryId(context);
    const story = await loadStory(context.host.store, chatId);
    const words = sdkMessages(story).map((message) => message.text);
    if (context.host.turns.activeIn(chatId)) {
      throw new AddonError("BUSY", "A reply is already being written");
    }
    const entry = spend(context, estimateTokens(words.join("\n")) + 2_048);
    startsTurn(context, chatId);
    try {
      await context.host.turns.writeAsMe({
        chatId,
        by: { kind: "addon", addonId: context.run.id },
      });
    } catch (error) {
      if (context.job) context.job.startedTurnIn = undefined;
      unspend(context, entry);
      throw error;
    }
  },
  "chat.skipAddons": async (context) => {
    need(context, "chat.control");
    const chatId = await openStoryId(context);
    await context.host.turns.skipAddons(chatId);
  },
  "chat.page": async (context, [raw]) => {
    need(context, "story.read");
    const chatId = await openStoryId(context);
    const opts = check(
      z.object({ before: name.optional(), count: z.int().min(1).max(100).optional() }),
      raw ?? {},
    );
    return context.host.readMessages(chatId, opts);
  },
  "chat.message": async (context, [rawMessageId]) => {
    need(context, "story.read");
    const chatId = await openStoryId(context);
    return context.host.readMessage(chatId, check(name, rawMessageId));
  },
  "chat.versions": async (context, [rawMessageId]) => {
    need(context, "story.read");
    const chatId = await openStoryId(context);
    const messageId = check(name, rawMessageId);
    const tree = await StoryTree.load(context.host.store, chatId);
    const target = tree.byId.get(messageId);
    if (!target || target.isDeleted) {
      throw new AddonError("NOT_FOUND", "The message doesn't exist");
    }
    const versions = tree.versions(messageId);
    const rows =
      versions.length === 0
        ? []
        : await context.host.store.all<{ id: string; searchText: string }>(
            `SELECT id, searchText FROM messages WHERE id IN (${versions.map(() => "?").join(",")})`,
            versions.map((v) => v.id),
          );
    const textById = new Map(rows.map((r) => [r.id, r.searchText]));
    return {
      index: Math.max(
        0,
        versions.findIndex((v) => v.id === messageId),
      ),
      texts: versions.map((v) => textById.get(v.id) ?? ""),
    };
  },
  "chat.add": async (context, [raw]) => {
    need(context, "story.write");
    notWhileInjecting(context);
    const chatId = await openStoryId(context);
    const msg = check(
      z.object({
        text: z.string().max(20_000).optional(),
        view: ViewSchema.optional(),
        pictures: z.array(pictureSchema).max(10).optional(),
      }),
      raw,
    );
    const files = await resolvePictures(context, msg.pictures);
    const messageId = await context.host.addMessage(context.run, chatId, {
      text: msg.text,
      view: msg.view,
      files,
    });
    return { messageId };
  },
  "chat.edit": async (context, [rawMessageId, rawText]) => {
    need(context, "story.write");
    notWhileInjecting(context);
    const chatId = await openStoryId(context);
    const messageId = check(name, rawMessageId);
    const newText = check(z.string().max(200_000), rawText);
    await requireChats(context).editMessage(
      { chatId, messageId, text: newText },
      { kind: "addon", addonId: context.run.id },
    );
  },
  "chat.delete": async (context, [rawMessageId]) => {
    need(context, "story.write");
    notWhileInjecting(context);
    const chatId = await openStoryId(context);
    const messageId = check(name, rawMessageId);
    await requireChats(context).deleteMessage(
      { chatId, messageId },
      { kind: "addon", addonId: context.run.id },
    );
    context.host.events.emit("notice", {
      chatId,
      addonId: context.run.id,
      code: "ADDON_DELETED_MESSAGE",
      details: { name: context.run.manifest.name, messageId, chatId },
    });
  },
  "chat.chooseVersion": async (context, [rawMessageId, rawIndex]) => {
    need(context, "story.write");
    notWhileInjecting(context);
    const chatId = await openStoryId(context);
    const messageId = check(name, rawMessageId);
    const index = check(z.int().min(0).max(10_000), rawIndex);
    const tree = await StoryTree.load(context.host.store, chatId);
    const target = tree.byId.get(messageId);
    if (!target || target.isDeleted) {
      throw new AddonError("NOT_FOUND", "The message doesn't exist");
    }
    const versions = tree.versions(messageId);
    const chosen = versions[index];
    if (!chosen) throw new AddonError("NOT_FOUND", "That version doesn't exist");
    await requireChats(context).selectMessage(
      { chatId, messageId: chosen.id },
      { kind: "addon", addonId: context.run.id },
    );
  },
  "chat.restore": async (context, [rawMessageId]) => {
    need(context, "story.write");
    notWhileInjecting(context);
    const chatId = await openStoryId(context);
    const messageId = check(name, rawMessageId);
    await requireChats(context).restoreMessage(
      { chatId, messageId },
      { kind: "addon", addonId: context.run.id },
    );
  },
  "chat.composer.get": async (context) => {
    need(context, "chat.control");
    need(context, "story.read");
    const chatId = await openStoryId(context);
    const row = await context.host.store.one<{ text: string; fileHashesJson: string }>(
      "SELECT text, fileHashesJson FROM drafts WHERE chatId = ?",
      [chatId],
    );
    if (!row) return { text: "", pictures: [] };
    const hashes = JSON.parse(row.fileHashesJson) as string[];
    return { text: row.text, pictures: hashes.map((hash) => ({ hash })) };
  },
  "chat.composer.set": async (context, [raw]) => {
    need(context, "chat.control");
    notWhileInjecting(context);
    const chatId = await openStoryId(context);
    const draft = check(
      z.object({
        text: z.string().max(200_000).optional(),
        pictures: z.array(pictureSchema).max(10).optional(),
      }),
      raw ?? {},
    );
    const current = await context.host.store.one<{ text: string; fileHashesJson: string }>(
      "SELECT text, fileHashesJson FROM drafts WHERE chatId = ?",
      [chatId],
    );
    const nextText = draft.text ?? current?.text ?? "";
    const nextHashes = draft.pictures
      ? (await resolvePictures(context, draft.pictures)).map((p) => p.hash)
      : (JSON.parse(current?.fileHashesJson ?? "[]") as string[]);
    await requireChats(context).saveDraft(
      { chatId, text: nextText, files: nextHashes },
      { kind: "addon", addonId: context.run.id },
    );
    const files = nextHashes.length
      ? await context.host.store.all<{ hash: string; mimeType: string }>(
          `SELECT hash, mimeType FROM files WHERE hash IN (${nextHashes.map(() => "?").join(",")})`,
          nextHashes,
        )
      : [];
    context.host.events.emit("composer", { chatId, kind: "set", text: nextText, files });
  },
  "chat.composer.insert": async (context, [rawText]) => {
    need(context, "chat.control");
    notWhileInjecting(context);
    const chatId = await openStoryId(context);
    const inserted = check(z.string().max(200_000), rawText);
    const current = await context.host.store.one<{ text: string; fileHashesJson: string }>(
      "SELECT text, fileHashesJson FROM drafts WHERE chatId = ?",
      [chatId],
    );
    const hashes = JSON.parse(current?.fileHashesJson ?? "[]") as string[];
    const nextText = `${current?.text ?? ""}${inserted}`;
    await requireChats(context).saveDraft(
      { chatId, text: nextText, files: hashes },
      { kind: "addon", addonId: context.run.id },
    );
    context.host.events.emit("composer", { chatId, kind: "insert", text: inserted });
  },
  "chat.composer.focus": async (context) => {
    need(context, "chat.control");
    const chatId = await openStoryId(context);
    context.host.events.emit("composer", { chatId, kind: "focus" });
  },
  "chat.cast.add": async (context, [rawCharacterId]) => {
    need(context, "story.write");
    notWhileInjecting(context);
    const chatId = await openStoryId(context);
    await requireChats(context).addCharacter(
      { chatId, characterId: check(name, rawCharacterId) },
      { kind: "addon", addonId: context.run.id },
    );
  },
  "chat.cast.remove": async (context, [rawParticipantId]) => {
    need(context, "story.write");
    notWhileInjecting(context);
    const chatId = await openStoryId(context);
    const id = check(name, rawParticipantId);
    const row = await context.host.store.one<{ kind: string; leftAt: number | null }>(
      "SELECT kind, leftAt FROM chat_participants WHERE id = ? AND chatId = ?",
      [id, chatId],
    );
    if (!row || row.leftAt !== null || row.kind === "human") {
      throw new AddonError("NOT_FOUND", "That person isn't in this story");
    }
    await requireChats(context).removeMember(
      { chatId, id },
      { kind: "addon", addonId: context.run.id },
    );
  },
  "chat.cast.replace": async (context, [rawParticipantId, rawCharacterId]) => {
    need(context, "story.write");
    notWhileInjecting(context);
    const chatId = await openStoryId(context);
    const id = check(name, rawParticipantId);
    const characterId = check(name, rawCharacterId);
    const row = await context.host.store.one(
      "SELECT 1 FROM chat_participants WHERE id = ? AND chatId = ? AND kind = 'ai'",
      [id, chatId],
    );
    if (!row) throw new AddonError("NOT_FOUND", "That character isn't in this story");
    await requireChats(context).replaceMember(
      { chatId, id, characterId },
      { kind: "addon", addonId: context.run.id },
    );
  },
  "chat.cast.reorder": async (context, [rawIds]) => {
    need(context, "story.write");
    notWhileInjecting(context);
    const chatId = await openStoryId(context);
    const ids = check(z.array(name).max(100), rawIds);
    const rows = await context.host.store.all<{ id: string }>(
      "SELECT id FROM chat_participants WHERE chatId = ?",
      [chatId],
    );
    const known = new Set(rows.map((r) => r.id));
    if (ids.some((id) => !known.has(id))) {
      throw new AddonError("NOT_FOUND", "One of those people isn't in this story");
    }
    await requireChats(context).reorderCast(
      { chatId, ids },
      { kind: "addon", addonId: context.run.id },
    );
  },
  "chat.cast.update": async (context, [rawParticipantId, rawChanges]) => {
    need(context, "story.write");
    notWhileInjecting(context);
    const chatId = await openStoryId(context);
    const id = check(name, rawParticipantId);
    const changes = check(
      z.object({
        isMuted: z.boolean().optional(),
        model: z.string().max(300).nullable().optional(),
      }),
      rawChanges ?? {},
    );
    const row = await context.host.store.one(
      "SELECT 1 FROM chat_participants WHERE id = ? AND chatId = ?",
      [id, chatId],
    );
    if (!row) throw new AddonError("NOT_FOUND", "That person isn't in this story");
    const model =
      changes.model === undefined ? undefined : await resolveModelRef(context, changes.model);
    await requireChats(context).updateMember(
      {
        chatId,
        id,
        ...(changes.isMuted !== undefined && { isMuted: changes.isMuted }),
        ...(model !== undefined && { model }),
      },
      { kind: "addon", addonId: context.run.id },
    );
  },
  "chat.cast.setPersona": async (context, [rawPersonaId]) => {
    need(context, "story.write");
    notWhileInjecting(context);
    const chatId = await openStoryId(context);
    const personaId = rawPersonaId === null ? null : check(name, rawPersonaId);
    if (personaId !== null) {
      const exists = await context.host.store.one("SELECT 1 FROM personas WHERE id = ?", [
        personaId,
      ]);
      if (!exists) throw new AddonError("NOT_FOUND", "That persona doesn't exist");
    }
    await requireChats(context).setPersona(
      { chatId, personaId },
      { kind: "addon", addonId: context.run.id },
    );
  },
  "chat.options.get": async (context) => {
    need(context, "story.read");
    const chatId = await openStoryId(context);
    const story = await loadStory(context.host.store, chatId);
    const generation = JSON.parse(story.chat.generationJson) as {
      temperature?: number;
      maxTokens?: number;
      thinking?: string;
    };
    return {
      title: story.chat.title,
      model: encodeModelRef(story.chat.connectionId, story.chat.modelId),
      presetId: story.chat.presetId,
      presetValues: JSON.parse(story.chat.presetValuesJson),
      creativity: generation.temperature ?? null,
      replyLength: generation.maxTokens ?? null,
      thinking: generation.thinking ?? null,
    };
  },
  "chat.options.set": async (context, [rawChanges]) => {
    need(context, "story.write");
    notWhileInjecting(context);
    const chatId = await openStoryId(context);
    const changes = check(
      z.object({
        title: z.string().max(200).optional(),
        model: z.string().max(300).nullable().optional(),
        presetId: name.nullable().optional(),
        presetValues: z.record(z.string(), z.json()).optional(),
        creativity: z.number().min(0).max(2).nullable().optional(),
        replyLength: z.int().min(1).max(200_000).nullable().optional(),
        thinking: z.enum(["off", "low", "medium", "high"]).nullable().optional(),
      }),
      rawChanges ?? {},
    );
    const story = await loadStory(context.host.store, chatId);
    if (changes.presetId) {
      const exists = await context.host.store.one("SELECT 1 FROM presets WHERE id = ?", [
        changes.presetId,
      ]);
      if (!exists) throw new AddonError("NOT_FOUND", "That preset doesn't exist");
    }
    const model =
      changes.model === undefined ? undefined : await resolveModelRef(context, changes.model);
    let generation: Record<string, unknown> | undefined;
    if (
      changes.creativity !== undefined ||
      changes.replyLength !== undefined ||
      changes.thinking !== undefined
    ) {
      generation = JSON.parse(story.chat.generationJson) as Record<string, unknown>;
      if (changes.creativity === null) delete generation.temperature;
      else if (changes.creativity !== undefined) generation.temperature = changes.creativity;
      if (changes.replyLength === null) delete generation.maxTokens;
      else if (changes.replyLength !== undefined) generation.maxTokens = changes.replyLength;
      if (changes.thinking === null) delete generation.thinking;
      else if (changes.thinking !== undefined) generation.thinking = changes.thinking;
    }
    await requireChats(context).update(
      {
        id: chatId,
        ...(changes.title !== undefined && { title: changes.title }),
        ...(model !== undefined && { model }),
        ...(changes.presetId !== undefined && { presetId: changes.presetId }),
        ...(changes.presetValues !== undefined && { presetValues: changes.presetValues }),
        ...(generation !== undefined && { generation }),
      },
      { kind: "addon", addonId: context.run.id },
    );
  },
  "chat.options.models": async (context) => {
    need(context, "story.read");
    await openStoryId(context);
    const rows = await context.host.store.all<{
      connectionId: string;
      modelId: string;
      infoJson: string;
    }>("SELECT connectionId, modelId, infoJson FROM model_catalog ORDER BY modelId COLLATE NOCASE");
    return rows.map((row) => {
      const info = JSON.parse(row.infoJson) as { name?: string; pictures?: boolean };
      return {
        id: `${row.connectionId}::${row.modelId}`,
        name: info.name ?? row.modelId,
        seesPictures: Boolean(info.pictures),
      };
    });
  },
  "chat.notes.list": async (context) => {
    need(context, "story.read");
    const chatId = await openStoryId(context);
    const notes = await requireChats(context).notes(chatId);
    return notes.map((n) => ({ id: n.id, text: n.text, isOn: n.isEnabled }));
  },
  "chat.notes.save": async (context, [rawNote]) => {
    need(context, "story.write");
    notWhileInjecting(context);
    const chatId = await openStoryId(context);
    const note = check(
      z.object({
        id: name.optional(),
        text: z.string().max(40_000),
        isOn: z.boolean(),
      }),
      rawNote,
    );
    if (note.id) {
      const exists = await context.host.store.one(
        "SELECT 1 FROM chat_notes WHERE id = ? AND chatId = ?",
        [note.id, chatId],
      );
      if (!exists) throw new AddonError("NOT_FOUND", "That note doesn't exist");
    }
    return requireChats(context).saveNote({
      chatId,
      ...(note.id && { id: note.id }),
      text: note.text,
      isEnabled: note.isOn,
    });
  },
  "chat.notes.delete": async (context, [rawId]) => {
    need(context, "story.write");
    notWhileInjecting(context);
    const chatId = await openStoryId(context);
    const id = check(name, rawId);
    const exists = await context.host.store.one(
      "SELECT 1 FROM chat_notes WHERE id = ? AND chatId = ?",
      [id, chatId],
    );
    if (!exists) throw new AddonError("NOT_FOUND", "That note doesn't exist");
    await requireChats(context).deleteNote({ chatId, id });
  },
  "chat.memory.measure": async (context) => {
    need(context, "prompt");
    const chatId = await openStoryId(context);
    const res = await context.host.turns.measure(chatId);
    return { used: res.total, limit: res.limit };
  },
  "chat.memory.setStart": async (context, [messageId]) => {
    need(context, "prompt");
    const chatId = await openStoryId(context);
    const turn = context.host.turns.activeIn(chatId);
    if (turn && turn.stage !== "addons") {
      throw new AddonError("BUSY", "Stop the reply first");
    }
    await context.host.setMemoryStart(chatId, messageId === null ? null : check(name, messageId));
  },
  "chat.lastPrompt": async (context) => {
    need(context, "prompt");
    need(context, "story.read");
    const chatId = await openStoryId(context);
    const row = await context.host.store.one<{ promptJson: string }>(
      "SELECT promptJson FROM sent_prompts WHERE chatId = ?",
      [chatId],
    );
    if (!row) return [];
    const parsed = JSON.parse(row.promptJson) as {
      parts?: {
        id?: string;
        source: string;
        role: "system" | "user" | "assistant";
        text: string;
      }[];
    };
    return (parsed.parts ?? []).map((p, i) => ({
      id: p.id ?? String(i),
      source: p.source,
      role: p.role,
      text: p.text,
    }));
  },
  "chat.scrollTo": async (context, [rawTarget]) => {
    need(context, "chat.control");
    const chatId = await openStoryId(context);
    const messageId = check(name, rawTarget);
    if (messageId !== "latest") {
      const row = await context.host.store.one(
        "SELECT 1 FROM messages WHERE id = ? AND chatId = ? AND isDeleted = 0",
        [messageId, chatId],
      );
      if (!row) throw new AddonError("NOT_FOUND", "The message doesn't exist");
    }
    context.host.events.emit("ui", { chatId, kind: "scrollTo", messageId });
  },
  "chat.openDrawer": async (context, [rawTab]) => {
    need(context, "chat.control");
    const chatId = await openStoryId(context);
    const tab = check(z.enum(["story", "addons"]), rawTab);
    context.host.events.emit("ui", { chatId, kind: "openDrawer", tab });
  },

  "assets.text": async ({ run }, [path]) => {
    const bytes = run.pkg.assets.get(check(name, path));
    if (!bytes) throw new AddonError("NOT_FOUND", "The addon has no such file");
    return new TextDecoder().decode(bytes);
  },
};

/** Every call an addon makes ends up here, and is checked against what the user approved. */
export async function handleCall(
  context: CallContext,
  method: string,
  args: unknown[],
): Promise<unknown> {
  const handler = Object.hasOwn(HANDLERS, method) ? HANDLERS[method] : undefined;
  if (!handler) throw new AddonError("NOT_FOUND", `There is no ${method}`);
  try {
    return await handler(context, args);
  } catch (error) {
    throw toAddonError(error);
  }
}
