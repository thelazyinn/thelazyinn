import type {
  PresetCondition,
  PresetControl,
  PresetControlValue,
  PresetControlValues,
  PresetPromptBlock,
  PresetV1,
} from "@thelazyinn/sdk";

export type Resolved = ReadonlyMap<string, PresetControlValue>;

const isTexts = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

function fits(control: PresetControl, value: unknown): value is PresetControlValue {
  switch (control.type) {
    case "toggle":
      return typeof value === "boolean";
    case "radio":
    case "select":
    case "text":
      return typeof value === "string";
    case "slider":
      return typeof value === "number" && Number.isFinite(value);
    default:
      return isTexts(value);
  }
}

export const allControls = (preset: PresetV1): PresetControl[] =>
  preset.sections.flatMap((section) => [...section.controls]);

/** What each control is set to: the saved value when it still fits, otherwise its default. */
export function resolveValues(preset: PresetV1, values: PresetControlValues): Resolved {
  return new Map(
    allControls(preset).map((control) => {
      const saved = values[control.id];
      return [control.id, fits(control, saved) ? saved : control.defaultValue];
    }),
  );
}

/**
 * Whether a condition holds. Things only a story knows (group or not, tools, the character's
 * fields) count as true, so every control that could ever show is visible here.
 */
export function holds(
  condition: PresetCondition,
  resolved: Resolved,
  hidden: ReadonlySet<string>,
  isMatureOn = true,
  isVoiceMode = false,
): boolean {
  const inside = (child: PresetCondition) =>
    holds(child, resolved, hidden, isMatureOn, isVoiceMode);
  if ("all" in condition) return condition.all.every(inside);
  if ("any" in condition) return condition.any.some(inside);
  if ("not" in condition) return !inside(condition.not);
  if ("flag" in condition) {
    if (condition.flag === "isVoiceMode") return isVoiceMode;
    return condition.flag !== "matureContent" || isMatureOn;
  }
  if ("varNonEmpty" in condition) {
    const target = condition.varNonEmpty;
    if (!target.startsWith("control.")) return true;
    const id = target.slice("control.".length);
    if (hidden.has(id)) return false;
    const value = resolved.get(id);
    if (typeof value === "string") return value.trim().length > 0;
    return isTexts(value) && value.some((item) => item.trim().length > 0);
  }
  if (hidden.has(condition.control)) return false;
  const value = resolved.get(condition.control);
  if ("eq" in condition) return value === condition.eq;
  if ("neq" in condition) return value !== condition.neq;
  if ("in" in condition) {
    return (
      (typeof value === "boolean" || typeof value === "string" || typeof value === "number") &&
      condition.in.includes(value)
    );
  }
  if ("contains" in condition) {
    if (typeof value === "string") return value.includes(condition.contains);
    return isTexts(value) && value.includes(condition.contains);
  }
  if (typeof value !== "number") return false;
  if (condition.gt !== undefined && !(value > condition.gt)) return false;
  if (condition.gte !== undefined && !(value >= condition.gte)) return false;
  if (condition.lt !== undefined && !(value < condition.lt)) return false;
  if (condition.lte !== undefined && !(value <= condition.lte)) return false;
  return true;
}

export type Hidden = { sections: ReadonlySet<string>; controls: ReadonlySet<string> };

/** Which sections and controls are hidden for these values. A control in a hidden section is hidden. */
export function hiddenParts(
  preset: PresetV1,
  values: PresetControlValues,
  isMatureOn = true,
): Hidden {
  const resolved = resolveValues(preset, values);
  let sections = new Set<string>();
  let controls = new Set<string>();
  // A story is both written and spoken, so what counts in either is shown.
  const isShown = (condition: PresetCondition | undefined) =>
    !condition ||
    [false, true].some((isTalk) => holds(condition, resolved, controls, isMatureOn, isTalk));
  const passes = preset.sections.length + allControls(preset).length + 1;
  for (let pass = 0; pass < passes; pass += 1) {
    const nextSections = new Set<string>();
    const nextControls = new Set<string>();
    for (const section of preset.sections) {
      const isHidden = !isShown(section.showWhen);
      if (isHidden) nextSections.add(section.id);
      for (const control of section.controls) {
        if (isHidden || !isShown(control.showWhen)) {
          nextControls.add(control.id);
        }
      }
    }
    const same =
      nextSections.size === sections.size &&
      nextControls.size === controls.size &&
      [...nextControls].every((id) => controls.has(id));
    sections = nextSections;
    controls = nextControls;
    if (same) break;
  }
  return { sections, controls };
}

const quote = (value: boolean | string | number): string =>
  typeof value === "string" ? `“${value}”` : String(value);

/** A short sentence for when a block or control shows, in the preset's own words. */
export function describeCondition(condition: PresetCondition, preset: PresetV1): string {
  const controls = new Map(allControls(preset).map((control) => [control.id, control]));
  const nameOf = (id: string) => controls.get(id)?.label ?? id;
  const optionName = (id: string, value: boolean | string | number) => {
    const control = controls.get(id);
    const option =
      control && "options" in control ? control.options.find((o) => o.value === value) : undefined;
    return option ? option.label : quote(value);
  };
  const say = (c: PresetCondition): string => {
    if ("all" in c) return c.all.map(say).join(" and ");
    if ("any" in c) return c.any.map(say).join(" or ");
    if ("not" in c) return `not (${say(c.not)})`;
    if ("flag" in c) {
      if (c.flag === "matureContent") return "mature content is on";
      if (c.flag === "isVoiceMode") return "you talk in voice mode";
      return c.flag === "isGroupChat" ? "the story has several characters" : "tools are on";
    }
    if ("varNonEmpty" in c) {
      const target = c.varNonEmpty;
      const id = target.startsWith("control.") ? target.slice("control.".length) : target;
      return `${target.startsWith("control.") ? nameOf(id) : id} is filled in`;
    }
    if ("eq" in c) {
      return typeof c.eq === "boolean"
        ? `${nameOf(c.control)} is ${c.eq ? "on" : "off"}`
        : `${nameOf(c.control)} is ${optionName(c.control, c.eq)}`;
    }
    if ("neq" in c) return `${nameOf(c.control)} is not ${optionName(c.control, c.neq)}`;
    if ("in" in c) {
      return `${nameOf(c.control)} is ${c.in.map((v) => optionName(c.control, v)).join(" or ")}`;
    }
    if ("contains" in c) return `${nameOf(c.control)} includes ${quote(c.contains)}`;
    const parts: string[] = [];
    if (c.gt !== undefined) parts.push(`above ${c.gt}`);
    if (c.gte !== undefined) parts.push(`at least ${c.gte}`);
    if (c.lt !== undefined) parts.push(`below ${c.lt}`);
    if (c.lte !== undefined) parts.push(`at most ${c.lte}`);
    return `${nameOf(c.control)} is ${parts.join(" and ")}`;
  };
  return say(condition);
}

/** The blocks in the order they are sent. Blocks placed by depth in the story come last. */
export function orderedBlocks(preset: PresetV1): PresetPromptBlock[] {
  const byId = new Map(preset.blocks.map((block) => [block.id, block]));
  const seen = new Set<string>();
  const list: PresetPromptBlock[] = [];
  for (const id of preset.order) {
    const block = byId.get(id);
    if (block && !seen.has(id)) {
      seen.add(id);
      list.push(block);
    }
  }
  return [...list, ...preset.blocks.filter((block) => !seen.has(block.id))];
}

export function moveBlock(preset: PresetV1, id: string, by: -1 | 1): PresetV1 {
  const list = orderedBlocks(preset);
  const from = list.findIndex((block) => block.id === id);
  const other = list[from + by];
  const block = list[from];
  if (!block || !other) return preset;
  const order = [...preset.order];
  const a = order.indexOf(block.id);
  const b = order.indexOf(other.id);
  if (a >= 0 && b >= 0) {
    order[a] = other.id;
    order[b] = block.id;
    return { ...preset, order };
  }
  if (a < 0 && b < 0) {
    const blocks = [...preset.blocks];
    const x = blocks.indexOf(block);
    const y = blocks.indexOf(other);
    blocks[x] = other;
    blocks[y] = block;
    return { ...preset, blocks };
  }
  return preset;
}

export function addBlock(preset: PresetV1): PresetV1 {
  const taken = new Set([
    ...preset.blocks.map((b) => b.id),
    ...allControls(preset).map((c) => c.id),
  ]);
  let number = preset.blocks.length + 1;
  while (taken.has(`block-${number}`)) number += 1;
  const id = `block-${number}`;
  const at = ["@anchor:staticPrefix", "@history"]
    .map((marker) => preset.order.indexOf(marker))
    .find((index) => index >= 0);
  const order = [...preset.order];
  order.splice(at ?? order.length, 0, id);
  const block: PresetPromptBlock = { id, name: "New block", role: "system", prompt: "" };
  return { ...preset, blocks: [...preset.blocks, block], order };
}

export function removeBlock(preset: PresetV1, id: string): PresetV1 {
  return {
    ...preset,
    blocks: preset.blocks.filter((block) => block.id !== id),
    order: preset.order.filter((item) => item !== id),
  };
}

export function changeBlock(
  preset: PresetV1,
  id: string,
  changes: Partial<Omit<PresetPromptBlock, "id">>,
): PresetV1 {
  return {
    ...preset,
    blocks: preset.blocks.map((block) => (block.id === id ? { ...block, ...changes } : block)),
  };
}

/** A small preset to start from. The engine gives it its own id when it is saved. */
export const newPreset = (name: string): PresetV1 => ({
  schemaVersion: "lazyinn-preset/v1",
  id: "new-preset",
  name,
  sections: [],
  blocks: [
    {
      id: "instructions",
      name: "Instructions",
      role: "system",
      prompt:
        "You are {{char}}, in a story with {{user}}. Stay in character and write the next reply.",
    },
  ],
  order: [
    "instructions",
    "@anchor:staticPrefix",
    "@anchor:beforeHistory",
    "@history",
    "@anchor:postHistory",
  ],
});

/** The engine names a problem by its place, such as `blocks.2.prompt: …`. Say which block it is. */
export function describeIssue(preset: PresetV1, message: string): string {
  const found = /^blocks\.(\d+)\.([\w.]*): (.*)$/s.exec(message);
  const block = found?.[1] ? preset.blocks[Number(found[1])] : undefined;
  if (!found || !block) return message;
  const part = found[2] === "prompt" ? "text" : found[2];
  return `The ${part} of “${block.name}”: ${found[3]}`;
}
