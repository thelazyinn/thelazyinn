import type { AgentTool } from "@earendil-works/pi-agent-core";
import { runToolCall } from "@earendil-works/pi-agent-core";
import type { AssistantMessage, Message, Usage } from "@earendil-works/pi-ai";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import type { PlatformBridge, SqlStatement } from "@thelazyinn/platform";
import { type MessagePart, type Store, searchTextOf } from "../db/store.js";
import { addMessage, addVersion, type NewMessage, undo } from "../stories/tree.js";
import type { Ai, Generation, ModelRef, ReadyModel } from "./ai.js";
import { EngineError, errorData, toEngineError } from "./errors.js";
import type { Events, TurnStage } from "./events.js";
import { hiddenPrompt } from "./hidden-prompts.js";
import {
  type BuiltPrompt,
  buildPrompt,
  type CastRow,
  generationFor,
  type Injection,
  loadStory,
  modelFor,
  readChat,
  type Story,
  type ToolOutcome,
} from "./prompt.js";
import { readSettings, type Settings } from "./settings.js";

export type TurnTool = { addonId: string; label: string; tool: AgentTool };

/** What addons do during one turn. Their state changes are saved in the same step as the reply. */
export type AddonTurn = {
  preTurn(input: {
    story: Story;
    userText: string;
    speakerId?: string;
  }): Promise<{ speakerId?: string; cancel?: string }>;
  inject(input: { story: Story; speakerId: string; isPreview: boolean }): Promise<Injection[]>;
  tools(input: { story: Story; speakerId: string }): Promise<TurnTool[]>;
  stateStatements(messageId: string): SqlStatement[];
  postTurn(input: { messageId: string; signal: AbortSignal }): Promise<void>;
};
export type AddonPort = {
  beginTurn(chatId: string, turnId: string, signal: AbortSignal): AddonTurn;
};

const NO_ADDONS: AddonTurn = {
  preTurn: async () => ({}),
  inject: async () => [],
  tools: async () => [],
  stateStatements: () => [],
  postTurn: async () => {},
};

export type Purpose = "reply" | "continue" | "title" | "speaker" | "writeAsMe" | "addon" | "test";

const DEFAULT_MEMORY = 200_000;
const MAX_TOOL_ROUNDS = 8;
const SEND_EVERY = 50;
const SAVE_EVERY = 1_000;

type Active = {
  chatId: string;
  turnId: string;
  stage: TurnStage;
  stop: AbortController;
  skipAddons: AbortController;
  /** Settles when everything the turn does has ended. */
  done: Promise<void>;
  finish: () => void;
  messageId?: string;
};

type Plan = {
  kind: "reply" | "regenerate" | "continue";
  userText: string;
  speakerId?: string;
  /** The reply to replace or add to. */
  messageId?: string;
};

export type Fit = { limit: number; reserve: number; window: number };

export function fitFor(ready: ReadyModel, story: Story, generation: Generation): Fit {
  const window = ready.model.contextWindow;
  const limit = Math.min(window, story.chat.memoryLimit ?? ready.memoryLimit ?? DEFAULT_MEMORY);
  const wantsThinking =
    generation.thinking !== undefined &&
    generation.thinking !== "off" &&
    ready.info.thinking !== false;
  const reply = generation.maxTokens ?? (wantsThinking ? 16_384 : 8_192);
  return { limit, window, reserve: Math.min(reply, ready.model.maxTokens, Math.floor(limit / 4)) };
}

export class Turns {
  private readonly active = new Map<string, Active>();
  private readonly unsaved = new Map<string, SqlStatement[]>();
  private releaseRunning: Promise<(() => Promise<void>) | undefined> | undefined;
  addons: AddonPort | undefined;

  constructor(
    private readonly store: Store,
    private readonly platform: PlatformBridge,
    private readonly ai: Ai,
    private readonly events: Events,
  ) {}

  activeIn(chatId: string): { turnId: string; stage: TurnStage; messageId?: string } | null {
    const turn = this.active.get(chatId);
    return turn ? { turnId: turn.turnId, stage: turn.stage, messageId: turn.messageId } : null;
  }

  /** Takes the story's one turn. While addons finish the last reply, the next turn waits. */
  private async take(chatId: string): Promise<Active> {
    for (;;) {
      const current = this.active.get(chatId);
      if (!current) break;
      if (current.stage !== "addons") {
        throw new EngineError("BUSY", "A reply is already being written in this story");
      }
      await current.done;
    }
    let finish = () => {};
    const turn: Active = {
      chatId,
      turnId: this.store.id(),
      stage: "preparing",
      stop: new AbortController(),
      skipAddons: new AbortController(),
      done: new Promise((resolve) => {
        finish = resolve;
      }),
      finish: () => finish(),
    };
    this.active.set(chatId, turn);
    if (this.active.size === 1) {
      // Staying awake in the background is a bonus: without it the reply still runs on screen.
      this.releaseRunning = this.platform.keepRunning().catch(() => undefined);
    }
    return turn;
  }

  private leave(turn: Active): void {
    if (this.active.get(turn.chatId) !== turn) return;
    this.active.delete(turn.chatId);
    if (this.active.size === 0) {
      const release = this.releaseRunning;
      void release?.then((stop) => stop?.()).catch(() => undefined);
    }
  }

  /** The turn is over, and nothing it started is still going. */
  private abandon(turn: Active): void {
    this.leave(turn);
    turn.finish();
  }

  private start(turn: Active, work: () => Promise<void>): { turnId: string } {
    void work()
      .catch((error) => console.error("A reply ended in an unexpected way", error))
      .finally(() => this.abandon(turn));
    return { turnId: turn.turnId };
  }

  private stage(turn: Active, stage: TurnStage, more: { speakerId?: string } = {}): void {
    turn.stage = stage;
    this.events.emit("turn", {
      chatId: turn.chatId,
      turnId: turn.turnId,
      stage,
      ...(turn.messageId && { messageId: turn.messageId }),
      ...more,
    });
  }

  private end(
    turn: Active,
    status: "complete" | "stopped" | "failed",
    error?: EngineError,
    costUsd?: number | null,
  ): void {
    turn.stage = "ended";
    // Free the story first, so a screen that answers this event can start the next turn.
    this.leave(turn);
    this.events.emit("turn", {
      chatId: turn.chatId,
      turnId: turn.turnId,
      stage: "ended",
      status,
      ...(turn.messageId && { messageId: turn.messageId }),
      ...(error && { error: errorData(error) }),
      ...(costUsd !== undefined && { costUsd }),
    });
  }

  /** Saves what the user wrote and clears the draft in one step, then asks for a reply. */
  async send(input: {
    chatId: string;
    text: string;
    files?: { hash: string; mimeType: string }[];
    speakerId?: string;
    /** "Save and resend": the new message becomes another version of this one. */
    replaces?: string;
    /** Only save it. */
    noReply?: boolean;
  }): Promise<{ turnId: string; messageId: string }> {
    const { chatId, text } = input;
    if (!text.trim() && !input.files?.length) throw new EngineError("INVALID", "Nothing to send");
    const turn = await this.take(chatId);
    let messageId: string;
    try {
      const chat = await readChat(this.store, chatId);
      const parts: MessagePart[] = [
        ...(text.trim() ? [{ type: "text" as const, text }] : []),
        ...(input.files ?? []).map((file) => ({ type: "image" as const, ...file })),
      ];
      const message: NewMessage = {
        role: "user",
        participantId: chat.activeParticipantId,
        parts,
      };
      const extra = [{ sql: "DELETE FROM drafts WHERE chatId = ?", params: [chatId] }];
      messageId = input.replaces
        ? await addVersion(this.store, input.replaces, chatId, message, { extra })
        : await addMessage(this.store, chatId, message, { extra });
    } catch (error) {
      this.abandon(turn);
      throw toEngineError(error);
    }
    this.events.changed("messages", chatId);
    this.events.changed("chats", chatId);
    if (input.noReply) {
      this.abandon(turn);
      return { turnId: turn.turnId, messageId };
    }
    const { turnId } = this.start(turn, () =>
      this.run(turn, { kind: "reply", userText: text, speakerId: input.speakerId }),
    );
    return { turnId, messageId };
  }

  async reply(input: { chatId: string; speakerId?: string }): Promise<{ turnId: string }> {
    const turn = await this.take(input.chatId);
    return this.start(turn, () =>
      this.run(turn, { kind: "reply", userText: "", speakerId: input.speakerId }),
    );
  }

  async regenerate(input: {
    chatId: string;
    messageId: string;
    speakerId?: string;
  }): Promise<{ turnId: string }> {
    return this.onReply(input.chatId, input.messageId, (turn, participantId) =>
      this.run(turn, {
        kind: "regenerate",
        userText: "",
        messageId: input.messageId,
        speakerId: input.speakerId ?? participantId ?? undefined,
      }),
    );
  }

  async continue(input: { chatId: string; messageId: string }): Promise<{ turnId: string }> {
    return this.onReply(input.chatId, input.messageId, (turn, participantId) =>
      this.run(turn, {
        kind: "continue",
        userText: "",
        messageId: input.messageId,
        speakerId: participantId ?? undefined,
      }),
    );
  }

  private async onReply(
    chatId: string,
    messageId: string,
    work: (turn: Active, participantId: string | null) => Promise<void>,
  ): Promise<{ turnId: string }> {
    const turn = await this.take(chatId);
    const row = await this.store
      .one<{ role: string; participantId: string | null }>(
        "SELECT role, participantId FROM messages WHERE id = ? AND chatId = ? AND isDeleted = 0",
        [messageId, chatId],
      )
      .catch((error) => {
        this.abandon(turn);
        throw toEngineError(error);
      });
    if (row?.role !== "assistant") {
      this.abandon(turn);
      throw new EngineError("NOT_FOUND", "That reply doesn't exist");
    }
    return this.start(turn, () => work(turn, row.participantId));
  }

  async stop(chatId: string): Promise<void> {
    const turn = this.active.get(chatId);
    if (!turn) return;
    turn.stop.abort();
    turn.skipAddons.abort();
    await turn.done;
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.active.keys()].map((chatId) => this.stop(chatId)));
  }

  async skipAddons(chatId: string): Promise<void> {
    this.active.get(chatId)?.skipAddons.abort();
  }

  async undo(chatId: string) {
    await this.stop(chatId);
    const result = await undo(this.store, chatId);
    this.events.changed("messages", chatId);
    return result;
  }

  /** Tries again to save a reply that arrived while storage was full. */
  async saveAgain(chatId: string): Promise<void> {
    const statements = this.unsaved.get(chatId);
    if (!statements) throw new EngineError("NOT_FOUND", "There is nothing waiting to be saved");
    await this.store.batch(statements);
    this.unsaved.delete(chatId);
    this.events.changed("messages", chatId);
  }

  private candidates(cast: CastRow[]): CastRow[] {
    return cast.filter((m) => m.kind === "ai" && m.leftAt === null && m.isMuted === 0);
  }

  /** `@name`, the only one there, or the AI's choice. A failed choice falls back to the next in order. */
  private async pickSpeaker(
    turn: Active,
    story: Story,
    userText: string,
    settings: Settings,
  ): Promise<CastRow> {
    const able = this.candidates(story.cast);
    const first = able[0];
    if (!first) {
      throw new EngineError("CHARACTER_MISSING", "Nobody in this story can speak right now");
    }
    if (able.length === 1) return first;
    const lower = userText.toLowerCase();
    const named = [...able]
      .sort((a, b) => b.name.length - a.name.length)
      .find((member) => lower.includes(`@${member.name.toLowerCase()}`));
    if (named) return named;
    const names = new Map(story.cast.map((member) => [member.id, member.name]));
    const latest = story.messages.slice(-12).map((message) => {
      const who = names.get(message.participantId ?? "") ?? "Narrator";
      return `${who}: ${searchTextOf(message.parts).slice(-1_500)}`;
    });
    const lastId = story.messages.filter((m) => m.role === "assistant").at(-1)?.participantId;
    const next = able[(able.findIndex((m) => m.id === lastId) + 1) % able.length] ?? first;
    if (latest.length === 0) return first;
    try {
      const said = await this.ask({
        purpose: "speaker",
        chatId: turn.chatId,
        ref: settings.helperModel ?? modelFor(story, undefined, settings),
        system: await hiddenPrompt(this.store, "chooseSpeaker", {
          names: able.map((member) => member.name).join(", "),
        }),
        text: latest.join("\n\n"),
        signal: turn.stop.signal,
      });
      const answer = said.toLowerCase();
      const chosen = able.find((member) => answer.includes(member.name.toLowerCase()));
      if (chosen) return chosen;
    } catch (error) {
      if (turn.stop.signal.aborted) throw error;
    }
    this.events.emit("notice", {
      chatId: turn.chatId,
      code: "SPEAKER_FALLBACK",
      details: { name: next.name },
    });
    return next;
  }

  /** A short request outside the story: titles, choosing a speaker, addons. */
  async ask(input: {
    purpose: Purpose;
    ref: ModelRef;
    system: string;
    text: string;
    chatId?: string;
    addonId?: string;
    signal?: AbortSignal;
    maxTokens?: number;
  }): Promise<string> {
    const ready = await this.ai.ready(input.ref);
    const signal = input.signal ?? new AbortController().signal;
    // Models that think first need room for it, even for a one-word answer.
    const maxTokens = input.maxTokens ?? 2_048;
    const { message, error } = await this.request(
      ready,
      { maxTokens, temperature: input.purpose === "addon" ? undefined : 0.3 },
      input.system,
      [{ role: "user", content: input.text, timestamp: 0 }],
      signal,
    );
    await this.store.batch([
      this.usageStatement({
        purpose: input.purpose,
        ready,
        usage: message.usage,
        outcome: signal.aborted ? "stopped" : error ? "failed" : "complete",
        chatId: input.chatId,
        addonId: input.addonId,
      }),
    ]);
    this.events.changed("usage");
    if (error) throw error;
    return message.content
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("")
      .trim();
  }

  private async request(
    ready: ReadyModel,
    generation: Generation,
    systemPrompt: string,
    messages: Message[],
    signal: AbortSignal,
    tools: AgentTool[] = [],
    onUpdate?: (partial: AssistantMessage) => void,
  ): Promise<{ message: AssistantMessage; error?: EngineError }> {
    const call = this.ai.call(ready, generation, signal);
    // The size is checked before a request, so the library's own, stricter limit is switched off.
    const model = { ...ready.model, contextWindow: 0 };
    const stream = await call.stream(
      model,
      normalizeContext({ systemPrompt, messages, ...(tools.length > 0 && { tools }) }),
    );
    for await (const event of stream) if ("partial" in event) onUpdate?.(event.partial);
    const message = await stream.result();
    if (signal.aborted) return { message, error: new EngineError("INTERNAL", "Stopped") };
    if (message.stopReason === "error" || message.stopReason === "aborted") {
      const said = message.errorMessage;
      const refused = /content_filter|refus|safety|prohibited|block(ed)? ?reason/i.test(said ?? "");
      return {
        message,
        error: refused
          ? new EngineError("REFUSED", "The service refused to write this", {
              providerMessage: said?.slice(0, 400),
            })
          : call.explain(said),
      };
    }
    return { message };
  }

  private usageStatement(input: {
    purpose: Purpose;
    ready: ReadyModel;
    usage: Usage;
    outcome: "complete" | "stopped" | "failed";
    chatId?: string;
    messageId?: string;
    addonId?: string;
  }): SqlStatement {
    const { usage, ready } = input;
    const counted = usage.input + usage.output + usage.cacheRead + usage.cacheWrite > 0;
    const known = usage.cost.totalFromProvider === true || (ready.knowsPrice && counted);
    return {
      sql: `INSERT INTO usage_log (id, purpose, chatId, messageId, addonId, connectionName, modelId, outcome,
              inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, costUsd, costSource, createdAt)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        this.store.id(),
        input.purpose,
        input.chatId ?? null,
        input.messageId ?? null,
        input.addonId ?? null,
        ready.connection.name,
        ready.model.id,
        input.outcome,
        counted ? usage.input : null,
        counted ? usage.output : null,
        counted ? usage.cacheRead : null,
        counted ? usage.cacheWrite : null,
        known ? usage.cost.total : null,
        known ? (usage.cost.totalFromProvider ? "provider" : "estimate") : "unknown",
        this.store.now(),
      ],
    };
  }

  /**
   * Builds the prompt and checks its size. When the story lets the start move by itself, the
   * oldest messages are left out in one step, so services can keep reusing what they cached.
   */
  private async fit(
    build: (story: Story) => Promise<BuiltPrompt>,
    story: Story,
    fit: Fit,
  ): Promise<{ built: BuiltPrompt; story: Story; movedTo: string | null }> {
    const built = await build(story);
    const room = fit.limit - fit.reserve;
    if (built.estimate <= room) return { built, story, movedTo: null };
    if (built.fixed > room) {
      const largest = built.parts
        .filter((part) => part.kind !== "story")
        .sort((a, b) => b.tokens - a.tokens)[0];
      throw new EngineError("FIXED_PARTS_TOO_LARGE", "The characters and settings are too large", {
        details: { limit: fit.limit, size: built.fixed, largest: largest?.source ?? "" },
      });
    }
    if (story.chat.autoMoveStart !== 1) {
      throw new EngineError("STORY_TOO_LARGE", "The story is larger than the memory limit", {
        details: { limit: fit.limit, size: built.estimate, reserve: fit.reserve },
      });
    }
    const sizes = new Map<string, number>();
    for (const part of built.parts) {
      if (part.kind === "story") sizes.set(part.source.slice("history:".length), part.tokens);
    }
    let size = built.estimate;
    let index = 0;
    const target = Math.max(room * 0.6, built.fixed);
    while (size > target && index < story.messages.length - 2) {
      size -= sizes.get(story.messages[index]?.id ?? "") ?? 0;
      index += 1;
    }
    const shorter = { ...story, messages: story.messages.slice(index) };
    const again = await build(shorter);
    if (again.estimate > room) {
      throw new EngineError("STORY_TOO_LARGE", "The latest messages are larger than the limit", {
        details: { limit: fit.limit, size: again.estimate, reserve: fit.reserve },
      });
    }
    return { built: again, story: shorter, movedTo: shorter.messages[0]?.id ?? null };
  }

  private async run(turn: Active, plan: Plan): Promise<void> {
    try {
      await this.runReply(turn, plan);
    } catch (error) {
      if (turn.stop.signal.aborted) this.end(turn, "stopped");
      else this.end(turn, "failed", toEngineError(error));
    }
  }

  private async runReply(turn: Active, plan: Plan): Promise<void> {
    const { store, events } = this;
    const { chatId } = turn;
    const signal = turn.stop.signal;
    const settings = await readSettings(store);
    const replaced = plan.messageId
      ? await store.one<{ parentMessageId: string | null; partsJson: string; status: string }>(
          "SELECT parentMessageId, partsJson, status FROM messages WHERE id = ?",
          [plan.messageId],
        )
      : undefined;
    const leafId =
      plan.kind === "regenerate"
        ? (replaced?.parentMessageId ?? null)
        : plan.kind === "continue"
          ? plan.messageId
          : undefined;
    let story = await loadStory(store, chatId, leafId);
    const addons = this.addons?.beginTurn(chatId, turn.turnId, signal) ?? NO_ADDONS;

    const before = await addons.preTurn({
      story,
      userText: plan.userText,
      speakerId: plan.speakerId,
    });
    if (before.cancel !== undefined) {
      throw new EngineError("ADDON_CANCELLED", before.cancel);
    }
    const wanted = plan.speakerId ?? before.speakerId;
    let speaker = story.cast.find((m) => m.id === wanted && m.kind === "ai" && m.leftAt === null);
    if (!speaker) {
      if (this.candidates(story.cast).length > 1) this.stage(turn, "choosingSpeaker");
      speaker = await this.pickSpeaker(turn, story, plan.userText, settings);
    }
    const who = speaker;
    this.stage(turn, "preparing", { speakerId: who.id });

    const ref = modelFor(story, who, settings);
    const ready = await this.ai.ready(ref);
    const generation = generationFor(ready, story, who);
    if (ready.connection.usesKey && !(await this.platform.vault.hasSecret(ready.connection.id))) {
      throw new EngineError("KEY_MISSING", `${ready.connection.name} has no key`, {
        details: { connectionId: ready.connection.id },
      });
    }
    const injections = await addons.inject({ story, speakerId: who.id, isPreview: false });
    const tools = await addons.tools({ story, speakerId: who.id });
    const instruction =
      plan.kind === "continue"
        ? await hiddenPrompt(store, "continue")
        : story.messages.at(-1)?.role === "user" || story.messages.length === 0
          ? undefined
          : await hiddenPrompt(store, "nextReply");
    const size = fitFor(ready, story, generation);
    const fitted = await this.fit(
      (from) =>
        buildPrompt(store, this.platform, {
          story: from,
          speaker: who,
          ready,
          settings,
          injections,
          hasTools: tools.length > 0,
          instruction,
        }),
      story,
      size,
    );
    story = fitted.story;
    const { built } = fitted;
    signal.throwIfAborted();

    const reply = new Reply(
      plan.kind === "continue" ? (JSON.parse(replaced?.partsJson ?? "[]") as MessagePart[]) : [],
      [who.name],
      ready,
      new Map(tools.map((t) => [t.tool.name, t])),
    );
    if (plan.kind === "continue") turn.messageId = plan.messageId;

    // The row is made when the first words arrive, so a failed request leaves nothing behind.
    let opening: Promise<void> | undefined;
    const open = () => {
      opening ??= (async () => {
        const message: NewMessage = {
          role: "assistant",
          participantId: who.id,
          parts: reply.parts,
          status: "streaming",
          connectionId: ref.connectionId,
          modelId: ref.modelId,
          presetId: built.presetId,
          presetHash: built.presetHash,
        };
        if (plan.kind === "continue") {
          await store.batch([
            {
              sql: "UPDATE messages SET status = 'streaming', errorJson = NULL, connectionId = ?, modelId = ?, updatedAt = ? WHERE id = ?",
              params: [ref.connectionId, ref.modelId, store.now(), plan.messageId ?? ""],
            },
          ]);
        } else {
          turn.messageId =
            plan.kind === "regenerate" && plan.messageId
              ? await addVersion(store, plan.messageId, chatId, message)
              : await addMessage(store, chatId, message, { parentId: story.leafId });
        }
        events.changed("messages", chatId);
        this.stage(turn, "writing", { speakerId: who.id });
      })();
      return opening;
    };

    let storageError: unknown;
    let saving: Promise<void> = Promise.resolve();
    const sent = new Map<number, number>();
    const flush = () => {
      if (!turn.messageId) return;
      reply.parts.forEach((part, index) => {
        if (part.type === "image" || part.type === "addon") return;
        const isTool = part.type === "tool_call";
        const full = isTool ? JSON.stringify(part) : part.text;
        const start = isTool ? 0 : (sent.get(index) ?? reply.startOf(index));
        if (isTool ? sent.get(index) === full.length : full.length <= start) return;
        sent.set(index, full.length);
        events.emit("reply", {
          chatId,
          messageId: turn.messageId as string,
          part: index,
          kind: isTool ? "tool" : part.type === "text" ? "text" : "thinking",
          start,
          piece: full.slice(start),
        });
      });
    };
    const save = () => {
      saving = saving.then(async () => {
        if (!turn.messageId || storageError) return;
        try {
          await store.batch([
            {
              sql: "UPDATE messages SET partsJson = ?, updatedAt = ? WHERE id = ? AND status = 'streaming'",
              params: [JSON.stringify(reply.parts), store.now(), turn.messageId],
            },
          ]);
        } catch (error) {
          storageError = error;
          turn.stop.abort();
        }
      });
      return saving;
    };
    let lastSend = 0;
    let lastSave = store.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      if (!reply.hasStarted()) return;
      if (!opening) {
        void open().then(flush, (error) => {
          storageError = error;
          turn.stop.abort();
        });
        return;
      }
      const wait = lastSend + SEND_EVERY - Date.now();
      if (wait <= 0) {
        lastSend = Date.now();
        flush();
      } else {
        timer ??= setTimeout(() => {
          timer = undefined;
          lastSend = Date.now();
          flush();
        }, wait);
      }
      if (store.now() - lastSave > SAVE_EVERY) {
        lastSave = store.now();
        void save();
      }
    };

    this.stage(turn, "waiting", { speakerId: who.id });
    const messages = [...built.messages];
    const options: Generation = {
      ...generation,
      maxTokens: Math.max(256, Math.min(size.reserve, size.window - built.estimate)),
    };
    const usage = new UsageSum();
    let failure: EngineError | undefined;
    let cutOff = false;
    for (let round = 0; round <= MAX_TOOL_ROUNDS + 1; round += 1) {
      const { message, error } = await this.request(
        ready,
        options,
        built.systemPrompt,
        messages,
        signal,
        tools.map((t) => t.tool),
        (partial) => {
          reply.show(partial);
          update();
        },
      );
      usage.add(message.usage);
      reply.keep(message);
      update();
      if (error) {
        failure = error;
        break;
      }
      cutOff = message.stopReason === "length";
      const calls = message.content.filter((part) => part.type === "toolCall");
      if (calls.length === 0 || cutOff) break;
      messages.push(message);
      for (const toolCall of calls) {
        let outcome: ToolOutcome;
        if (round >= MAX_TOOL_ROUNDS) {
          outcome = {
            text: "No more tool calls in this reply. Finish it in words.",
            isError: true,
          };
        } else {
          const { result, isError } = await runToolCall(toolCall, {
            tools: tools.map((t) => t.tool),
            assistantMessage: message,
            context: { messages },
            signal,
          });
          outcome = {
            text: result.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("\n"),
            isError,
            ...(result.details !== undefined && { view: result.details }),
          };
        }
        reply.finishTool(toolCall.id, outcome);
        update();
        messages.push({
          role: "toolResult",
          toolCallId: toolCall.id,
          toolName: toolCall.name,
          content: [{ type: "text", text: outcome.text || "Done" }],
          isError: outcome.isError ?? false,
          timestamp: 0,
        } as Message);
      }
      if (signal.aborted) break;
    }
    clearTimeout(timer);
    await opening?.catch(() => undefined);
    await saving;

    const stopped = signal.aborted && !storageError;
    if (!stopped && !failure && !reply.hasWords()) {
      failure = new EngineError("EMPTY_REPLY", "The model sent back nothing");
    }
    const purpose = plan.kind === "continue" ? "continue" : "reply";
    const outcome = stopped ? "stopped" : failure || storageError ? "failed" : "complete";
    const total = usage.total;
    const log = this.usageStatement({
      purpose,
      ready,
      usage: total,
      outcome,
      chatId,
      messageId: turn.messageId,
    });
    const cost = log.params?.[12] as number | null;
    if (!turn.messageId || !opening) {
      if (storageError) throw storageError;
      await store.batch([log]);
      events.changed("usage");
      this.end(turn, stopped ? "stopped" : "failed", stopped ? undefined : failure, cost);
      return;
    }

    this.stage(turn, "saving");
    reply.closeTools();
    flush();
    const cut = cutOff ? new EngineError("CUT_OFF", "The reply reached its length limit") : null;
    const problem = stopped ? null : (failure ?? cut);
    const status = outcome === "complete" ? (cut ? "stopped" : "complete") : outcome;
    const messageId = turn.messageId;
    const reported = total.input + total.cacheRead + total.cacheWrite;
    const statements: SqlStatement[] = [
      {
        sql: "UPDATE messages SET status = ?, partsJson = ?, searchText = ?, errorJson = ?, updatedAt = ? WHERE id = ?",
        params: [
          status,
          JSON.stringify(reply.parts),
          searchTextOf(reply.parts),
          problem ? JSON.stringify(errorData(problem)) : null,
          store.now(),
          messageId,
        ],
      },
      {
        sql: `INSERT INTO sent_prompts (chatId, messageId, promptJson, createdAt) VALUES (?, ?, ?, ?)
              ON CONFLICT (chatId) DO UPDATE SET messageId = excluded.messageId, promptJson = excluded.promptJson, createdAt = excluded.createdAt`,
        params: [
          chatId,
          messageId,
          JSON.stringify({
            modelId: ref.modelId,
            connectionName: ready.connection.name,
            generation: options,
            parts: built.parts,
            tools: tools.map((t) => ({ name: t.tool.name, description: t.tool.description })),
            fileHashes: [...new Set(built.parts.flatMap((part) => part.pictures))],
          }),
          store.now(),
        ],
      },
      ...addons.stateStatements(messageId),
      log,
      { sql: "UPDATE chats SET lastActivityAt = ? WHERE id = ?", params: [store.now(), chatId] },
    ];
    if (fitted.movedTo) {
      statements.push({
        sql: "UPDATE messages SET contextStartId = ? WHERE id = ?",
        params: [fitted.movedTo, messageId],
      });
    }
    // Learn from the first request only: later rounds also count tool results.
    if (reported > 200 && usage.count === 1 && !built.parts.some((p) => p.pictures.length)) {
      const correction = (ready.sizeCorrection * reported) / built.estimate;
      statements.push({
        sql: `INSERT INTO model_settings (connectionId, modelId, sizeCorrection, updatedAt) VALUES (?, ?, ?, ?)
              ON CONFLICT (connectionId, modelId) DO UPDATE SET sizeCorrection = excluded.sizeCorrection, updatedAt = excluded.updatedAt`,
        params: [
          ref.connectionId,
          ref.modelId,
          Math.min(2.5, Math.max(0.4, correction)),
          store.now(),
        ],
      });
    }
    try {
      if (storageError) throw storageError;
      await store.batch(statements);
    } catch (error) {
      this.unsaved.set(chatId, statements);
      throw error;
    }
    events.changed("messages", chatId);
    events.changed("usage");

    if (status === "complete" || problem?.code === "CUT_OFF") {
      this.stage(turn, "addons");
      await addons.postTurn({ messageId, signal: turn.skipAddons.signal });
    }
    this.end(turn, outcome, problem ?? undefined, cost);
    events.changed("chats", chatId);
    if (outcome === "complete") void this.nameStory(chatId, settings);
  }

  /** Names a story after its first reply. A story without a name is fine, so failing is quiet. */
  private async nameStory(chatId: string, settings: Settings): Promise<void> {
    try {
      if (!settings.autoTitles) return;
      const chat = await readChat(this.store, chatId);
      if (chat.titleSource !== "auto") return;
      const tried = await this.store.one(
        "SELECT 1 FROM usage_log WHERE chatId = ? AND purpose = 'title'",
        [chatId],
      );
      if (tried) return;
      const story = await loadStory(this.store, chatId);
      if (!story.messages.some((message) => message.role === "user")) return;
      const said = await this.ask({
        purpose: "title",
        chatId,
        ref: settings.helperModel ?? modelFor(story, undefined, settings),
        system: await hiddenPrompt(this.store, "title"),
        text: story.messages
          .slice(0, 6)
          .map((message) => searchTextOf(message.parts).slice(0, 1_500))
          .join("\n\n"),
      });
      const title = (said.split("\n").find((line) => line.trim()) ?? "")
        .replace(/^["'“*#\s]+|["'”*.\s]+$/g, "")
        .slice(0, 80);
      if (!title) return;
      await this.store.batch([
        {
          sql: "UPDATE chats SET title = ?, updatedAt = ? WHERE id = ? AND titleSource = 'auto'",
          params: [title, this.store.now(), chatId],
        },
      ]);
      this.events.changed("chats", chatId);
    } catch {
      // The request is in the usage log, and the story keeps its plain name.
    }
  }

  /** Writes the user's next message into the message box. Nothing is saved in the story. */
  async writeAsMe(input: { chatId: string }): Promise<{ turnId: string }> {
    const turn = await this.take(input.chatId);
    return this.start(turn, async () => {
      try {
        const { store } = this;
        const settings = await readSettings(store);
        const story = await loadStory(store, turn.chatId);
        const speaker = story.cast.find((m) => m.kind === "ai" && m.leftAt === null);
        const me = story.cast.find((m) => m.id === story.chat.activeParticipantId);
        if (!speaker) throw new EngineError("CHARACTER_MISSING", "Nobody else is in this story");
        this.stage(turn, "preparing");
        const ref = modelFor(story, undefined, settings);
        const ready = await this.ai.ready(ref);
        const generation = generationFor(ready, story, undefined);
        const size = fitFor(ready, story, generation);
        const instruction = await hiddenPrompt(store, "writeAsMe");
        const { built } = await this.fit(
          (from) =>
            buildPrompt(store, this.platform, {
              story: from,
              speaker,
              ready,
              settings,
              instruction,
            }),
          story,
          size,
        );
        this.stage(turn, "waiting");
        const reply = new Reply([], [me?.name ?? "User"], ready, new Map());
        let sent = 0;
        let lastSend = 0;
        const push = () => {
          const text = searchTextOf(reply.parts);
          if (text.length <= sent) return;
          if (turn.stage !== "writing") this.stage(turn, "writing");
          this.events.emit("draft", {
            chatId: turn.chatId,
            turnId: turn.turnId,
            start: sent,
            piece: text.slice(sent),
          });
          sent = text.length;
        };
        const { message, error } = await this.request(
          ready,
          { ...generation, maxTokens: size.reserve },
          built.systemPrompt,
          built.messages,
          turn.stop.signal,
          [],
          (partial) => {
            reply.show(partial);
            if (Date.now() - lastSend < SEND_EVERY) return;
            lastSend = Date.now();
            push();
          },
        );
        reply.keep(message);
        push();
        const stopped = turn.stop.signal.aborted;
        const outcome = stopped ? "stopped" : error ? "failed" : "complete";
        const log = this.usageStatement({
          purpose: "writeAsMe",
          ready,
          usage: message.usage,
          outcome,
          chatId: turn.chatId,
        });
        await store.batch([log]);
        this.events.changed("usage");
        this.end(turn, outcome, stopped ? undefined : error, log.params?.[12] as number | null);
      } catch (error) {
        if (turn.stop.signal.aborted) this.end(turn, "stopped");
        else this.end(turn, "failed", toEngineError(error));
      }
    });
  }

  /** How full the memory is, and what fills it. Nothing is sent. */
  async measure(chatId: string) {
    const settings = await readSettings(this.store);
    const story = await loadStory(this.store, chatId);
    const speaker =
      this.candidates(story.cast)[0] ?? story.cast.find((member) => member.kind === "ai");
    if (!speaker) throw new EngineError("CHARACTER_MISSING", "Nobody else is in this story");
    const ready = await this.ai.ready(modelFor(story, speaker, settings));
    const addons =
      this.addons?.beginTurn(chatId, "preview", new AbortController().signal) ?? NO_ADDONS;
    const built = await buildPrompt(this.store, this.platform, {
      story,
      speaker,
      ready,
      settings,
      injections: await addons.inject({ story, speakerId: speaker.id, isPreview: true }),
      isPreview: true,
    });
    const fit = fitFor(ready, story, generationFor(ready, story, speaker));
    const parts: Record<string, number> = {};
    for (const part of built.parts) parts[part.kind] = (parts[part.kind] ?? 0) + part.tokens;
    const price = ready.info.price;
    return {
      total: built.estimate,
      limit: fit.limit,
      window: fit.window,
      reserve: fit.reserve,
      knowsSize: ready.knowsSize,
      parts,
      /** Near the limit: time to say so. */
      isNearLimit: built.estimate > (fit.limit - fit.reserve) * 0.85,
      isOverLimit: built.estimate > fit.limit - fit.reserve,
      costUsd: price
        ? (built.estimate * price.input + Math.min(fit.reserve, 800) * price.output) / 1e6
        : null,
      startId: story.tree.contextStart(story.leafId),
      modelId: ready.model.id,
      seesPictures: ready.info.pictures ?? null,
    };
  }
}

class UsageSum {
  count = 0;
  total: Usage = {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, totalFromProvider: false },
  };

  add(usage: Usage): void {
    const { total } = this;
    this.count += 1;
    total.input += usage.input;
    total.output += usage.output;
    total.cacheRead += usage.cacheRead;
    total.cacheWrite += usage.cacheWrite;
    total.totalTokens += usage.totalTokens;
    total.cost.total += usage.cost.total;
    total.cost.totalFromProvider ||= usage.cost.totalFromProvider ?? false;
  }
}

/** A reply as it grows: what was there, finished rounds, and the round arriving now. */
class Reply {
  parts: MessagePart[];
  private done: MessagePart[];
  private readonly earlier: MessagePart[];

  constructor(
    existing: MessagePart[],
    private readonly names: string[],
    private readonly ready: ReadyModel,
    private readonly tools: ReadonlyMap<string, TurnTool>,
  ) {
    this.earlier = existing;
    this.done = existing;
    this.parts = existing;
  }

  /** Where new text begins in a part that existed before this turn. */
  startOf(index: number): number {
    const part = this.earlier[index];
    return part && "text" in part ? part.text.length : 0;
  }

  hasWords(): boolean {
    const before = searchTextOf(this.earlier).length;
    return searchTextOf(this.parts).trim().length > 0 && searchTextOf(this.parts).length > before;
  }

  /** True once prose, live thinking, or a tool call has arrived so streaming can begin immediately. */
  hasStarted(): boolean {
    if (this.hasWords()) return true;
    return this.parts.some((part, index) => {
      const earlier = this.earlier[index];
      if (part.type === "thinking") {
        const before = earlier?.type === "thinking" ? earlier.text.length : 0;
        return part.text.trim().length > 0 && part.text.length > before;
      }
      if (part.type === "tool_call") return index >= this.earlier.length;
      return false;
    });
  }

  show(message: AssistantMessage): void {
    this.parts = this.join(this.done, this.read(message));
  }

  keep(message: AssistantMessage): void {
    this.show(message);
    this.done = this.parts;
  }

  finishTool(id: string, outcome: ToolOutcome): void {
    const change = (part: MessagePart): MessagePart =>
      part.type === "tool_call" && part.id === id && part.status === "pending"
        ? { ...part, result: outcome, status: outcome.isError ? "failed" : "done" }
        : part;
    this.done = this.done.map(change);
    this.parts = this.done;
  }

  closeTools(): void {
    this.parts = this.parts.map((part) =>
      part.type === "tool_call" && part.status === "pending"
        ? { ...part, status: "failed", result: { text: "Stopped", isError: true } }
        : part,
    );
  }

  private join(before: MessagePart[], now: MessagePart[]): MessagePart[] {
    const last = before.at(-1);
    const next = now[0];
    if (last?.type !== "text" || next?.type !== "text") return [...before, ...now];
    const gap = /[.!?…"”*,;:]$/.test(last.text) && /^\S/.test(next.text) ? " " : "";
    const joined: MessagePart = { type: "text", text: last.text + gap + next.text };
    return [...before.slice(0, -1), joined, ...now.slice(1)];
  }

  private read(message: AssistantMessage): MessagePart[] {
    const { connection, model } = this.ready;
    const sign = (value: string | undefined) =>
      value
        ? {
            signature: {
              value,
              protocol: connection.protocol,
              baseUrl: connection.baseUrl,
              modelId: model.id,
            },
          }
        : {};
    let isFirst = !this.done.some((part) => part.type === "text");
    return message.content.flatMap((part): MessagePart[] => {
      if (part.type === "text") {
        const text = isFirst ? withoutName(part.text, this.names) : part.text;
        if (text) isFirst = false;
        return text || part.textSignature
          ? [{ type: "text", text, ...sign(part.textSignature) }]
          : [];
      }
      if (part.type === "thinking") {
        return [
          {
            type: "thinking",
            text: part.redacted ? "" : part.thinking,
            ...(part.redacted && { hidden: true }),
            ...sign(part.thinkingSignature),
          },
        ];
      }
      if (part.type !== "toolCall") return [];
      return [
        {
          type: "tool_call",
          id: part.id,
          tool: part.name,
          addonId: this.tools.get(part.name)?.addonId,
          arguments: part.arguments,
          status: "pending",
          ...sign(part.thoughtSignature),
        },
      ];
    });
  }
}

/** Models in group stories like to start with "Mara:". The app already shows who speaks. */
export function withoutName(text: string, names: readonly string[]): string {
  const start = text.trimStart();
  for (const name of names) {
    for (const label of [`**${name}:**`, `**${name}**:`, `${name}:`]) {
      if (start.length < label.length && label.startsWith(start)) return "";
      if (start.startsWith(label)) return start.slice(label.length).trimStart();
    }
  }
  return start;
}
