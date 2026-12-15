import type {
  PresetAddition,
  PresetCondition,
  PresetControl,
  PresetControlValue,
  PresetControlValues,
  PresetPlace,
  PresetPromptBlock,
  PresetSection,
  PresetV1,
} from "@thelazyinn/sdk";

export type StoredPresetAddition = Omit<PresetAddition, "fill"> & {
  readonly hasFill: boolean;
};

export type PresetAdditionEntry = {
  readonly addonId: string;
  readonly addonName: string;
  readonly addition: StoredPresetAddition;
  readonly fillTexts?: Readonly<Record<string, string>>;
  readonly maxTokens?: number;
};

export type PresetActor = { readonly addonId: string; readonly name: string };

export type PresetLineChange = {
  readonly addonId: string;
  readonly addonName: string;
  readonly target: string;
  readonly how: "append" | "prepend" | "replace" | "hide";
  readonly text?: string;
};

export type PresetLayerNotice = {
  readonly addonId: string;
  readonly addonName: string;
  readonly kind: "missingPlaceTarget" | "missingLineTarget" | "tokenLimit";
  readonly target?: string;
  readonly message: string;
};

export type LayeredPresetResult = {
  readonly preset: PresetV1;
  readonly addedSectionAddons: Readonly<Record<string, PresetActor>>;
  readonly addedControlAddons: Readonly<Record<string, PresetActor>>;
  readonly addedBlockAddons: Readonly<Record<string, PresetActor>>;
  readonly hiddenControls: Readonly<Record<string, readonly PresetActor[]>>;
  readonly hiddenOptions: Readonly<
    Record<string, Readonly<Record<string, readonly PresetActor[]>>>
  >;
  readonly lineChanges: readonly PresetLineChange[];
  readonly editedPresetTargets: Readonly<Record<string, readonly PresetActor[]>>;
  readonly notices: readonly PresetLayerNotice[];
  readonly usedTokensByAddon: ReadonlyMap<string, number>;
  readonly totalUsedTokens: number;
};

type MutableSection = Omit<PresetSection, "controls"> & { controls: MutableControl[] };
type MutableControl = {
  id: string;
  type: PresetControl["type"];
  label: string;
  description?: string;
  role?: PresetControl["role"];
  depth?: number;
  showWhen?: PresetCondition;
  defaultValue: PresetControlValue;
  prompt?: string;
  offPrompt?: string;
  options?: { value: string; label: string; description?: string; prompt?: string }[];
  joinWith?: string;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  multiline?: boolean;
  placeholder?: string;
  maxLength?: number;
  maxItems?: number;
};
type MutableBlock = {
  id: string;
  name: string;
  description?: string;
  enabled?: boolean;
  role?: PresetPromptBlock["role"];
  depth?: number;
  showWhen?: PresetCondition;
  prompt: string;
  skipIfEmpty?: boolean;
};

function isPromptEmitting(control: MutableControl): boolean {
  if (control.options) return control.options.some((opt) => opt.prompt !== undefined);
  if (control.type === "toggle") {
    return control.prompt !== undefined || control.offPrompt !== undefined;
  }
  return control.prompt !== undefined;
}

function cloneCondition(condition: PresetCondition): PresetCondition {
  return JSON.parse(JSON.stringify(condition)) as PresetCondition;
}

function rewriteCondition(
  condition: PresetCondition,
  addonId: string,
  ownIds: ReadonlySet<string>,
): PresetCondition {
  if ("all" in condition) {
    return { all: condition.all.map((c) => rewriteCondition(c, addonId, ownIds)) };
  }
  if ("any" in condition) {
    return { any: condition.any.map((c) => rewriteCondition(c, addonId, ownIds)) };
  }
  if ("not" in condition) {
    return { not: rewriteCondition(condition.not, addonId, ownIds) };
  }
  if ("flag" in condition) return condition;
  if ("varNonEmpty" in condition) {
    const target = condition.varNonEmpty;
    if (!target.startsWith("control.")) return condition;
    const rawId = target.slice("control.".length);
    return ownIds.has(rawId) ? { varNonEmpty: `control.${addonId}/${rawId}` } : condition;
  }
  return ownIds.has(condition.control)
    ? { ...condition, control: `${addonId}/${condition.control}` }
    : condition;
}

function rewriteControlTemplates(
  template: string | undefined,
  addonId: string,
  ownIds: ReadonlySet<string>,
): string | undefined {
  if (template === undefined) return undefined;
  return template.replace(/\{\{\s*control\.([a-zA-Z0-9_-]+)\s*\}\}/g, (match, id: string) =>
    ownIds.has(id) ? `{{control.${addonId}/${id}}}` : match,
  );
}

function cloneControl(control: PresetControl): MutableControl {
  return JSON.parse(JSON.stringify(control)) as MutableControl;
}

function cloneBlock(block: PresetPromptBlock): MutableBlock {
  return JSON.parse(JSON.stringify(block)) as MutableBlock;
}

function cloneSection(section: PresetSection): MutableSection {
  return {
    ...section,
    ...(section.showWhen && { showWhen: cloneCondition(section.showWhen) }),
    controls: section.controls.map(cloneControl),
  };
}

function joinPromptPieces(pieces: readonly string[]): string {
  let out = "";
  for (const piece of pieces) {
    if (!piece) continue;
    if (!out) {
      out = piece;
      continue;
    }
    if (/\s$/.test(out) || /^\s/.test(piece)) {
      out += piece;
    } else if (out.includes("\n") || piece.includes("\n")) {
      out += `\n${piece}`;
    } else {
      out += ` ${piece}`;
    }
  }
  return out;
}

function defaultTokens(text: string): number {
  let other = 0;
  for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) > 0x2e7f) other += 1;
  return Math.ceil((text.length - other) / 3.6 + other * 0.9);
}

/**
 * Applies add-on `PresetAddition`s on top of a saved preset without mutating the source preset.
 * Additions stack in `entries` order. When `forPrompt` is true, hidden controls/options have their
 * prompt text suppressed while remaining in the preset structure so conditions and values stay valid.
 */
export function applyPresetLayers(
  basePreset: PresetV1,
  entries: readonly PresetAdditionEntry[],
  options: {
    forPrompt?: boolean;
    expandMacro?: (text: string, isBeforeStory: boolean) => string;
    controlValues?: PresetControlValues;
    totalTokenBudget?: number;
    countTokens?: (text: string) => number;
  } = {},
): LayeredPresetResult {
  const countTokens = options.countTokens ?? defaultTokens;
  const sections: MutableSection[] = basePreset.sections.map(cloneSection);
  const blocks: MutableBlock[] = basePreset.blocks.map(cloneBlock);
  const order: string[] = [...basePreset.order];

  const sectionById = new Map<string, MutableSection>(sections.map((s) => [s.id, s]));
  const controlById = new Map<string, MutableControl>();
  for (const s of sections) {
    for (const c of s.controls) controlById.set(c.id, c);
  }
  const blockById = new Map<string, MutableBlock>(blocks.map((b) => [b.id, b]));
  const baseTargetIds = new Set<string>([...controlById.keys(), ...blockById.keys()]);

  const addedSectionAddons: Record<string, PresetActor> = {};
  const addedControlAddons: Record<string, PresetActor> = {};
  const addedBlockAddons: Record<string, PresetActor> = {};
  const hiddenControls: Record<string, PresetActor[]> = {};
  const hiddenOptions: Record<string, Record<string, PresetActor[]>> = {};
  const lineChanges: PresetLineChange[] = [];
  const editedPresetTargets: Record<string, PresetActor[]> = {};
  const notices: PresetLayerNotice[] = [];
  const usedTokensByAddon = new Map<string, number>();
  let totalUsedTokens = 0;

  const canSpend = (
    addonId: string,
    maxTokens: number | undefined,
    text: string,
  ): { ok: boolean; tokens: number } => {
    const tokens = text.trim() ? countTokens(text) : 0;
    if (tokens === 0) return { ok: true, tokens: 0 };
    const used = usedTokensByAddon.get(addonId) ?? 0;
    if (maxTokens !== undefined && used + tokens > maxTokens) return { ok: false, tokens };
    if (
      options.totalTokenBudget !== undefined &&
      totalUsedTokens + tokens > options.totalTokenBudget
    ) {
      return { ok: false, tokens };
    }
    return { ok: true, tokens };
  };

  const spendTokens = (addonId: string, tokens: number) => {
    if (tokens <= 0) return;
    usedTokensByAddon.set(addonId, (usedTokensByAddon.get(addonId) ?? 0) + tokens);
    totalUsedTokens += tokens;
  };

  // Track order insertion points so multiple items at the same anchor preserve add-on order.
  let startInsertCount = 0;
  const afterInsertionCounts = new Map<string, number>();

  const insertOrderItem = (
    itemId: string,
    place: PresetPlace,
    addonId: string,
    addonName: string,
    rawItemId: string,
  ) => {
    const existingIdx = order.indexOf(itemId);
    if (existingIdx >= 0) order.splice(existingIdx, 1);

    if ("at" in place) {
      if (place.at === "start") {
        order.splice(startInsertCount, 0, itemId);
        startInsertCount += 1;
        return;
      }
      if (place.at === "beforeStory") {
        const idx = order.indexOf("@history");
        order.splice(idx >= 0 ? idx : order.length, 0, itemId);
        return;
      }
      const postIdx = order.indexOf("@anchor:postHistory");
      const anchor = postIdx >= 0 ? "@anchor:postHistory" : "@history";
      const baseIdx = order.indexOf(anchor);
      if (baseIdx < 0) {
        order.push(itemId);
        return;
      }
      const offset = afterInsertionCounts.get(anchor) ?? 0;
      order.splice(baseIdx + 1 + offset, 0, itemId);
      afterInsertionCounts.set(anchor, offset + 1);
      return;
    }

    if ("before" in place) {
      const idx = order.indexOf(place.before);
      if (idx >= 0) {
        order.splice(idx, 0, itemId);
        return;
      }
      notices.push({
        addonId,
        addonName,
        kind: "missingPlaceTarget",
        target: rawItemId,
        message: `${addonName}: placed "${rawItemId}" before the story because "${place.before}" wasn't in this preset.`,
      });
      const histIdx = order.indexOf("@history");
      order.splice(histIdx >= 0 ? histIdx : order.length, 0, itemId);
      return;
    }

    if ("after" in place) {
      const idx = order.indexOf(place.after);
      if (idx >= 0) {
        const offset = afterInsertionCounts.get(place.after) ?? 0;
        order.splice(idx + 1 + offset, 0, itemId);
        afterInsertionCounts.set(place.after, offset + 1);
        return;
      }
      notices.push({
        addonId,
        addonName,
        kind: "missingPlaceTarget",
        target: rawItemId,
        message: `${addonName}: placed "${rawItemId}" before the story because "${place.after}" wasn't in this preset.`,
      });
      const histIdx = order.indexOf("@history");
      order.splice(histIdx >= 0 ? histIdx : order.length, 0, itemId);
    }
  };

  type LineOp = {
    addonId: string;
    addonName: string;
    rawTarget: string;
    how: "append" | "prepend" | "replace" | "hide";
    text: string;
    maxTokens?: number;
  };
  const queuedLines = new Map<string, LineOp[]>();
  const addLineOp = (key: string, op: LineOp) => {
    const list = queuedLines.get(key) ?? [];
    list.push(op);
    queuedLines.set(key, list);
  };

  for (const entry of entries) {
    const { addonId, addonName, addition, fillTexts, maxTokens } = entry;
    if (
      addition.presets &&
      addition.presets.length > 0 &&
      !addition.presets.includes(basePreset.id)
    ) {
      continue;
    }
    const actor: PresetActor = { addonId, name: addonName };
    const ownSectionIds = new Set((addition.sections ?? []).map((s) => s.id));
    const ownControlIds = new Set<string>([
      ...(addition.sections ?? []).flatMap((s) => s.controls.map((c) => c.id)),
      ...(addition.controls ?? []).flatMap((g) => g.controls.map((c) => c.id)),
    ]);
    const ownBlockIds = new Set<string>((addition.blocks ?? []).map((b) => b.id));
    const ownIds = new Set<string>([...ownControlIds, ...ownBlockIds]);

    const prefixControl = (raw: PresetControl): MutableControl => {
      const c = cloneControl(raw);
      c.id = `${addonId}/${raw.id}`;
      if (c.showWhen) c.showWhen = rewriteCondition(c.showWhen, addonId, ownIds);
      c.prompt = rewriteControlTemplates(c.prompt, addonId, ownIds);
      c.offPrompt = rewriteControlTemplates(c.offPrompt, addonId, ownIds);
      if (c.options) {
        for (const opt of c.options) {
          opt.prompt = rewriteControlTemplates(opt.prompt, addonId, ownIds);
        }
      }
      return c;
    };

    const resolvePlace = (rawPlace: PresetPlace): PresetPlace => {
      if ("before" in rawPlace) {
        return {
          before: ownIds.has(rawPlace.before) ? `${addonId}/${rawPlace.before}` : rawPlace.before,
        };
      }
      if ("after" in rawPlace) {
        return {
          after: ownIds.has(rawPlace.after) ? `${addonId}/${rawPlace.after}` : rawPlace.after,
        };
      }
      return rawPlace;
    };

    const placeItem = (
      rawId: string,
      prefixedId: string,
      setDepth: (d: number | undefined) => void,
      currentDepth: number | undefined,
      isFillDefault: boolean,
    ) => {
      const rawPlace = addition.places?.[rawId];
      if (!rawPlace) {
        if (currentDepth !== undefined) return;
        insertOrderItem(
          prefixedId,
          isFillDefault ? { at: "afterStory" } : { at: "beforeStory" },
          addonId,
          addonName,
          rawId,
        );
        return;
      }
      if ("depth" in rawPlace) {
        setDepth(rawPlace.depth);
        return;
      }
      setDepth(undefined);
      insertOrderItem(prefixedId, resolvePlace(rawPlace), addonId, addonName, rawId);
    };

    const addControlToSection = (section: MutableSection, rawControl: PresetControl) => {
      const prefixed = prefixControl(rawControl);
      if (controlById.has(prefixed.id) || blockById.has(prefixed.id)) return;
      if (options.forPrompt) {
        const selected = options.controlValues?.[prefixed.id] ?? prefixed.defaultValue;
        let activePrompt = "";
        if (prefixed.type === "toggle") {
          activePrompt = (selected === true ? prefixed.prompt : prefixed.offPrompt) ?? "";
        } else if (prefixed.options) {
          const picked = Array.isArray(selected) ? new Set(selected) : new Set([String(selected)]);
          activePrompt = prefixed.options
            .filter((o) => picked.has(o.value) && o.prompt)
            .map((o) => o.prompt)
            .join("\n");
        } else {
          activePrompt = prefixed.prompt ?? "";
        }
        const check = canSpend(addonId, maxTokens, activePrompt);
        if (!check.ok) {
          notices.push({
            addonId,
            addonName,
            kind: "tokenLimit",
            target: rawControl.id,
            message: `${addonName}: control "${rawControl.label}" was left out because the addon's prompt limit was reached.`,
          });
          prefixed.prompt = undefined;
          prefixed.offPrompt = undefined;
          if (prefixed.options) {
            for (const opt of prefixed.options) opt.prompt = undefined;
          }
        } else {
          spendTokens(addonId, check.tokens);
        }
      }
      section.controls.push(prefixed);
      controlById.set(prefixed.id, prefixed);
      addedControlAddons[prefixed.id] = actor;
      if (isPromptEmitting(prefixed)) {
        placeItem(
          rawControl.id,
          prefixed.id,
          (d) => {
            prefixed.depth = d;
          },
          prefixed.depth,
          false,
        );
      }
    };

    for (const rawSection of addition.sections ?? []) {
      const sectionId = `${addonId}/${rawSection.id}`;
      let target = sectionById.get(sectionId);
      if (!target) {
        target = {
          ...rawSection,
          id: sectionId,
          ...(rawSection.showWhen && {
            showWhen: rewriteCondition(rawSection.showWhen, addonId, ownIds),
          }),
          controls: [],
        };
        sections.push(target);
        sectionById.set(sectionId, target);
        addedSectionAddons[sectionId] = actor;
      }
      for (const c of rawSection.controls) addControlToSection(target, c);
    }

    for (const group of addition.controls ?? []) {
      const targetId = ownSectionIds.has(group.section)
        ? `${addonId}/${group.section}`
        : group.section;
      let target = sectionById.get(targetId);
      if (!target) {
        const fallbackId = `${addonId}/section_${group.section}`;
        target = sectionById.get(fallbackId);
        if (!target) {
          target = { id: fallbackId, title: addonName, controls: [] };
          sections.push(target);
          sectionById.set(fallbackId, target);
          addedSectionAddons[fallbackId] = actor;
        }
      }
      for (const c of group.controls) addControlToSection(target, c);
    }

    const handledFillKeys = new Set<string>();
    for (const rawBlock of addition.blocks ?? []) {
      const block = cloneBlock(rawBlock);
      block.id = `${addonId}/${rawBlock.id}`;
      if (blockById.has(block.id) || controlById.has(block.id)) continue;
      if (block.showWhen) block.showWhen = rewriteCondition(block.showWhen, addonId, ownIds);
      if (fillTexts && Object.hasOwn(fillTexts, rawBlock.id)) {
        block.prompt = fillTexts[rawBlock.id] ?? "";
        handledFillKeys.add(rawBlock.id);
      }
      block.prompt = rewriteControlTemplates(block.prompt, addonId, ownIds) ?? "";
      if (options.forPrompt) {
        const check = canSpend(addonId, maxTokens, block.prompt);
        if (!check.ok) {
          notices.push({
            addonId,
            addonName,
            kind: "tokenLimit",
            target: rawBlock.id,
            message: `${addonName}: block "${rawBlock.name}" was left out because the addon's prompt limit was reached.`,
          });
          continue;
        }
        spendTokens(addonId, check.tokens);
      }
      blocks.push(block);
      blockById.set(block.id, block);
      addedBlockAddons[block.id] = actor;
      placeItem(
        rawBlock.id,
        block.id,
        (d) => {
          block.depth = d;
        },
        block.depth,
        addition.hasFill,
      );
    }

    if (fillTexts) {
      for (const [key, text] of Object.entries(fillTexts)) {
        if (handledFillKeys.has(key) || ownControlIds.has(key)) continue;
        const blockId = `${addonId}/${key}`;
        if (blockById.has(blockId) || controlById.has(blockId)) continue;
        if (options.forPrompt) {
          const check = canSpend(addonId, maxTokens, text);
          if (!check.ok) {
            notices.push({
              addonId,
              addonName,
              kind: "tokenLimit",
              target: key,
              message: `${addonName}: filled block "${key}" was left out because the addon's prompt limit was reached.`,
            });
            continue;
          }
          spendTokens(addonId, check.tokens);
        }
        const block: MutableBlock = { id: blockId, name: addonName, role: "system", prompt: text };
        blocks.push(block);
        blockById.set(blockId, block);
        addedBlockAddons[blockId] = actor;
        placeItem(
          key,
          blockId,
          (d) => {
            block.depth = d;
          },
          undefined,
          true,
        );
      }
    }

    for (const line of addition.lines ?? []) {
      const colon = line.target.indexOf(":");
      const rawTargetId = colon >= 0 ? line.target.slice(0, colon) : line.target;
      const choiceValue = colon >= 0 ? line.target.slice(colon + 1) : undefined;
      const isOwn = ownIds.has(rawTargetId);
      const resolvedId = isOwn ? `${addonId}/${rawTargetId}` : rawTargetId;

      if (!isOwn && !baseTargetIds.has(resolvedId)) {
        notices.push({
          addonId,
          addonName,
          kind: "missingLineTarget",
          target: line.target,
          message: `${addonName}: skipped line change for "${line.target}" because it isn't in this preset.`,
        });
        continue;
      }

      const targetBlock = blockById.get(resolvedId);
      const targetControl = controlById.get(resolvedId);
      if (!targetBlock && !targetControl) {
        notices.push({
          addonId,
          addonName,
          kind: "missingLineTarget",
          target: line.target,
          message: `${addonName}: skipped line change for "${line.target}" because it isn't in this preset.`,
        });
        continue;
      }
      if (choiceValue !== undefined) {
        const hasOption = targetControl?.options?.some((opt) => opt.value === choiceValue);
        if (!hasOption) {
          notices.push({
            addonId,
            addonName,
            kind: "missingLineTarget",
            target: line.target,
            message: `${addonName}: skipped line change for "${line.target}" because that option isn't in this preset.`,
          });
          continue;
        }
      }

      const key =
        targetBlock !== undefined
          ? `block:${resolvedId}`
          : choiceValue !== undefined
            ? `option:${resolvedId}:${choiceValue}`
            : `control:${resolvedId}`;
      addLineOp(key, {
        addonId,
        addonName,
        rawTarget: line.target,
        how: line.how,
        text: line.text ?? "",
        maxTokens,
      });
    }
  }

  const historyIdx = order.indexOf("@history");
  const beforeStoryIds = new Set(historyIdx < 0 ? order : order.slice(0, historyIdx));
  const isBeforeStory = (id: string, depth: number | undefined): boolean =>
    depth === undefined && beforeStoryIds.has(id);

  const prepareOps = (
    ops: readonly LineOp[],
    beforeStory: boolean,
  ): {
    hiddenBy: PresetActor[];
    replaces: LineOp[];
    prepends: LineOp[];
    appends: LineOp[];
    appliedActors: PresetActor[];
  } => {
    const hiddenBy: PresetActor[] = [];
    const replaces: LineOp[] = [];
    const prepends: LineOp[] = [];
    const appends: LineOp[] = [];
    const appliedActors: PresetActor[] = [];
    const seenActors = new Set<string>();

    for (const op of ops) {
      if (op.how === "hide") {
        hiddenBy.push({ addonId: op.addonId, name: op.addonName });
        lineChanges.push({
          addonId: op.addonId,
          addonName: op.addonName,
          target: op.rawTarget,
          how: "hide",
        });
        continue;
      }
      const expanded = options.expandMacro ? options.expandMacro(op.text, beforeStory) : op.text;
      if (options.forPrompt) {
        const check = canSpend(op.addonId, op.maxTokens, expanded);
        if (!check.ok) {
          notices.push({
            addonId: op.addonId,
            addonName: op.addonName,
            kind: "tokenLimit",
            target: op.rawTarget,
            message: `${op.addonName}: line change on "${op.rawTarget}" was skipped because the addon's prompt limit was reached.`,
          });
          continue;
        }
        spendTokens(op.addonId, check.tokens);
      }
      const withExpanded = { ...op, text: expanded };
      if (op.how === "replace") replaces.push(withExpanded);
      else if (op.how === "prepend") prepends.push(withExpanded);
      else appends.push(withExpanded);

      lineChanges.push({
        addonId: op.addonId,
        addonName: op.addonName,
        target: op.rawTarget,
        how: op.how,
        text: op.text,
      });
      if (!seenActors.has(op.addonId)) {
        seenActors.add(op.addonId);
        appliedActors.push({ addonId: op.addonId, name: op.addonName });
      }
    }
    return { hiddenBy, replaces, prepends, appends, appliedActors };
  };

  const combineText = (
    original: string | undefined,
    prepared: ReturnType<typeof prepareOps>,
  ): string | undefined => {
    const winner =
      prepared.replaces.length > 0
        ? prepared.replaces[prepared.replaces.length - 1]?.text
        : original;
    if (winner === undefined && prepared.prepends.length === 0 && prepared.appends.length === 0) {
      return undefined;
    }
    return joinPromptPieces([
      ...prepared.prepends.map((p) => p.text),
      winner ?? "",
      ...prepared.appends.map((a) => a.text),
    ]);
  };

  for (const block of blocks) {
    const ops = queuedLines.get(`block:${block.id}`);
    if (!ops?.length) continue;
    const prepared = prepareOps(ops, isBeforeStory(block.id, block.depth));
    if (prepared.hiddenBy.length > 0) {
      if (options.forPrompt) block.enabled = false;
      editedPresetTargets[block.id] = prepared.hiddenBy;
    } else {
      const nextText = combineText(block.prompt, prepared);
      if (nextText !== undefined) block.prompt = nextText;
      if (prepared.appliedActors.length > 0) {
        editedPresetTargets[block.id] = prepared.appliedActors;
      }
    }
  }

  for (const section of sections) {
    for (const control of section.controls) {
      const before = isBeforeStory(control.id, control.depth);
      const controlOps = queuedLines.get(`control:${control.id}`);
      if (controlOps?.length) {
        const prepared = prepareOps(controlOps, before);
        if (prepared.hiddenBy.length > 0) {
          hiddenControls[control.id] = prepared.hiddenBy;
          if (options.forPrompt) {
            control.prompt = undefined;
            control.offPrompt = undefined;
            if (control.options) {
              for (const opt of control.options) opt.prompt = undefined;
            }
          }
          continue;
        }
        if (control.options) {
          // Section 15: `lines` on a control with choices changes every choice.
          for (const opt of control.options) {
            const nextOpt = combineText(opt.prompt, prepared);
            if (nextOpt !== undefined) opt.prompt = nextOpt;
          }
        } else {
          const nextText = combineText(control.prompt, prepared);
          if (nextText !== undefined) control.prompt = nextText;
        }
        if (prepared.appliedActors.length > 0) {
          editedPresetTargets[control.id] = prepared.appliedActors;
        }
      }

      if (control.options) {
        for (const opt of control.options) {
          const optOps = queuedLines.get(`option:${control.id}:${opt.value}`);
          if (!optOps?.length) continue;
          const prepared = prepareOps(optOps, before);
          if (prepared.hiddenBy.length > 0) {
            hiddenOptions[control.id] = {
              ...(hiddenOptions[control.id] ?? {}),
              [opt.value]: prepared.hiddenBy,
            };
            if (options.forPrompt) opt.prompt = undefined;
          } else {
            const nextOpt = combineText(opt.prompt, prepared);
            if (nextOpt !== undefined) opt.prompt = nextOpt;
            if (prepared.appliedActors.length > 0) {
              editedPresetTargets[control.id] = [
                ...(editedPresetTargets[control.id] ?? []),
                ...prepared.appliedActors.filter(
                  (a) =>
                    !(editedPresetTargets[control.id] ?? []).some((e) => e.addonId === a.addonId),
                ),
              ];
            }
          }
        }
      }
    }
  }

  return {
    preset: {
      ...basePreset,
      sections: sections as unknown as PresetSection[],
      blocks: blocks as unknown as PresetPromptBlock[],
      order,
    },
    addedSectionAddons,
    addedControlAddons,
    addedBlockAddons,
    hiddenControls,
    hiddenOptions,
    lineChanges,
    editedPresetTargets,
    notices,
    usedTokensByAddon,
    totalUsedTokens,
  };
}
