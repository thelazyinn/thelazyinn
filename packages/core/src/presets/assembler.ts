import {
  type ChatMessage,
  type ChatParticipant,
  InnSdkError,
  type PresetControl,
  type PresetControlValue,
  type PresetControlValues,
  type PresetPromptBlock,
  type PresetRole,
  type PresetV1,
  type PromptInjection,
} from "@thelazyinn/sdk";
import {
  buildVisibilityGraph,
  type ConditionEvalContext,
  evaluateCondition,
  sortVisibilityGraph,
} from "./conditions.js";

export interface PromptCharacter {
  readonly participantId: string;
  readonly name: string;
  readonly nickname?: string;
  readonly description?: string;
  readonly personality?: string;
  readonly scenario?: string;
  readonly exampleDialogue?: string;
  readonly systemPrompt?: string;
  readonly postHistoryInstructions?: string;
}

export interface PromptAssemblerInput {
  readonly preset: PresetV1;
  readonly controlValues?: PresetControlValues;
  readonly activeSpeaker: PromptCharacter;
  /**
   * Every character in the scene, in a fixed order. With two or more, each card is sent and the part
   * before the story reads the same whoever speaks, so providers can reuse it.
   */
  readonly presentCharacters?: readonly PromptCharacter[];
  readonly activeUser?: {
    readonly participantId?: string;
    readonly name: string;
    readonly nickname?: string;
    readonly description?: string;
  };
  readonly chat: {
    readonly id: string;
    readonly title: string;
    readonly participants: readonly ChatParticipant[];
    /** Names of people who left, for the messages they wrote. */
    readonly formerParticipants?: readonly { readonly id: string; readonly name: string }[];
  };
  readonly branchMessages: readonly ChatMessage[];
  readonly addonInjections?: readonly {
    readonly addonId: string;
    readonly injection: PromptInjection;
  }[];
  readonly hasTools: boolean;
  /** Mature content is on, and nobody in the cast might be under 18. */
  readonly isMatureAllowed?: boolean;
  readonly isVoiceMode?: boolean;
}

export interface AssembledMessage {
  readonly role: PresetRole;
  readonly content: string;
  readonly sources: readonly string[];
  readonly sourceMessageId?: string;
  readonly senderParticipantId?: string | null;
}

export interface PromptAssemblyWarning {
  readonly code: "UNKNOWN_CONTROL_OVERRIDE" | "INVALID_CONTROL_OVERRIDE" | "INVALID_ADDON_DEPTH";
  readonly message: string;
  readonly controlId?: string;
  readonly addonId?: string;
}

export interface AssembledPrompt {
  readonly messages: readonly AssembledMessage[];
  /**
   * Inclusive index of the last message at or before the end of `@anchor:staticPrefix`,
   * or -1 if no messages precede or occupy that boundary.
   */
  readonly staticPrefixEndIndex: number;
  readonly resolvedControlValues: PresetControlValues;
  readonly warnings: readonly PromptAssemblyWarning[];
}

type DepthItem = {
  readonly depth: number;
  readonly sourceKind: "preset" | "addon";
  readonly declarationOrder: number;
  readonly priority: number;
  readonly tieKey: string;
  readonly inputIndex: number;
  readonly message: AssembledMessage;
};

/** Which character the text talks about: one of them, or whoever speaks next. */
type Voice = {
  readonly expand: (text: string | undefined) => string;
  readonly interpolate: (template: string, valueOverride?: string, addonOnly?: boolean) => string;
  readonly nonEmpty: ReadonlyMap<string, boolean>;
};

const CARD_FIELD =
  /\{\{\s*char\.(description|personality|scenario|exampleDialogue|systemPrompt)\s*\}\}/;
const WHOEVER_SPEAKS = "the character who speaks next";

type TaggedAddonInjection = {
  readonly addonId: string;
  readonly injection: PromptInjection;
  readonly inputIndex: number;
};

function cloneControlValue(value: PresetControlValue): PresetControlValue {
  return Array.isArray(value) ? [...value] : value;
}

function formatControlValue(value: PresetControlValue): string {
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return value;
  return value.join(", ");
}

function resolveSingleControlOverride(
  control: PresetControl,
  raw: unknown,
  warnings: PromptAssemblyWarning[],
): PresetControlValue {
  if (control.type === "toggle") {
    if (typeof raw === "boolean") return raw;
    warnings.push({
      code: "INVALID_CONTROL_OVERRIDE",
      controlId: control.id,
      message: `Control "${control.id}" expects a boolean; using default.`,
    });
    return control.defaultValue;
  }

  if (control.type === "radio" || control.type === "select") {
    const valid = new Set(control.options.map((o) => o.value));
    if (typeof raw === "string" && valid.has(raw)) return raw;
    warnings.push({
      code: "INVALID_CONTROL_OVERRIDE",
      controlId: control.id,
      message: `Control "${control.id}" has invalid option override; using default.`,
    });
    return control.defaultValue;
  }

  if (control.type === "slider") {
    if (
      typeof raw === "number" &&
      Number.isFinite(raw) &&
      raw >= control.min &&
      raw <= control.max
    ) {
      return raw;
    }
    warnings.push({
      code: "INVALID_CONTROL_OVERRIDE",
      controlId: control.id,
      message: `Slider "${control.id}" override is outside [${control.min}, ${control.max}]; using default.`,
    });
    return control.defaultValue;
  }

  if (control.type === "text") {
    if (typeof raw !== "string") {
      warnings.push({
        code: "INVALID_CONTROL_OVERRIDE",
        controlId: control.id,
        message: `Text control "${control.id}" expects a string; using default.`,
      });
      return control.defaultValue;
    }
    if (control.maxLength !== undefined && raw.length > control.maxLength) {
      warnings.push({
        code: "INVALID_CONTROL_OVERRIDE",
        controlId: control.id,
        message: `Text control "${control.id}" exceeded maxLength (${control.maxLength}); truncated.`,
      });
      return raw.slice(0, control.maxLength);
    }
    return raw;
  }

  if (control.type === "checklist") {
    if (!Array.isArray(raw)) {
      warnings.push({
        code: "INVALID_CONTROL_OVERRIDE",
        controlId: control.id,
        message: `Checklist "${control.id}" expects a string array; using default.`,
      });
      return [...control.defaultValue];
    }
    const valid = new Set(control.options.map((o) => o.value));
    const seen = new Set<string>();
    const filtered: string[] = [];
    let normalized = false;

    for (const item of raw) {
      if (typeof item === "string" && valid.has(item)) {
        if (seen.has(item)) {
          normalized = true;
        } else {
          seen.add(item);
          filtered.push(item);
        }
      } else {
        normalized = true;
      }
    }

    if (normalized) {
      warnings.push({
        code: "INVALID_CONTROL_OVERRIDE",
        controlId: control.id,
        message: `Checklist "${control.id}" contained unknown, invalid, or duplicate option IDs; normalized.`,
      });
    }
    return filtered;
  }

  if (!Array.isArray(raw) || raw.some((item) => typeof item !== "string")) {
    warnings.push({
      code: "INVALID_CONTROL_OVERRIDE",
      controlId: control.id,
      message: `Tags control "${control.id}" expects a string array; using default.`,
    });
    return [...control.defaultValue];
  }

  let modified = false;
  const trimmed: string[] = [];
  for (const item of raw) {
    const clean = item.trim();
    if (clean !== item) {
      modified = true;
    }
    if (clean.length > 0) {
      trimmed.push(clean);
    } else {
      modified = true;
    }
  }

  let result = trimmed;
  if (control.maxItems !== undefined && result.length > control.maxItems) {
    result = result.slice(0, control.maxItems);
    modified = true;
  }

  if (modified) {
    warnings.push({
      code: "INVALID_CONTROL_OVERRIDE",
      controlId: control.id,
      message: `Tags control "${control.id}" had whitespace-trimmed/empty items or exceeded maxItems; normalized.`,
    });
  }
  return result;
}

function resolveAllControlValues(
  preset: PresetV1,
  overrides: PresetControlValues | undefined,
  controlById: ReadonlyMap<string, PresetControl>,
  warnings: PromptAssemblyWarning[],
): {
  readonly valueMap: Map<string, PresetControlValue>;
  readonly valueRecord: Record<string, PresetControlValue>;
} {
  const valueMap = new Map<string, PresetControlValue>();
  for (const section of preset.sections) {
    for (const control of section.controls) {
      valueMap.set(control.id, cloneControlValue(control.defaultValue));
    }
  }

  if (overrides) {
    for (const [id, raw] of Object.entries(overrides)) {
      const control = controlById.get(id);
      if (!control) {
        warnings.push({
          code: "UNKNOWN_CONTROL_OVERRIDE",
          controlId: id,
          message: `Unknown control override "${id}" ignored.`,
        });
        continue;
      }
      valueMap.set(id, resolveSingleControlOverride(control, raw, warnings));
    }
  }

  const valueRecord: Record<string, PresetControlValue> = {};
  for (const [id, val] of valueMap) {
    valueRecord[id] = cloneControlValue(val);
  }
  return { valueMap, valueRecord };
}

/** Resolves effective control values for a preset + saved overrides (falling back to defaults). */
export function resolvePresetControlValues(
  preset: PresetV1,
  overrides: PresetControlValues | undefined,
): Record<string, PresetControlValue> {
  const controlById = new Map<string, PresetControl>();
  for (const section of preset.sections) {
    for (const control of section.controls) controlById.set(control.id, control);
  }
  return resolveAllControlValues(preset, overrides, controlById, []).valueRecord;
}

function renderControlMessage(
  control: PresetControl,
  value: PresetControlValue,
  interpolate: (template: string, valueOverride?: string) => string,
): AssembledMessage | null {
  let content: string | undefined;

  if (control.type === "toggle") {
    const tpl = value === true ? control.prompt : control.offPrompt;
    if (tpl === undefined) return null;
    content = interpolate(tpl, formatControlValue(value));
  } else if (control.type === "radio" || control.type === "select") {
    const selected = control.options.find((opt) => opt.value === value);
    if (!selected?.prompt) return null;
    content = interpolate(selected.prompt, selected.value);
  } else if (control.type === "checklist") {
    const selectedValues = new Set(value as readonly string[]);
    const parts: string[] = [];
    for (const opt of control.options) {
      if (!selectedValues.has(opt.value) || opt.prompt === undefined) continue;
      const rendered = interpolate(opt.prompt, opt.value);
      if (rendered.trim().length > 0) parts.push(rendered);
    }
    if (parts.length === 0) return null;
    content = parts.join(control.joinWith ?? "\n\n");
  } else if (control.type === "slider") {
    if (control.prompt === undefined) return null;
    content = interpolate(control.prompt, formatControlValue(value));
  } else if (control.type === "text") {
    const text = value as string;
    if (text.trim().length === 0 || control.prompt === undefined) return null;
    content = interpolate(control.prompt, text);
  } else {
    const tags = value as readonly string[];
    if (tags.length === 0 || control.prompt === undefined) return null;
    content = interpolate(control.prompt, formatControlValue(tags));
  }

  if (content.trim().length === 0) return null;
  return {
    role: control.role ?? "system",
    content,
    sources: [`preset:${control.id}`],
  };
}

function renderBlockMessage(
  block: PresetPromptBlock,
  interpolate: (template: string, valueOverride?: string) => string,
): AssembledMessage | null {
  const rendered = interpolate(block.prompt);
  if (block.skipIfEmpty !== false && rendered.trim().length === 0) return null;
  return {
    role: block.role ?? "system",
    content: rendered,
    sources: [`preset:${block.id}`],
  };
}

/** Blocks about one character's card, sent once for everyone present in a group. */
function isCardBlock(block: PresetPromptBlock | undefined): boolean {
  return block !== undefined && block.depth === undefined && CARD_FIELD.test(block.prompt);
}

function buildEffectiveOrder(order: readonly string[]): string[] {
  const result = [...order];
  if (!result.includes("@anchor:staticPrefix")) {
    result.unshift("@anchor:staticPrefix");
  }
  const historyIdx = result.indexOf("@history");
  if (historyIdx !== -1 && !result.includes("@anchor:beforeHistory")) {
    result.splice(historyIdx, 0, "@anchor:beforeHistory");
  }
  const nextHistoryIdx = result.indexOf("@history");
  if (nextHistoryIdx !== -1 && !result.includes("@anchor:postHistory")) {
    result.splice(nextHistoryIdx + 1, 0, "@anchor:postHistory");
  }
  return result;
}

function compareAddonOrder(
  aPriority: number,
  aTieKey: string,
  aIndex: number,
  bPriority: number,
  bTieKey: string,
  bIndex: number,
): number {
  const pDiff = bPriority - aPriority;
  if (pDiff !== 0) return pDiff;
  if (aTieKey < bTieKey) return -1;
  if (aTieKey > bTieKey) return 1;
  return aIndex - bIndex;
}

function sortAddonBucket(entries: TaggedAddonInjection[]): AssembledMessage[] {
  entries.sort((a, b) =>
    compareAddonOrder(
      a.injection.priority ?? 0,
      `${a.addonId}:${a.injection.id}`,
      a.inputIndex,
      b.injection.priority ?? 0,
      `${b.addonId}:${b.injection.id}`,
      b.inputIndex,
    ),
  );

  return entries.map((entry) => ({
    role: entry.injection.role ?? "system",
    content: entry.injection.content,
    sources: [`addon:${entry.addonId}:${entry.injection.id}`],
  }));
}

/**
 * Compiles a validated `lazyinn-preset/v1` preset, per-chat control overrides,
 * active speaker/user/chat context, branch messages, and addon injections into
 * a deterministic, KV-cache-friendly prompt message array.
 */
export function assemblePrompt(input: PromptAssemblerInput): AssembledPrompt {
  const { preset } = input;
  const warnings: PromptAssemblyWarning[] = [];
  const activeUser = input.activeUser ?? { name: "User" };

  const sectionById = new Map(preset.sections.map((section) => [section.id, section]));
  const controlById = new Map<string, PresetControl>();
  const parentSectionByControlId = new Map<string, string>();
  const blockById = new Map(preset.blocks.map((block) => [block.id, block]));

  for (const section of preset.sections) {
    for (const control of section.controls) {
      controlById.set(control.id, control);
      parentSectionByControlId.set(control.id, section.id);
    }
  }

  const { valueMap, valueRecord } = resolveAllControlValues(
    preset,
    input.controlValues,
    controlById,
    warnings,
  );

  const activeParticipants = [...input.chat.participants]
    .filter((p) => !p.isMuted)
    .sort((a, b) => a.turnOrder - b.turnOrder);
  const activeParticipantsText = activeParticipants.map((p) => p.name).join(", ");

  const aiCount = input.chat.participants.filter((p) => p.kind === "ai").length;
  const humanCount = input.chat.participants.filter((p) => p.kind === "human").length;
  const isGroupChat = aiCount > 1 || humanCount > 1;

  const makeVoice = (character: PromptCharacter): Voice => {
    const nickname = character.nickname?.trim() || character.name;
    const expand = (text: string | undefined): string => {
      if (!text) return "";
      return text.replace(/\{\{\s*(char|user)\s*\}\}/gi, (_, key: string) =>
        key.toLowerCase() === "char" ? nickname : activeUser.name,
      );
    };
    // Card instructions are added to the preset's own, so {{original}} has nothing left to insert.
    const expandInstructions = (text: string | undefined): string =>
      expand(text?.replace(/\{\{\s*original\s*\}\}/gi, "")).trim();
    const vars = new Map<string, string>([
      ["char", nickname],
      ["char.name", character.name],
      ["char.nickname", nickname],
      ["char.description", expand(character.description)],
      ["char.personality", expand(character.personality)],
      ["char.scenario", expand(character.scenario)],
      ["char.exampleDialogue", expand(character.exampleDialogue)],
      ["char.systemPrompt", expandInstructions(character.systemPrompt)],
      ["char.postHistoryInstructions", expandInstructions(character.postHistoryInstructions)],
      ["user", activeUser.name],
      ["user.name", activeUser.name],
      ["user.nickname", activeUser.nickname?.trim() || activeUser.name],
      ["user.description", expand(activeUser.description)],
      ["chat.title", input.chat.title],
      ["chat.isGroup", isGroupChat ? "true" : "false"],
      ["chat.participants", activeParticipantsText],
      ["chat.messageCount", String(input.branchMessages.length)],
      ["tools.active", input.hasTools ? "true" : "false"],
    ]);
    const nonEmpty = new Map([...vars].map(([key, value]) => [key, value.trim().length > 0]));
    nonEmpty.set("char.nickname", (character.nickname?.trim().length ?? 0) > 0);
    nonEmpty.set("user.nickname", (activeUser.nickname?.trim().length ?? 0) > 0);
    const interpolate = (template: string, valueOverride?: string, addonOnly = false): string =>
      template.replace(/\{\{\s*([a-zA-Z0-9_./-]+)\s*\}\}/g, (match, key: string) => {
        if (key === "value" && valueOverride !== undefined) return expand(valueOverride);
        if (addonOnly) {
          if (key === "char") return nickname;
          if (key === "user") return activeUser.name;
          if (key.startsWith("control.")) {
            const controlId = key.slice("control.".length);
            if (!controlById.has(controlId)) return match;
            if (hiddenControlIds.has(controlId)) return "";
            const val = valueMap.get(controlId);
            return val !== undefined ? expand(formatControlValue(val)) : "";
          }
          return match;
        }
        const builtin = vars.get(key);
        if (builtin !== undefined) return builtin;
        if (key.startsWith("control.")) {
          const controlId = key.slice("control.".length);
          if (!controlById.has(controlId)) return match;
          if (hiddenControlIds.has(controlId)) return "";
          const val = valueMap.get(controlId);
          return val !== undefined ? expand(formatControlValue(val)) : "";
        }
        return match;
      });
    return { expand, interpolate, nonEmpty };
  };

  const hiddenSectionIds = new Set<string>();
  const hiddenControlIds = new Set<string>();
  const speakerVoice = makeVoice(input.activeSpeaker);
  const cast = input.presentCharacters ?? [];
  const everyVoice = cast.length > 1 ? cast.map(makeVoice) : null;
  const sharedVoice = everyVoice
    ? makeVoice({ ...input.activeSpeaker, name: WHOEVER_SPEAKS, nickname: undefined })
    : speakerVoice;
  const effectiveOrder = buildEffectiveOrder(preset.order);
  const historyAt = effectiveOrder.indexOf("@history");
  const beforeStory = new Set(historyAt < 0 ? effectiveOrder : effectiveOrder.slice(0, historyAt));

  const visibilityGraph = buildVisibilityGraph(preset.sections);
  const graphSort = sortVisibilityGraph(visibilityGraph);
  if (!graphSort.ok) {
    throw new InnSdkError(
      "VALIDATION_ERROR",
      `Circular showWhen dependency detected involving ${graphSort.cycleNode}.`,
    );
  }

  const contextFor = (voice: Voice): ConditionEvalContext => ({
    controlById,
    resolvedValues: valueMap,
    hiddenControlIds,
    rawNonEmptyBuiltins: voice.nonEmpty,
    flags: {
      isGroupChat,
      hasTools: input.hasTools,
      matureContent: input.isMatureAllowed === true,
      isVoiceMode: input.isVoiceMode === true,
    },
  });
  const evalCtx = contextFor(speakerVoice);

  for (const node of graphSort.order) {
    if (node.startsWith("section:")) {
      const sectionId = node.slice("section:".length);
      const section = sectionById.get(sectionId);
      if (section?.showWhen && !evaluateCondition(section.showWhen, evalCtx)) {
        hiddenSectionIds.add(sectionId);
      }
      continue;
    }

    const controlId = node.slice("control:".length);
    const parentSectionId = parentSectionByControlId.get(controlId);
    if (parentSectionId !== undefined && hiddenSectionIds.has(parentSectionId)) {
      hiddenControlIds.add(controlId);
      continue;
    }
    const control = controlById.get(controlId);
    if (control?.showWhen && !evaluateCondition(control.showWhen, evalCtx)) {
      hiddenControlIds.add(controlId);
    }
  }

  const renderedItemMessages = new Map<string, AssembledMessage>();
  const depthItems: DepthItem[] = [];
  let declarationCounter = 0;

  for (const section of preset.sections) {
    for (const control of section.controls) {
      const order = declarationCounter++;
      if (hiddenControlIds.has(control.id)) continue;
      const value = valueMap.get(control.id);
      if (value === undefined) continue;
      const voice =
        control.depth === undefined && beforeStory.has(control.id) ? sharedVoice : speakerVoice;
      const msg = renderControlMessage(control, value, (tpl, val) =>
        voice.interpolate(tpl, val, control.id.includes("/")),
      );
      if (!msg) continue;
      if (control.depth !== undefined) {
        depthItems.push({
          depth: control.depth,
          sourceKind: "preset",
          declarationOrder: order,
          priority: 0,
          tieKey: "",
          inputIndex: 0,
          message: msg,
        });
      } else {
        renderedItemMessages.set(control.id, msg);
      }
    }
  }

  for (const block of preset.blocks) {
    const order = declarationCounter++;
    if (block.enabled === false) continue;
    if (everyVoice && isCardBlock(block)) continue;
    if (block.showWhen && !evaluateCondition(block.showWhen, evalCtx)) continue;
    const voice =
      block.depth === undefined && beforeStory.has(block.id) ? sharedVoice : speakerVoice;
    const msg = renderBlockMessage(block, (tpl, val) =>
      voice.interpolate(tpl, val, block.id.includes("/")),
    );
    if (!msg) continue;
    if (block.depth !== undefined) {
      depthItems.push({
        depth: block.depth,
        sourceKind: "preset",
        declarationOrder: order,
        priority: 0,
        tieKey: "",
        inputIndex: 0,
        message: msg,
      });
    } else {
      renderedItemMessages.set(block.id, msg);
    }
  }

  const staticBucket: TaggedAddonInjection[] = [];
  const beforeHistoryBucket: TaggedAddonInjection[] = [];
  const postHistoryBucket: TaggedAddonInjection[] = [];

  (input.addonInjections ?? []).forEach(({ addonId, injection: rawInjection }, inputIndex) => {
    const injection: PromptInjection = {
      id: rawInjection.id,
      anchor: rawInjection.anchor,
      role: rawInjection.role,
      priority: rawInjection.priority,
      content: (rawInjection.anchor.zone === "staticPrefix" ||
      rawInjection.anchor.zone === "beforeHistory"
        ? sharedVoice
        : speakerVoice
      ).expand(rawInjection.content),
    };
    if (injection.content.trim().length === 0) return;
    const { anchor } = injection;
    if (anchor.zone === "staticPrefix") {
      staticBucket.push({ addonId, injection, inputIndex });
    } else if (anchor.zone === "beforeHistory") {
      beforeHistoryBucket.push({ addonId, injection, inputIndex });
    } else if (anchor.zone === "postHistory") {
      postHistoryBucket.push({ addonId, injection, inputIndex });
    } else if (!Number.isInteger(anchor.depth) || anchor.depth < 0) {
      warnings.push({
        code: "INVALID_ADDON_DEPTH",
        addonId,
        message: `Addon "${addonId}" injection "${injection.id}" has invalid depth ${String(anchor.depth)}; skipped.`,
      });
    } else {
      depthItems.push({
        depth: anchor.depth,
        sourceKind: "addon",
        declarationOrder: 0,
        priority: injection.priority ?? 0,
        tieKey: `${addonId}:${injection.id}`,
        inputIndex,
        message: {
          role: injection.role ?? "system",
          content: injection.content,
          sources: [`addon:${addonId}:${injection.id}`],
        },
      });
    }
  });

  const participantNameById = new Map(
    [...(input.chat.formerParticipants ?? []), ...input.chat.participants].map((p) => [
      p.id,
      p.name,
    ]),
  );
  const speakerPrefixMode = preset.historyFormatting?.speakerPrefixMode ?? "groupOnly";
  const shouldPrefixSpeaker =
    speakerPrefixMode === "always" || (speakerPrefixMode === "groupOnly" && isGroupChat);
  const speakerPrefixTemplate = preset.historyFormatting?.speakerPrefixTemplate ?? "{{name}}: ";

  const historyMessages: AssembledMessage[] = input.branchMessages.map((msg) => {
    let content = msg.text;
    if (
      shouldPrefixSpeaker &&
      msg.role !== "system" &&
      content.trim().length > 0 &&
      msg.senderParticipantId !== null
    ) {
      const speakerName = participantNameById.get(msg.senderParticipantId);
      if (speakerName !== undefined) {
        const prefix = speakerPrefixTemplate.replace(/\{\{\s*name\s*\}\}/g, () => speakerName);
        content = `${prefix}${content}`;
      }
    }
    return {
      role: msg.role,
      content,
      sources: [`history:${msg.id}`],
      sourceMessageId: msg.id,
      senderParticipantId: msg.senderParticipantId,
    };
  });

  const historyLen = historyMessages.length;
  const depthBuckets: DepthItem[][] = Array.from({ length: historyLen + 1 }, () => []);
  for (const item of depthItems) {
    const pos = Math.max(0, historyLen - item.depth);
    depthBuckets[pos]?.push(item);
  }
  for (const bucket of depthBuckets) {
    bucket.sort((a, b) => {
      if (b.depth !== a.depth) return b.depth - a.depth;
      if (a.sourceKind !== b.sourceKind) return a.sourceKind === "preset" ? -1 : 1;
      if (a.sourceKind === "preset") return a.declarationOrder - b.declarationOrder;
      return compareAddonOrder(
        a.priority,
        a.tieKey,
        a.inputIndex,
        b.priority,
        b.tieKey,
        b.inputIndex,
      );
    });
  }

  const rawMessages: AssembledMessage[] = [];
  let staticBoundaryPreIndex: number | null = null;

  for (let at = 0; at < effectiveOrder.length; at += 1) {
    const item = effectiveOrder[at] as string;
    if (everyVoice && isCardBlock(blockById.get(item))) {
      const run: PresetPromptBlock[] = [];
      for (; at < effectiveOrder.length; at += 1) {
        const block = blockById.get(effectiveOrder[at] as string);
        if (!block || !isCardBlock(block)) break;
        if (block.enabled !== false) run.push(block);
      }
      at -= 1;
      everyVoice.forEach((voice, index) => {
        const said = run.flatMap((block) => {
          if (block.showWhen && !evaluateCondition(block.showWhen, contextFor(voice))) return [];
          const msg = renderBlockMessage(block, (tpl, val) =>
            voice.interpolate(tpl, val, block.id.includes("/")),
          );
          return msg ? [msg] : [];
        });
        const first = said[0];
        if (!first) return;
        rawMessages.push(
          { ...first, content: `# ${cast[index]?.name}\n\n${first.content}` },
          ...said.slice(1),
        );
      });
      continue;
    }
    if (item === "@anchor:staticPrefix") {
      rawMessages.push(...sortAddonBucket(staticBucket));
      staticBoundaryPreIndex = rawMessages.length - 1;
      continue;
    }
    if (item === "@anchor:beforeHistory") {
      rawMessages.push(...sortAddonBucket(beforeHistoryBucket));
      continue;
    }
    if (item === "@anchor:postHistory") {
      rawMessages.push(...sortAddonBucket(postHistoryBucket));
      continue;
    }
    if (item === "@history") {
      for (let i = 0; i < historyLen; i += 1) {
        for (const depthItem of depthBuckets[i] ?? []) {
          rawMessages.push(depthItem.message);
        }
        const histMsg = historyMessages[i];
        if (histMsg) rawMessages.push(histMsg);
      }
      for (const depthItem of depthBuckets[historyLen] ?? []) {
        rawMessages.push(depthItem.message);
      }
      continue;
    }
    if (controlById.has(item) || blockById.has(item)) {
      const rendered = renderedItemMessages.get(item);
      if (rendered) rawMessages.push(rendered);
    }
  }

  const shouldCoalesce = preset.historyFormatting?.coalesceAdjacentSystem !== false;
  const finalMessages: AssembledMessage[] = [];
  let staticPrefixEndIndex = -1;

  for (let i = 0; i < rawMessages.length; i += 1) {
    const msg = rawMessages[i];
    if (!msg) continue;
    const prev = finalMessages[finalMessages.length - 1];
    const crossesStaticBoundary =
      staticBoundaryPreIndex !== null && i === staticBoundaryPreIndex + 1;

    if (
      shouldCoalesce &&
      prev &&
      !crossesStaticBoundary &&
      prev.role === "system" &&
      msg.role === "system" &&
      prev.sourceMessageId === undefined &&
      msg.sourceMessageId === undefined
    ) {
      finalMessages[finalMessages.length - 1] = {
        role: "system",
        content: `${prev.content}\n\n${msg.content}`,
        sources: [...prev.sources, ...msg.sources],
      };
    } else {
      finalMessages.push(msg);
    }

    if (staticBoundaryPreIndex !== null && i === staticBoundaryPreIndex) {
      staticPrefixEndIndex = finalMessages.length - 1;
    }
  }

  return {
    messages: finalMessages,
    staticPrefixEndIndex,
    resolvedControlValues: valueRecord,
    warnings,
  };
}
