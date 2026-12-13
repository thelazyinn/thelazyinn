import type { JsonObject, Tone, View } from "@thelazyinn/sdk";
import { describeRoll, type Roll } from "./dice.js";
import { type Character, isEmpty, type Meter, type Trackers } from "./tracker.js";

function dieTone(result: Roll): Tone {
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

const MAX_CARD_CHARACTERS = 3;
const MAX_CARD_METERS = 4;

export function cardView(trackers: Trackers): View | null {
  if (isEmpty(trackers)) return null;
  const rows = trackers.characters
    .filter((character) => character.meters.length > 0)
    .slice(0, MAX_CARD_CHARACTERS)
    .map(
      (character): View => ({
        type: "row",
        children: [
          { type: "text", text: character.name, style: "heading" },
          ...character.meters.slice(0, MAX_CARD_METERS).map((meter) => meterView(meter)),
        ],
      }),
    );
  return rows.length > 0 ? { type: "column", children: rows } : null;
}

const button = (label: string, action: string, value: JsonObject, tone?: Tone): View => ({
  type: "button",
  label,
  action,
  value,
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
  return { type: "section", title: character.name, children };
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
    type: "section",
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
