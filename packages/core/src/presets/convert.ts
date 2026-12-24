import {
  BUILTIN_TEMPLATE_VARS,
  PRESET_SCHEMA_VERSION,
  PROMPT_ONLY_TEMPLATE_VARS,
  type PresetControl,
  type PresetPromptBlock,
  type PresetRole,
  type PresetV1,
  type ToggleControl,
} from "@thelazyinn/sdk";

export type ConversionNote = { readonly level: "info" | "warning"; readonly text: string };
export type Conversion = { readonly preset: PresetV1; readonly notes: readonly ConversionNote[] };
export type ConvertResult =
  | { readonly ok: true; readonly conversion: Conversion }
  | { readonly ok: false; readonly error: string };

type Raw = Record<string, unknown>;

const OUR_VARS: ReadonlySet<string> = new Set([
  ...BUILTIN_TEMPLATE_VARS,
  ...PROMPT_ONLY_TEMPLATE_VARS,
]);

const MACROS: Readonly<Record<string, string>> = {
  description: "{{char.description}}",
  personality: "{{char.personality}}",
  scenario: "{{char.scenario}}",
  persona: "{{user.description}}",
  mesexamples: "{{char.exampleDialogue}}",
  charprompt: "{{char.systemPrompt}}",
  charjailbreak: "{{char.postHistoryInstructions}}",
  group: "{{chat.participants}}",
  newline: "\n",
  trim: "",
  noop: "",
};

const MARKER_TEXT: Readonly<Record<string, string>> = {
  charDescription: "{{char.description}}",
  charPersonality: "{{char.personality}}",
  scenario: "{{char.scenario}}",
  personaDescription: "{{user.description}}",
  dialogueExamples: "{{char.exampleDialogue}}",
};

const EMPTY_FALLBACK: Readonly<Record<string, string>> = {
  main: "{{char.systemPrompt}}",
  jailbreak: "{{char.postHistoryInstructions}}",
};

const AFTER_HISTORY = new Set(["jailbreak"]);
const SAMPLER_KEYS = ["temperature", "top_p", "top_k", "openai_max_tokens", "frequency_penalty"];
const MAX_LISTED = 5;

const isRecord = (value: unknown): value is Raw =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === "string" ? value : "");

function mapMacro(inner: string): string | null {
  if (OUR_VARS.has(inner)) return `{{${inner}}}`;
  const name = inner.toLowerCase();
  if (name === "char" || name === "user") return `{{${name}}}`;
  return Object.hasOwn(MACROS, name) ? (MACROS[name] ?? null) : null;
}

/** Rewrites SillyTavern macros. Anything it can't carry over is removed and listed in `lost`. */
export function rewriteMacros(input: string, lost: string[]): string {
  const source = input.replace(/<user>/gi, "{{user}}").replace(/<(?:bot|char)>/gi, "{{char}}");
  let out = "";
  let at = 0;
  while (at < source.length) {
    const open = source.indexOf("{{", at);
    if (open === -1) {
      out += source.slice(at);
      break;
    }
    out += source.slice(at, open);
    let depth = 0;
    let close = -1;
    for (let i = open; i < source.length - 1; i++) {
      if (source.startsWith("{{", i)) {
        depth++;
        i++;
      } else if (source.startsWith("}}", i)) {
        depth--;
        i++;
        if (depth === 0) {
          close = i + 1;
          break;
        }
      }
    }
    if (close === -1) {
      lost.push("{{ (never closed)");
      out += "{ {";
      at = open + 2;
      continue;
    }
    const whole = source.slice(open, close);
    const inner = whole.slice(2, -2).trim();
    const mapped = inner.includes("{{") ? null : mapMacro(inner);
    if (mapped === null && !inner.startsWith("//")) lost.push(whole);
    out += mapped ?? "";
    at = close;
  }
  return out;
}

function slug(value: string, fallback: string): string {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+|-+$/g, "")
    .slice(0, 64);
  return cleaned || fallback;
}

function itemId(identifier: string, used: Set<string>): string {
  let base = identifier.replace(/[^a-zA-Z0-9_-]/g, "-");
  if (!/^[a-zA-Z]/.test(base)) base = `p-${base}`;
  base = base.slice(0, 56);
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  used.add(id);
  return id;
}

type OrderItem = readonly [identifier: string, state: "on" | "off"];

function pickOrder(raw: Raw): OrderItem[] | null {
  if (!Array.isArray(raw.prompt_order)) return null;
  const groups = raw.prompt_order.filter(isRecord).filter((g) => Array.isArray(g.order));
  const chosen =
    groups.find((g) => g.character_id === 100001) ??
    [...groups].sort((a, b) => (b.order as unknown[]).length - (a.order as unknown[]).length)[0];
  if (!chosen) return null;
  return (chosen.order as unknown[])
    .filter(isRecord)
    .map((o): OrderItem => [text(o.identifier), o.enabled === false ? "off" : "on"]);
}

function snippet(content: string): string {
  const line = content.replace(/\s+/g, " ").trim();
  return line.length > 100 ? `${line.slice(0, 97)}...` : line;
}

export function convertPreset(raw: unknown, presetName: string): ConvertResult {
  if (!isRecord(raw) || !Array.isArray(raw.prompts)) {
    return {
      ok: false,
      error:
        "This doesn't look like a SillyTavern or NemoEngine preset: it has no list of prompts.",
    };
  }
  const notes: ConversionNote[] = [];
  const prompts = new Map<string, Raw>();
  for (const prompt of raw.prompts.filter(isRecord)) {
    const identifier = text(prompt.identifier);
    if (identifier && !prompts.has(identifier)) prompts.set(identifier, prompt);
  }
  if (prompts.size === 0) return { ok: false, error: "The preset has no prompts in it." };

  let order = pickOrder(raw);
  if (!order) {
    order = [...prompts.keys()].map((identifier): OrderItem => [identifier, "on"]);
    notes.push({
      level: "info",
      text: "The file has no prompt order, so the list order was used and everything was switched on.",
    });
  }

  const used = new Set<string>();
  const blocks: PresetPromptBlock[] = [];
  const controls: PresetControl[] = [];
  const before: string[] = [];
  const after: string[] = [];
  let seenHistory = false;
  let skippedWorldInfo = false;

  for (const [identifier, state] of order) {
    const prompt = prompts.get(identifier);
    if (!prompt || !identifier) {
      notes.push({
        level: "warning",
        text: `The order mentions "${identifier}", which isn't in the file. It was left out.`,
      });
      continue;
    }
    const name = text(prompt.name).trim() || identifier;
    const enabled = state === "on";

    if (identifier === "chatHistory") {
      seenHistory = true;
      if (!enabled)
        notes.push({
          level: "info",
          text: "The chat history was switched off in the file. It is always used here.",
        });
      continue;
    }
    if (identifier === "worldInfoBefore" || identifier === "worldInfoAfter") {
      skippedWorldInfo = true;
      continue;
    }

    const lost: string[] = [];
    const isMarker = prompt.marker === true;
    let body = text(prompt.content);
    if (isMarker || !body.trim()) {
      body = MARKER_TEXT[identifier] ?? "";
      if (!body && isMarker) {
        notes.push({
          level: "warning",
          text: `"${name}" is a special part of SillyTavern that has no match here. It was left out.`,
        });
        continue;
      }
    }
    if (!body.trim()) body = EMPTY_FALLBACK[identifier] ?? "";
    const comments = (body.match(/\{\{\/\//g) ?? []).length;
    const converted = rewriteMacros(body, lost).trim();
    if (comments > 0)
      notes.push({
        level: "info",
        text: `"${name}": ${comments} comment${comments === 1 ? "" : "s"} removed.`,
      });
    if (lost.length > 0) {
      const shown = [...new Set(lost)].slice(0, MAX_LISTED).join("  ");
      const more =
        new Set(lost).size > MAX_LISTED ? ` and ${new Set(lost).size - MAX_LISTED} more` : "";
      notes.push({
        level: "warning",
        text: `"${name}": these don't work here and were removed: ${shown}${more}`,
      });
    }
    if (!converted) {
      notes.push({ level: "info", text: `"${name}" had nothing in it. It was left out.` });
      continue;
    }

    const role: PresetRole = ["system", "user", "assistant"].includes(text(prompt.role))
      ? (text(prompt.role) as PresetRole)
      : "system";
    const depth =
      prompt.injection_position === 1
        ? Math.max(0, Math.floor(Number(prompt.injection_depth ?? 4)) || 0)
        : undefined;
    const id = itemId(identifier, used);
    const optional = identifier !== "main" && (!enabled || prompt.system_prompt !== true);

    if (optional) {
      const toggle: ToggleControl = {
        id,
        type: "toggle",
        label: name,
        description: snippet(converted),
        defaultValue: enabled,
        prompt: converted,
        role,
        ...(depth === undefined ? {} : { depth }),
      };
      controls.push(toggle);
    } else {
      blocks.push({
        id,
        name,
        prompt: converted,
        role,
        ...(depth === undefined ? {} : { depth }),
      });
    }
    if (depth === undefined)
      (seenHistory || AFTER_HISTORY.has(identifier) ? after : before).push(id);
  }

  if (!seenHistory) {
    notes.push({
      level: "info",
      text: "The preset has no chat history spot, so the story is placed after everything else.",
    });
  }
  if (skippedWorldInfo) {
    notes.push({
      level: "info",
      text: "World info isn't part of a preset here. Lorebooks send it by themselves.",
    });
  }
  if (SAMPLER_KEYS.some((key) => key in raw)) {
    notes.push({
      level: "info",
      text: "Settings such as temperature are not part of presets here and were not carried over.",
    });
  }
  const missing = [...prompts.keys()].filter((id) => !order.some(([o]) => o === id));
  if (missing.length > 0) {
    notes.push({
      level: "info",
      text: `${missing.length} prompt${missing.length === 1 ? " was" : "s were"} not in the order and left out.`,
    });
  }

  const preset: PresetV1 = {
    schemaVersion: PRESET_SCHEMA_VERSION,
    id: slug(presetName, "imported-preset"),
    name: presetName.trim() || "Imported preset",
    description: "Converted from a SillyTavern preset.",
    tags: ["converted"],
    sections:
      controls.length > 0
        ? [
            {
              id: "options",
              title: "Options",
              description: "Switch parts of this preset on or off.",
              controls,
            },
          ]
        : [],
    blocks,
    order: [
      ...before,
      "@anchor:staticPrefix",
      "@anchor:beforeHistory",
      "@history",
      "@anchor:postHistory",
      ...after,
    ],
  };
  const rank = { warning: 0, info: 1 };
  notes.sort((a, b) => rank[a.level] - rank[b.level]);
  return { ok: true, conversion: { preset, notes } };
}
