import type { HttpRequest, Lorebook as SdkLorebook } from "@thelazyinn/sdk";
import { z } from "zod";
import { bytesToBase64 } from "../cards/base64.js";
import { EngineError } from "../engine/errors.js";
import type { Lorebook } from "../engine/library.js";
import { estimateTokens, loadStory, sdkMessages, sdkParticipants } from "../engine/prompt.js";
import { readSettings } from "../engine/settings.js";
import { validatePresetV1 } from "../presets/schema.js";
import { safeFileName } from "../stories/export.js";
import type { Addons, RunningAddon, Spending } from "./host.js";
import { type Approval, hostMatches } from "./manifest.js";
import { AddonError } from "./protocol.js";

export type CallContext = {
  host: Addons;
  run: RunningAddon;
  openChatId: string | null;
  askToKeep(what: "preset" | "lorebook", itemName: string): Promise<boolean>;
};
type Handler = (context: CallContext, args: unknown[]) => Promise<unknown>;

const MAX_VALUE = 1024 ** 2;
const MAX_STORAGE = 50 * 1024 ** 2;
const HOUR = 3_600_000;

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
/** `inject` has to be quick, so nothing in it may wait for the AI or the internet. */
const notWhileInjecting = ({ run }: CallContext) => {
  if ([...run.work].some((work) => work.kind === "inject")) {
    throw new AddonError("PERMISSION_DENIED", "Not while adding to the prompt");
  }
};

const name = z.string().min(1).max(200);
const key = name.refine((value) => !value.startsWith("$"), "keys can't start with $");
const secretName = z.string().regex(/^[A-Za-z][\w-]{0,59}$/);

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
function spend({ host, run }: CallContext, tokens: number): Spending {
  const now = host.store.now();
  const { limits } = run.approval;
  const { spending } = run;
  while (spending[0] && now - spending[0].at >= HOUR) spending.shift();
  const work = [...run.work].find((w) => w.turnId) ?? [...run.work].find((w) => w.kind === "press");
  const during = work?.turnId ?? work;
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

/** The story on screen, or one this addon is taking part in right now. */
const mayReadStory = ({ run, openChatId }: CallContext, chatId: string) =>
  chatId === openChatId || [...run.work].some((work) => work.chatId === chatId);

const HANDLERS: Record<string, Handler> = {
  ...storage("kv"),
  ...storage("local"),

  "settings.get": ({ host, run }) => host.settingValues(run),

  "ui.saveFile": async ({ host, run }, [file]) => {
    const { name: fileName, text } = check(
      z.object({ name, text: z.string().max(20_000_000) }),
      file,
    );
    if (!host.isPressed(run)) {
      throw new AddonError("PERMISSION_DENIED", "Only right after the user presses something");
    }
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

  "ai.ask": async (context, [raw]) => {
    const { host, run } = context;
    const request = check(
      z.object({
        model: z.enum(["helper", "main"]).default("helper"),
        system: z.string().max(400_000).default(""),
        prompt: z.string().min(1).max(2_000_000),
        maxTokens: z.int().min(1).max(64_000).optional(),
      }),
      raw,
    );
    need(context, request.model === "main" ? "ai:main" : "ai:helper");
    notWhileInjecting(context);
    const { mainModel, helperModel } = await readSettings(host.store);
    const ref = request.model === "helper" ? (helperModel ?? mainModel) : mainModel;
    if (!ref) throw new AddonError("AI_UNAVAILABLE", "No model is chosen yet");
    // The whole answer is set aside first, so many requests at once can't slip past the limit.
    const maxTokens = request.maxTokens ?? 2_048;
    const asked = estimateTokens(request.system + request.prompt);
    const entry = spend(context, asked + maxTokens);
    const { chatId, signal } = [...run.work].find((work) => work.chatId) ?? {};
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

  "ai.reply": async (context, [raw]) => {
    const { host, run } = context;
    need(context, "ai:main");
    const { speakerId } = check(z.object({ speakerId: name.optional() }), raw);
    const work = [...run.work].find((w) => w.kind === "press" && w.chatId);
    if (!work?.chatId || work.hasReplied) {
      throw new AddonError(
        "PERMISSION_DENIED",
        "Only once, right after the user presses something",
      );
    }
    work.hasReplied = true;
    const story = await loadStory(host.store, work.chatId);
    const words = sdkMessages(story).map((message) => message.text);
    spend(context, estimateTokens(words.join("\n")) + 2_048);
    await host.turns.reply({ chatId: work.chatId, ...(speakerId && { speakerId }) });
  },

  "secrets.set": async ({ host, run }, [k, value, site]) => {
    const target = check(name, site);
    if (!run.approval.hosts.includes(target)) {
      throw new AddonError("HOST_NOT_ALLOWED", `${target} isn't one of the addon's sites`);
    }
    const secret = check(z.string().min(1).max(20_000), value);
    await host.platform.addonSecrets.set(run.id, check(secretName, k), secret, target);
  },
  "secrets.has": async ({ host, run }, [k]) => {
    const wanted = check(secretName, k);
    return (await host.platform.addonSecrets.list(run.id)).some((s) => s.name === wanted);
  },
  "secrets.delete": ({ host, run }, [k]) =>
    host.platform.addonSecrets.delete(run.id, check(secretName, k)),
  "secrets.list": async ({ host, run }) =>
    (await host.platform.addonSecrets.list(run.id)).map((s) => s.name),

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

  "presets.validate": async (_, [raw]) => validatePresetV1(raw),
  "presets.list": async (context) => {
    need(context, "presets:read");
    return context.host.library.presets();
  },
  "presets.get": async (context, [id]) => {
    need(context, "presets:read");
    return (await context.host.library.preset(check(name, id))).preset;
  },
  "presets.save": async (context, [preset, options]) => {
    const { host, run } = context;
    const { id } = check(z.object({ id: name.optional() }), options ?? {});
    const checked = validatePresetV1(preset);
    if (!checked.ok) {
      throw new AddonError("VALIDATION_ERROR", checked.issues[0]?.message ?? "Not a valid preset");
    }
    if (!run.approval.permissions.includes("presets:write")) {
      if (id) need(context, "presets:write");
      if (!(await context.askToKeep("preset", checked.preset.name))) {
        throw new AddonError("ABORTED", "The user didn't keep it");
      }
    }
    return host.library.savePreset({ preset, origin: { addonId: run.id }, ...(id && { id }) });
  },
  "presets.delete": async (context, [id]) => {
    need(context, "presets:write");
    await context.host.library.deletePreset(check(name, id));
  },

  "lorebooks.list": async (context) => {
    need(context, "lorebooks:read");
    const { library } = context.host;
    const books = await library.lorebooks();
    return Promise.all(books.map(async (book) => toSdkBook(await library.lorebook(book.id))));
  },
  "lorebooks.forStory": async (context, [rawId]) => {
    need(context, "lorebooks:read");
    const chatId = check(name, rawId);
    if (!mayReadStory(context, chatId)) {
      throw new AddonError("PERMISSION_DENIED", "Only for the story that is open");
    }
    return (await context.host.library.lorebooksFor(chatId)).map(toSdkBook);
  },
  "lorebooks.save": async (context, [raw]) => {
    const { host, run } = context;
    const book = check(bookSchema, raw);
    if (!run.approval.permissions.includes("lorebooks:write")) {
      if (book.id) need(context, "lorebooks:write");
      if (!(await context.askToKeep("lorebook", book.name))) {
        throw new AddonError("ABORTED", "The user didn't keep it");
      }
    }
    type Input = Parameters<typeof host.library.saveLorebook>[0];
    return host.library.saveLorebook({ ...book, origin: { addonId: run.id } } as unknown as Input);
  },
  "lorebooks.delete": async (context, [id]) => {
    need(context, "lorebooks:write");
    await context.host.library.deleteLorebook(check(name, id));
  },

  "chats.current": async (context) => {
    need(context, "chat:read");
    if (!context.openChatId) return null;
    const story = await loadStory(context.host.store, context.openChatId);
    return {
      id: story.chat.id,
      title: story.chat.title,
      participants: sdkParticipants(story.cast),
      messages: sdkMessages(story),
    };
  },
  "chats.character": async (context, [rawId]) => {
    need(context, "chat:read");
    const id = check(name, rawId);
    const inStories = await context.host.store.all<{ chatId: string }>(
      "SELECT DISTINCT chatId FROM chat_participants WHERE characterId = ? AND leftAt IS NULL",
      [id],
    );
    if (!inStories.some((row) => mayReadStory(context, row.chatId))) {
      throw new AddonError("NOT_FOUND", "That character isn't in this story");
    }
    const c = await context.host.library.character(id);
    const { nickname, description, personality, scenario, tags } = c;
    return { id, name: c.name, nickname, description, personality, scenario, tags };
  },
  "chats.addMessage": async (context, [text]) => {
    need(context, "chat:write");
    notWhileInjecting(context);
    const chatId = context.openChatId;
    if (!chatId) throw new AddonError("NOT_FOUND", "No story is open");
    await context.host.addMessage(context.run, chatId, {
      text: check(z.string().min(1).max(20_000), text),
    });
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
  return handler(context, args);
}
