import type { JsonObject, JsonValue, Tone, View } from "@thelazyinn/sdk";
import { describeRoll, type Roll } from "./dice.js";
import { type Character, isEmpty, type Meter, type Trackers } from "./tracker.js";

export function dieTone(result: Roll): Tone {
  const d20 = result.terms.find((term) => term.label.endsWith("d20") && term.kept.length === 1);
  if (d20?.kept[0] === 20) return "good";
  if (d20?.kept[0] === 1) return "danger";
  return "accent";
}

export function rollView(result: Roll, reason: string): View {
  const children: View[] = [
    { type: "badge", text: String(result.total), tone: dieTone(result) },
    { type: "text", text: describeRoll(result), style: "muted" },
  ];
  if (reason) children.unshift({ type: "text", text: reason, style: "heading" });
  return { type: "column", children };
}

/** How a finished roll looks in the chat, from what was saved with the call. */
export function rolledView(data: JsonValue | undefined): View | null {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
  const { total, line, reason, tone } = data as JsonObject;
  if (typeof total !== "number") return null;
  const children: View[] = [
    {
      type: "badge",
      text: String(total),
      tone: tone === "good" || tone === "danger" ? tone : "accent",
    },
  ];
  if (typeof line === "string" && line) children.push({ type: "text", text: line, style: "muted" });
  if (typeof reason === "string" && reason) {
    children.unshift({ type: "text", text: reason, style: "heading" });
  }
  return { type: "column", children };
}

/** What a tracker or inventory call changed, from what was saved with the call. */
export function changedView(data: JsonValue | undefined, saved?: string): View | null {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
  const { character, meter, note, item, delta, text } = data as JsonObject;
  const say = (line: string): View => ({ type: "text", text: line });
  if (typeof character !== "string") return typeof text === "string" ? say(`🎒 ${text}`) : null;
  if (typeof meter === "object" && meter !== null && !Array.isArray(meter)) {
    const { name, value, max, before } = meter as JsonObject;
    if (typeof name !== "string" || typeof value !== "number") return null;
    const icon = /^(hp|health)$/i.test(name) ? "❤️" : "📊";
    const from = typeof before === "number" ? `${before} → ` : "";
    const of = typeof max === "number" ? `/${max}` : "";
    return say(`${icon} ${character} ${name} ${from}${value}${of}`);
  }
  if (typeof note === "object" && note !== null && !Array.isArray(note)) {
    const { label, text: fact } = note as JsonObject;
    if (typeof label !== "string" || typeof fact !== "string") return null;
    return say(fact ? `📝 ${character} · ${label}: ${fact}` : `📝 ${character} · ${label} removed`);
  }
  if (typeof item === "string" && typeof delta === "number") {
    const count = Math.abs(delta) > 1 ? `${Math.abs(delta)} × ` : "";
    return say(`🎒 ${character} · ${delta > 0 ? "Added" : "Removed"}: ${count}${item}`);
  }
  // Note calls saved by older versions kept only the character.
  return saved ? say(`📝 ${saved}`) : null;
}

export function glanceView(trackers: Trackers): View | null {
  if (isEmpty(trackers)) return null;
  const children: View[] = [];
  for (const character of trackers.characters) {
    // A view may have 500 parts at most. The panel behind Edit has the rest.
    if (children.length > 300) {
      children.push({ type: "text", text: "More in Edit", style: "muted" });
      break;
    }
    children.push({ type: "text", text: character.name, style: "heading" });
    children.push(...character.meters.map((meter) => meterView(meter)));
    for (const fact of character.facts) {
      children.push({ type: "text", text: `📝 ${fact.label}: ${fact.text}`, style: "small" });
    }
    const count = character.items.length;
    if (count > 0) {
      children.push({
        type: "text",
        text: `🎒 ${count} ${count === 1 ? "item" : "items"}`,
        style: "muted",
      });
    }
    for (const item of character.items) {
      children.push({
        type: "text",
        text: item.count === 1 ? item.name : `${item.name} × ${item.count}`,
        style: "small",
      });
    }
  }
  children.push({
    type: "button",
    label: "Edit",
    icon: "lucide:pencil",
    look: "quiet",
    onPress: { action: "openTrackers" },
  });
  return { type: "column", gap: "small", children };
}

function meterTone(meter: Meter): Tone | undefined {
  if (meter.max === null || meter.max === 0) return undefined;
  const share = meter.value / meter.max;
  if (share <= 0.25) return "danger";
  return share <= 0.5 ? "warning" : "good";
}

export function meterView(meter: Meter, label = meter.name): View {
  if (meter.max === null) {
    return { type: "facts", items: [{ label, value: String(meter.value) }] };
  }
  const tone = meterTone(meter);
  return {
    type: "meter",
    label,
    value: meter.value,
    max: meter.max,
    ...(tone ? { tone } : {}),
  };
}

export function changeView(character: Character, text: string, meter?: Meter): View {
  return meter ? meterView(meter, `${character.name} ${meter.name}`) : { type: "text", text };
}

export function diceView(input: { notation: string; mode: string; reason: string }): View {
  const modeLabel = input.mode && input.mode !== "normal" ? ` (${input.mode})` : "";
  const value = { notation: input.notation, mode: input.mode, reason: input.reason };
  const children: View[] = [];
  if (input.reason) children.push({ type: "text", text: input.reason, style: "heading" });
  children.push(
    { type: "badge", text: `${input.notation}${modeLabel}`, tone: "accent" },
    {
      type: "row",
      children: [button("Roll dice", "roll", value, "good"), button("Auto-roll", "auto", value)],
    },
    {
      type: "card",
      title: "Or enter your own table roll",
      children: [
        { type: "input", name: "manual", label: "Total rolled", kind: "number" },
        button("Use this number", "manual", value),
      ],
    },
  );
  return { type: "column", children };
}

const button = (label: string, action: string, value: JsonObject, tone?: Tone): View => ({
  type: "button",
  label,
  onPress: { action, value },
  ...(tone ? { tone } : {}),
});

function characterSection(character: Character): View {
  const children: View[] = [];
  for (const meter of character.meters) {
    const target = { who: character.name, name: meter.name };
    children.push({
      type: "row",
      children: [
        meterView(meter),
        button("-", "meter", { ...target, delta: -1 }),
        button("+", "meter", { ...target, delta: 1 }),
      ],
    });
  }
  if (character.facts.length > 0) {
    children.push({
      type: "facts",
      items: character.facts.map((fact) => ({ label: fact.label, value: fact.text })),
    });
  }
  for (const item of character.items) {
    const target = { who: character.name, name: item.name };
    children.push({
      type: "row",
      children: [
        { type: "text", text: `${item.name} x${item.count}` },
        button("-", "item", { ...target, delta: -1 }),
        button("+", "item", { ...target, delta: 1 }),
      ],
    });
  }
  children.push(
    button(`Stop tracking ${character.name}`, "forget", { who: character.name }, "danger"),
  );
  return { type: "card", title: character.name, children };
}

export function panelView(trackers: Trackers, names: readonly string[]): View {
  const children: View[] = [];
  if (isEmpty(trackers)) {
    children.push({
      type: "text",
      text: "Nothing is being tracked yet. The AI can start tracking things as the story goes, or you can add them below.",
      style: "muted",
    });
  }
  children.push(...trackers.characters.map(characterSection));
  children.push({
    type: "card",
    title: "Change by hand",
    children: [
      { type: "input", name: "who", label: "Character", kind: "text", value: names[0] ?? "" },
      { type: "input", name: "name", label: "Meter, note or item name", kind: "text" },
      { type: "input", name: "amount", label: "Amount", kind: "number" },
      { type: "input", name: "max", label: "Highest it can go (meters, optional)", kind: "number" },
      { type: "input", name: "text", label: "Note text", kind: "text" },
      {
        type: "row",
        children: [
          button("Set meter", "setMeter", {}),
          button("Add to meter", "addMeter", {}),
          button("Save note", "setNote", {}),
          button("Add item", "addItem", {}),
          button("Remove item", "removeItem", {}),
        ],
      },
    ],
  });
  if (!isEmpty(trackers)) children.push(button("Reset everything", "reset", {}, "danger"));
  return { type: "column", children };
}
