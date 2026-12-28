import type { AssistantMessage, ImageContent, Message, TextContent } from "@earendil-works/pi-ai";
import type { PlatformBridge } from "@thelazyinn/platform";
import type {
  ChatMessage,
  Person,
  PresetControlValues,
  PresetV1,
  PromptInjection,
} from "@thelazyinn/sdk";
import { fillNames } from "../cards/card.js";
import { type MessagePart, type Store, searchTextOf } from "../db/store.js";
import { chosenStart, isRemembered, readChapters, wordForWord } from "../memory/chapters.js";
import {
  type AssembledMessage,
  assemblePrompt,
  type PromptCharacter,
} from "../presets/assembler.js";
import { HEARTHSIDE_DEFAULT_PRESET } from "../presets/defaults.js";
import type { LayeredPresetResult, PresetLayerNotice } from "../presets/layer.js";
import { type MessageRole, type MessageStatus, StoryTree } from "../stories/tree.js";
import type { Generation, ModelRef, ReadyModel } from "./ai.js";
import { EngineError } from "./errors.js";
import { type Settings, splitGeneration } from "./settings.js";

export type ChatRow = {
  id: string;
  title: string;
  titleSource: "auto" | "user";
  folderId: string | null;
  pinnedAt: number | null;
  archivedAt: number | null;
  currentLeafId: string | null;
  activeParticipantId: string | null;
  presetId: string | null;
  presetValuesJson: string;
  connectionId: string | null;
  modelId: string | null;
  generationJson: string;
  memoryLimit: number | null;
  autoMoveStart: number;
  aiPictures: number;
  takeoverAddonId: string | null;
  lastActivityAt: number;
  createdAt: number;
};

export type CastRow = {
  id: string;
  chatId: string;
  kind: "human" | "ai";
  role: "player" | "npc" | "gm";
  characterId: string | null;
  personaId: string | null;
  name: string;
  avatarHash: string | null;
  turnOrder: number;
  isMuted: number;
  connectionId: string | null;
  modelId: string | null;
  generationJson: string;
  color: string | null;
  leftAt: number | null;
};

type PathMessage = {
  id: string;
  participantId: string | null;
  role: MessageRole;
  status: MessageStatus;
  parts: MessagePart[];
  createdAt: number;
};

export type Story = {
  chat: ChatRow;
  cast: CastRow[];
  tree: StoryTree;
  /** The messages the AI can read, oldest first. */
  messages: PathMessage[];
  /** So many of them, from the oldest on, are in a chapter too and can be left out. */
  covered: number;
  leafId: string | null;
  /** Where the AI starts reading, if someone chose that. */
  startId: string | null;
  /** The most that memory may take, when everything else in the prompt leaves little. */
  memoryRoom?: number;
};

export async function readChat(store: Store, chatId: string): Promise<ChatRow> {
  const chat = await store.one<ChatRow>("SELECT * FROM chats WHERE id = ?", [chatId]);
  if (!chat) throw new EngineError("NOT_FOUND", "The story doesn't exist");
  return chat;
}

export const readCast = (store: Store, chatId: string): Promise<CastRow[]> =>
  store.all<CastRow>("SELECT * FROM chat_participants WHERE chatId = ? ORDER BY turnOrder, id", [
    chatId,
  ]);

/**
 * The story up to `leafId`, from where the AI reads it word for word. `from` is where it starts
 * when the leaf doesn't know, as for a message that is being replaced.
 */
export async function loadStory(
  store: Store,
  chatId: string,
  leafId?: string | null,
  from?: string | null,
): Promise<Story> {
  const chat = await readChat(store, chatId);
  const tree = await StoryTree.load(store, chatId);
  const leaf = tree.visibleAtOrAbove(leafId === undefined ? tree.currentLeafId : leafId);
  let path = tree.pathTo(leaf);
  let covered = 0;
  const isOn = await isRemembered(store, chat);
  let startId = isOn ? chosenStart(tree, leaf, chat) : tree.contextStart(leaf);
  const isIgnored = isOn && chat.autoMoveStart === 1;
  if (from !== undefined && !isIgnored && (!from || path.some((row) => row.id === from))) {
    startId = from;
  }
  if (isOn) {
    const chapters = await readChapters(store, chatId);
    ({ rows: path, covered } = wordForWord(path, chapters, startId));
  } else {
    path = path.filter((row) => !row.isDeleted);
    if (startId) path = path.slice(path.findIndex((row) => row.id === startId));
  }
  const rows = new Map<string, PathMessage>();
  for (let i = 0; i < path.length; i += 500) {
    const ids = path.slice(i, i + 500).map((row) => row.id);
    for (const row of await store.all<Omit<PathMessage, "parts"> & { partsJson: string }>(
      `SELECT id, participantId, role, status, partsJson, createdAt FROM messages
       WHERE id IN (${ids.map(() => "?").join(",")})`,
      ids,
    )) {
      rows.set(row.id, { ...row, parts: JSON.parse(row.partsJson) as MessagePart[] });
    }
  }
  return {
    chat,
    cast: await readCast(store, chatId),
    tree,
    messages: path.flatMap((row) => rows.get(row.id) ?? []),
    covered,
    leafId: leaf,
    startId,
  };
}

export const castRef = (row: { connectionId: string | null; modelId: string | null }) =>
  row.connectionId && row.modelId ? { connectionId: row.connectionId, modelId: row.modelId } : null;

/** Which model answers: the character's own, then the story's, then the main one. */
export function modelFor(story: Story, speaker: CastRow | undefined, settings: Settings): ModelRef {
  const ref = (speaker && castRef(speaker)) ?? castRef(story.chat) ?? settings.mainModel;
  if (!ref) throw new EngineError("NO_MODEL", "No model is chosen yet");
  return ref;
}

export function generationFor(
  ready: ReadyModel,
  story: Story,
  speaker: CastRow | undefined,
): Generation {
  return {
    ...ready.generation,
    ...splitGeneration(story.chat.generationJson).generation,
    ...JSON.parse(speaker?.generationJson ?? "{}"),
  };
}

type CharacterRow = { id: string; name: string; nickname: string | null; cardJson: string };
const asText = (value: unknown): string => (typeof value === "string" ? value : "");

export async function characterFor(store: Store, member: CastRow): Promise<PromptCharacter> {
  const row = await store.one<CharacterRow>(
    "SELECT id, name, nickname, cardJson FROM characters WHERE id = ?",
    [member.characterId ?? ""],
  );
  if (!row) {
    throw new EngineError("CHARACTER_MISSING", `${member.name} is not in the library any more`, {
      details: { participantId: member.id, name: member.name },
    });
  }
  const data = (JSON.parse(row.cardJson) as { data: Record<string, unknown> }).data;
  return {
    participantId: member.id,
    name: row.name,
    nickname: row.nickname ?? undefined,
    description: asText(data.description),
    personality: asText(data.personality),
    scenario: asText(data.scenario),
    exampleDialogue: asText(data.mes_example),
    systemPrompt: asText(data.system_prompt),
    postHistoryInstructions: asText(data.post_history_instructions),
  };
}

export async function presetFor(
  store: Store,
  chat: ChatRow,
  settings: Settings,
): Promise<{
  id: string | null;
  hash: string | null;
  preset: PresetV1;
  values: PresetControlValues;
}> {
  const ids = [chat.presetId, settings.defaultPresetId, HEARTHSIDE_DEFAULT_PRESET.id];
  for (const id of ids) {
    if (!id) continue;
    const row = await store.one<{
      id: string;
      presetJson: string;
      userDefaultsJson: string;
      contentHash: string;
    }>("SELECT id, presetJson, userDefaultsJson, contentHash FROM presets WHERE id = ?", [id]);
    if (!row) continue;
    const own = id === chat.presetId || !chat.presetId ? JSON.parse(chat.presetValuesJson) : {};
    return {
      id: row.id,
      hash: row.contentHash,
      preset: JSON.parse(row.presetJson) as PresetV1,
      values: { ...JSON.parse(row.userDefaultsJson), ...own },
    };
  }
  return { id: null, hash: null, preset: HEARTHSIDE_DEFAULT_PRESET, values: {} };
}

const PICTURE_TOKENS = 1_500;

/** A rough size. It leans high, and is corrected with the counts services report. */
export function estimateTokens(text: string): number {
  let other = 0;
  for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) > 0x2e7f) other += 1;
  return Math.ceil((text.length - other) / 3.6 + other * 0.9);
}

export type PromptAddonActor = { addonId: string; name: string };
export type PromptPartKind =
  | "preset"
  | "characters"
  | "persona"
  | "notes"
  | "lore"
  | "memory"
  | "addons"
  | "story";
export type PromptPart = {
  id: string;
  kind: PromptPartKind;
  role: "system" | "user" | "assistant";
  text: string;
  /** Who added it: a preset block, an addon, or a message. */
  source: string;
  pictures: string[];
  tokens: number;
  addedBy?: PromptAddonActor;
  editedBy?: PromptAddonActor[];
  /** Internal link to the message row, omitted when stored in `sent_prompts`. */
  sourceMessageId?: string;
};

export type BuiltPrompt = {
  parts: PromptPart[];
  presetNotices?: PresetLayerNotice[];
  systemPrompt: string;
  messages: Message[];
  estimate: number;
  /** The part of the estimate that isn't the story. */
  fixed: number;
  presetId: string | null;
  presetHash: string | null;
};

export type Injection = { addonId: string; injection: PromptInjection };

const NOTES = "notes";
/** Who lorebook entries belong to in a prompt. */
export const LORE = "lore";
/** Who the memory of a story belongs to in a prompt. */
export const MEMORY = "memory";

export function sdkParticipants(cast: readonly CastRow[]): Person[] {
  return cast
    .filter((member) => member.leftAt === null)
    .map((member) => ({
      id: member.id,
      chatId: member.chatId,
      kind: member.kind,
      role: member.role,
      name: member.name,
      ...(member.characterId && { characterId: member.characterId }),
      ...(member.personaId && { personaId: member.personaId }),
      turnOrder: member.turnOrder,
      isMuted: member.isMuted === 1,
      portrait: member.avatarHash ? { hash: member.avatarHash } : null,
    }));
}

/** Messages as addons and the assembler see them: words only, never pictures or thinking. */
export function sdkMessages(story: Story): ChatMessage[] {
  return story.messages.map((message, index) => {
    const addon = message.parts.find((part) => part.type === "addon");
    const text = `${addon ? `[${addon.name}] ` : ""}${searchTextOf(message.parts)}`;
    return {
      id: message.id,
      chatId: story.chat.id,
      parentMessageId: story.messages[index - 1]?.id ?? null,
      senderParticipantId: message.participantId,
      role: message.role,
      text,
      createdAt: message.createdAt,
    };
  });
}

/** The newest messages with who said them, for a small model. */
export function lastLines(story: Story, count: number): string[] {
  const names = new Map(story.cast.map((member) => [member.id, member.name]));
  return sdkMessages(story)
    .slice(-count)
    .map(({ senderParticipantId, text }) => {
      const who = names.get(senderParticipantId ?? "") ?? "Narrator";
      return `${who}: ${text}`;
    });
}

/** The fixed cards, notes and preset around the story, ready to send. */
export async function buildPrompt(
  store: Store,
  platform: PlatformBridge,
  input: {
    story: Story;
    speaker: CastRow;
    ready: ReadyModel;
    settings: Settings;
    injections?: readonly Injection[];
    getInjections?: (layered: LayeredPresetResult | undefined) => Promise<readonly Injection[]>;
    layerPreset?: (input: {
      preset: PresetV1;
      values: PresetControlValues;
      story: Story;
      speakerId: string;
      expandMacro: (text: string, isBeforeStory: boolean) => string;
    }) => Promise<LayeredPresetResult>;
    hasTools?: boolean;
    /** Mature content is on, and nobody in the story is under 18. */
    isMatureAllowed: boolean;
    /** The reply is spoken in a live conversation. */
    isVoiceMode?: boolean;
    /** Added after everything else, as a request to the AI. */
    instruction?: string;
    /** Sizes only: leave the pictures out. */
    isPreview?: boolean;
    addonNames?: ReadonlyMap<string, string>;
  },
): Promise<BuiltPrompt> {
  const { story, speaker, ready, settings } = input;
  const present = story.cast.filter((member) => member.leftAt === null);
  const ai = present.filter((member) => member.kind === "ai");
  const characters = await Promise.all(ai.map((member) => characterFor(store, member)));
  const human = present.find((member) => member.id === story.chat.activeParticipantId);
  const persona = human?.personaId
    ? await store.one<{ name: string; nickname: string | null; description: string }>(
        "SELECT name, nickname, description FROM personas WHERE id = ?",
        [human.personaId],
      )
    : undefined;
  const notes = await store.all<{ id: string; text: string }>(
    "SELECT id, text FROM chat_notes WHERE chatId = ? AND isEnabled = 1 ORDER BY sortOrder, createdAt",
    [story.chat.id],
  );
  const {
    preset: rawPreset,
    values,
    id: presetId,
    hash,
  } = await presetFor(store, story.chat, settings);
  const activeSpeaker = characters.find((c) => c.participantId === speaker.id) ?? {
    participantId: speaker.id,
    name: speaker.name,
  };
  const user = { name: human?.name ?? "User", nickname: persona?.nickname ?? undefined };
  const expandMacro = (text: string, isBeforeStory: boolean): string => {
    const charName =
      isBeforeStory && characters.length > 1
        ? "the character who speaks next"
        : activeSpeaker.nickname?.trim() || activeSpeaker.name;
    return text.replace(/\{\{\s*(char|user)\s*\}\}/gi, (_, key: string) =>
      key.toLowerCase() === "char" ? charName : user.name,
    );
  };
  const layered = input.layerPreset
    ? await input.layerPreset({
        preset: rawPreset,
        values,
        story,
        speakerId: speaker.id,
        expandMacro,
      })
    : undefined;
  const preset = layered?.preset ?? rawPreset;
  const injections =
    input.injections ?? (input.getInjections ? await input.getInjections(layered) : []);
  const assembled = assemblePrompt({
    // Parts stay apart here so each can be measured and shown; `toMessages` joins them.
    preset: {
      ...preset,
      historyFormatting: { ...preset.historyFormatting, coalesceAdjacentSystem: false },
    } as PresetV1,
    controlValues: values,
    activeSpeaker,
    presentCharacters: characters,
    activeUser: { ...user, description: persona?.description },
    chat: {
      id: story.chat.id,
      title: story.chat.title,
      participants: sdkParticipants(story.cast),
      formerParticipants: story.cast.filter((member) => member.leftAt !== null),
    },
    branchMessages: sdkMessages(story),
    addonInjections: [
      ...notes.map((note, index) => ({
        addonId: NOTES,
        injection: {
          id: note.id,
          anchor: { zone: "postHistory" as const },
          priority: 1000 - index,
          content: `[Remember: ${note.text}]`,
        },
      })),
      ...injections,
    ],
    hasTools: input.hasTools ?? false,
    isMatureAllowed: input.isMatureAllowed,
    isVoiceMode: input.isVoiceMode,
  });

  const byId = new Map(story.messages.map((message) => [message.id, message]));
  const cards = new Set(
    preset.blocks.filter((b) => /\{\{\s*char\.\w/.test(b.prompt)).map((b) => b.id),
  );
  const personaBlocks = new Set(
    preset.blocks.filter((b) => b.prompt.includes("user.description")).map((b) => b.id),
  );
  const kindOf = (source: string): PromptPartKind => {
    const [from, id = ""] = source.split(":");
    if (from === "history") return "story";
    if (from === "addon") {
      return id === NOTES || id === LORE || id === MEMORY ? id : "addons";
    }
    if (layered && (layered.addedBlockAddons[id] || layered.addedControlAddons[id])) {
      return "addons";
    }
    return personaBlocks.has(id) ? "persona" : cards.has(id) ? "characters" : "preset";
  };
  const scale = ready.sizeCorrection;
  const items = [...assembled.messages];
  if (input.instruction) {
    items.push({
      role: "system",
      content: fillNames(input.instruction, {
        char: activeSpeaker.nickname ?? activeSpeaker.name,
        user: user.name,
      }),
      sources: ["preset:instruction"],
    });
  }
  const seenIds = new Map<string, number>();
  const uniqueId = (base: string): string => {
    const n = (seenIds.get(base) ?? 0) + 1;
    seenIds.set(base, n);
    return n === 1 ? base : `${base}#${n}`;
  };
  const parts: PromptPart[] = items.map((item): PromptPart => {
    const source = item.sources[0] ?? "";
    const kind = kindOf(source);
    const message = item.sourceMessageId ? byId.get(item.sourceMessageId) : undefined;
    const pictures = (message?.parts ?? []).flatMap((p) => (p.type === "image" ? [p.hash] : []));
    const tools = input.hasTools
      ? (message?.parts ?? []).filter((p) => p.type === "tool_call").map((p) => JSON.stringify(p))
      : [];
    const [from, partKey = ""] = source.split(":");
    const presetAddedBy =
      from === "preset" && layered
        ? (layered.addedBlockAddons[partKey] ?? layered.addedControlAddons[partKey])
        : undefined;
    const presetEditedBy =
      from === "preset" && layered ? layered.editedPresetTargets[partKey] : undefined;
    const ownerAddonId =
      presetAddedBy?.addonId ?? (kind === "addons" && partKey ? partKey : undefined);
    const addedBy =
      presetAddedBy ??
      (ownerAddonId
        ? { addonId: ownerAddonId, name: input.addonNames?.get(ownerAddonId) ?? ownerAddonId }
        : undefined);
    return {
      id: uniqueId(source || "part"),
      kind,
      role: item.role,
      text: item.content,
      source,
      pictures,
      tokens: Math.ceil(
        (estimateTokens(item.content + tools.join("")) + 4 + pictures.length * PICTURE_TOKENS) *
          scale,
      ),
      ...(addedBy && { addedBy }),
      ...(presetEditedBy?.length && { editedBy: [...presetEditedBy] }),
      ...(item.sourceMessageId && { sourceMessageId: item.sourceMessageId }),
    };
  });
  const sum = (list: PromptPart[]) => list.reduce((total, part) => total + part.tokens, 0);
  if (!input.isPreview && ready.info.pictures === false && parts.some((p) => p.pictures.length)) {
    throw new EngineError("NO_PICTURES", "This model can't see pictures");
  }
  const finalItems: AssembledMessage[] = parts.map((p) => ({
    role: p.role,
    content: p.text,
    sources: [p.source],
    ...(p.sourceMessageId && { sourceMessageId: p.sourceMessageId }),
  }));
  const presetNotices = layered?.notices.filter((n) => n.kind !== "tokenLimit");
  return {
    parts,
    ...(presetNotices?.length && { presetNotices }),
    ...(input.isPreview
      ? { systemPrompt: "", messages: [] }
      : await toMessages(platform, finalItems, byId, ready, input.hasTools ?? false)),
    estimate: sum(parts),
    fixed: sum(parts.filter((part) => part.kind !== "story")),
    presetId,
    presetHash: hash,
  };
}

const NO_USAGE = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

export async function readPicture(platform: PlatformBridge, hash: string): Promise<string> {
  const blob = await platform.files.get(hash);
  if (!blob) throw new EngineError("NOT_FOUND", "A picture in this story is missing");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

type ToolPart = Extract<MessagePart, { type: "tool_call" }>;
export type ToolOutcome = {
  text: string;
  isError?: boolean;
  view?: unknown;
  data?: unknown;
  pictures?: { hash: string; alt?: string }[];
};

/**
 * The shape every service accepts: one system prompt, then user and assistant in turn, starting
 * with the user. Instructions after the story's start are sent as the user's.
 */
async function toMessages(
  platform: PlatformBridge,
  items: readonly AssembledMessage[],
  byId: ReadonlyMap<string, PathMessage>,
  ready: ReadyModel,
  hasTools: boolean,
): Promise<{ systemPrompt: string; messages: Message[] }> {
  const split = items.findIndex((item) => item.role !== "system");
  const head = split < 0 ? items : items.slice(0, split);
  const messages: Message[] = [];
  const { model, connection } = ready;

  const say = (content: (TextContent | ImageContent)[]) => {
    if (content.length === 0) return;
    const last = messages[messages.length - 1];
    if (last?.role === "user" && Array.isArray(last.content)) last.content.push(...content);
    else messages.push({ role: "user", content, timestamp: 0 });
  };
  const answer = (content: AssistantMessage["content"], toolUse = false) => {
    if (content.length === 0) return;
    if (messages.length === 0) say([{ type: "text", text: "[The story begins.]" }]);
    const last = messages[messages.length - 1];
    if (last?.role === "assistant" && !toolUse) {
      last.content.push(...content);
      return;
    }
    messages.push({
      role: "assistant",
      content,
      api: model.api,
      provider: model.provider,
      model: model.id,
      usage: NO_USAGE,
      stopReason: toolUse ? "toolUse" : "stop",
      timestamp: 0,
    });
  };

  for (let i = split < 0 ? items.length : split; i < items.length; i += 1) {
    const item = items[i] as AssembledMessage;
    const source = item.sourceMessageId ? byId.get(item.sourceMessageId) : undefined;
    if (item.role !== "assistant") {
      const content: (TextContent | ImageContent)[] = [];
      if (item.content.trim()) content.push({ type: "text", text: item.content });
      for (const part of source?.parts ?? []) {
        if (part.type !== "image") continue;
        const data = await readPicture(platform, part.hash);
        content.push({ type: "image", data, mimeType: part.mimeType });
      }
      say(content);
      continue;
    }
    if (!source) {
      if (item.content.trim()) answer([{ type: "text", text: item.content }]);
      continue;
    }
    const text = searchTextOf(source.parts);
    let prefix = item.content.slice(0, item.content.length - text.length);
    let content: AssistantMessage["content"] = [];
    let calls: ToolPart[] = [];
    const flush = () => {
      if (calls.length === 0) return;
      answer(content, true);
      for (const call of calls) {
        const outcome = (call.result ?? { text: "Stopped", isError: true }) as ToolOutcome;
        messages.push({
          role: "toolResult",
          toolCallId: call.id,
          toolName: call.aiName ?? call.tool,
          content: [{ type: "text", text: outcome.text || "Done" }],
          isError: outcome.isError ?? false,
          timestamp: 0,
        } as Message);
      }
      content = [];
      calls = [];
    };
    for (const part of source.parts) {
      const signature =
        "signature" in part &&
        part.signature?.protocol === connection.protocol &&
        part.signature.baseUrl === connection.baseUrl &&
        part.signature.modelId === model.id
          ? part.signature.value
          : undefined;
      if (part.type === "tool_call") {
        if (!hasTools) continue;
        calls.push(part);
        content.push({
          type: "toolCall",
          id: part.id,
          name: part.aiName ?? part.tool,
          arguments: (part.arguments ?? {}) as Record<string, never>,
          ...(signature && { thoughtSignature: signature }),
        });
        continue;
      }
      flush();
      if (part.type === "text" && part.text.trim()) {
        content.push({
          type: "text",
          text: prefix + part.text,
          ...(signature && { textSignature: signature }),
        });
        prefix = "";
      } else if (part.type === "thinking" && signature) {
        content.push({
          type: "thinking",
          thinking: part.text,
          thinkingSignature: signature,
          ...(part.hidden && { redacted: true }),
        });
      }
    }
    flush();
    if (content.some((part) => part.type !== "thinking")) answer(content);
  }
  if (messages.length === 0) say([{ type: "text", text: "[The story begins.]" }]);
  if (messages[messages.length - 1]?.role === "assistant") {
    say([{ type: "text", text: "[Go on.]" }]);
  }
  return {
    systemPrompt: head.map((item) => item.content).join("\n\n"),
    messages,
  };
}
