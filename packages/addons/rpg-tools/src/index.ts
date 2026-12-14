import {
  type AddonAction,
  type AddonTool,
  defineAddon,
  type Inn,
  type JsonObject,
  type JsonValue,
  type StoryContext,
  type ToolResult,
  type View,
} from "@thelazyinn/sdk";
import { parseTrack } from "./command.js";
import { describeRoll, parseDice, type RollMode, roll } from "./dice.js";
import {
  addToMeter,
  type Change,
  changeItem,
  isEmpty,
  parseTrackers,
  removeCharacter,
  setFact,
  setMeter,
  summarize,
  type Trackers,
} from "./tracker.js";
import { cardView, changeView, panelView, rollView } from "./views.js";

const MODES: readonly string[] = ["normal", "advantage", "disadvantage"];

const text = (value: JsonValue | undefined): string => (typeof value === "string" ? value : "");
function amount(value: JsonValue | undefined): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return undefined;
}
function record(value: JsonValue | undefined): JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return value as JsonObject;
}

const readTrackers = (story: StoryContext): Trackers => parseTrackers(story.state.get());

function save(story: StoryContext, change: Change): ToolResult {
  if (!change.ok) return { text: change.error, isError: true };
  if (change.trackers.characters.length === 0) story.state.clear();
  else story.state.set(change.trackers);
  return { text: change.text };
}

function describeChange(story: StoryContext, change: Change, meterName?: string): ToolResult {
  const result = save(story, change);
  if (!change.ok) return result;
  const meter = change.character.meters.find(
    (m) => m.name.toLowerCase() === meterName?.toLowerCase(),
  );
  return { ...result, view: changeView(change.character, change.text, meter) };
}

function runRoll(notation: string, mode: RollMode, reason: string): ToolResult {
  const parsed = parseDice(notation, mode);
  if (!parsed.ok) return { text: parsed.error, isError: true };
  const result = roll(parsed.spec);
  const line = describeRoll(result);
  return { text: reason ? `${reason}: ${line}` : line, view: rollView(result, reason) };
}

function updateTracker(args: JsonObject, story: StoryContext): ToolResult {
  const who = text(args.character);
  const note = text(args.note);
  const trackers = readTrackers(story);
  if (note) return describeChange(story, setFact(trackers, who, note, text(args.text)));

  const meter = text(args.meter);
  const value = amount(args.set);
  const max = amount(args.max);
  const delta = amount(args.add);
  if (!meter || (value === undefined && max === undefined && delta === undefined)) {
    return { text: "Give a meter with set, add or max, or a note with text.", isError: true };
  }
  let change: Change | null = null;
  if (value !== undefined || max !== undefined) {
    change = setMeter(trackers, who, meter, {
      ...(value === undefined ? {} : { value }),
      ...(max === undefined ? {} : { max }),
    });
  }
  if (delta !== undefined && (change === null || change.ok)) {
    change = addToMeter(change?.ok ? change.trackers : trackers, who, meter, delta);
  }
  return change
    ? describeChange(story, change, meter)
    : { text: "Nothing to change.", isError: true };
}

function modifyInventory(args: JsonObject, story: StoryContext): ToolResult {
  const action = text(args.action);
  if (action !== "add" && action !== "remove") {
    return { text: 'Use action "add" or "remove".', isError: true };
  }
  const count = args.count === undefined ? 1 : amount(args.count);
  if (count === undefined || !Number.isInteger(count) || count < 1) {
    return { text: "The count must be a whole number, 1 or more.", isError: true };
  }
  const change = changeItem(
    readTrackers(story),
    text(args.character),
    text(args.item),
    action === "add" ? count : -count,
  );
  const result = save(story, change);
  if (!change.ok) return result;
  return { ...result, view: { type: "badge", text: change.text, tone: "accent" } };
}

const tools = (enabled: AddonTool["isEnabled"]): AddonTool[] => [
  {
    name: "roll_dice",
    isEnabled: enabled,
    parameters: {
      type: "object",
      properties: {
        notation: {
          type: "string",
          description: "Dice such as 2d6+3, 4d6kh3 (keep highest 3), d20, or d% for percentile.",
        },
        mode: { type: "string", enum: ["normal", "advantage", "disadvantage"] },
        reason: {
          type: "string",
          description: "What the roll is for, such as a Perception check.",
        },
      },
      required: ["notation"],
    },
    execute: (args) => {
      const mode = text(args.mode) || "normal";
      if (!MODES.includes(mode))
        return { text: "Use normal, advantage or disadvantage.", isError: true };
      return runRoll(text(args.notation), mode as RollMode, text(args.reason).slice(0, 80));
    },
  },
  {
    name: "update_tracker",
    isEnabled: enabled,
    parameters: {
      type: "object",
      properties: {
        character: { type: "string", description: "Who this is about." },
        meter: { type: "string", description: "A number to track, such as HP or Gold." },
        set: { type: "number", description: "The new value of the meter." },
        add: { type: "number", description: "Add this to the meter. Negative takes away." },
        max: { type: "number", description: "The highest the meter can go." },
        note: {
          type: "string",
          description: "A short fact to keep, such as Mood. Leave text empty to remove it.",
        },
        text: { type: "string", description: "What the note says." },
      },
      required: ["character"],
    },
    execute: updateTracker,
  },
  {
    name: "modify_inventory",
    isEnabled: enabled,
    parameters: {
      type: "object",
      properties: {
        character: { type: "string", description: "Who gains or loses the item." },
        item: { type: "string" },
        action: { type: "string", enum: ["add", "remove"] },
        count: { type: "integer", description: "How many. Defaults to 1." },
      },
      required: ["character", "item", "action"],
    },
    execute: modifyInventory,
  },
];

export default defineAddon({
  register(inn: Inn) {
    const aiToolsOn = async () => (await inn.settings.get()).aiTools !== false;

    inn.ui.settings({
      fields: [
        {
          kind: "toggle",
          name: "aiTools",
          label: "Let the AI roll dice and update trackers",
          help: "Turn this off to keep dice and trackers in your hands only.",
          value: true,
        },
      ],
    });

    for (const tool of tools(aiToolsOn)) inn.tools.add(tool);

    inn.commands.add({
      name: "roll",
      description: "Roll dice",
      usage: "/roll 2d6+3",
      execute: (args) => {
        const result = runRoll(args, "normal", "");
        return { text: result.text, ...(result.view ? { view: result.view } : {}) };
      },
    });

    inn.commands.add({
      name: "track",
      description: "Change a meter, note or item",
      usage: "/track Mira HP -3",
      execute: (args, story) => {
        const trackers = readTrackers(story);
        const names = story.participants.map((p) => p.name);
        const command = parseTrack(args, names);
        let change: Change;
        switch (command.kind) {
          case "show":
            return {
              text: isEmpty(trackers) ? "Nothing is being tracked yet." : summarize(trackers),
            };
          case "error":
            return { text: command.error };
          case "set":
            change = setMeter(trackers, command.who, command.meter, {
              value: command.value,
              ...(command.max === undefined ? {} : { max: command.max }),
            });
            break;
          case "add":
            change = addToMeter(trackers, command.who, command.meter, command.delta);
            break;
          case "note":
            change = setFact(trackers, command.who, command.label, command.text);
            break;
          case "item":
            change = changeItem(trackers, command.who, command.item, command.delta);
            break;
        }
        return { text: save(story, change).text };
      },
    });

    inn.prompt.inject(async (story) => {
      const trackers = readTrackers(story);
      if (isEmpty(trackers)) return [];
      const hint = (await aiToolsOn())
        ? "\nWhen these change, use update_tracker or modify_inventory."
        : "";
      return [
        {
          id: "trackers",
          anchor: { zone: "postHistory" },
          role: "system",
          content: `Kept track of in this story:\n${summarize(trackers)}${hint}`,
          priority: 0,
          maxTokens: 400,
        },
      ];
    });

    inn.ui.card({
      id: "trackers",
      place: "composer.above",
      render: (story) => cardView(readTrackers(story)),
    });

    const applyByHand = (story: StoryContext, action: AddonAction): Change => {
      const trackers = readTrackers(story);
      const target = record(action.value);
      const who = text(target.who) || text(action.inputs.who);
      const name = text(target.name) || text(action.inputs.name);
      const typed = amount(action.inputs.amount);
      switch (action.action) {
        case "meter":
          return addToMeter(trackers, who, name, amount(target.delta) ?? 0);
        case "item":
          return changeItem(trackers, who, name, amount(target.delta) ?? 0);
        case "setMeter": {
          const max = amount(action.inputs.max);
          return setMeter(trackers, who, name, {
            ...(typed === undefined ? {} : { value: typed }),
            ...(max === undefined ? {} : { max }),
          });
        }
        case "addMeter":
          return typed === undefined
            ? { ok: false, error: "Type an amount first." }
            : addToMeter(trackers, who, name, typed);
        case "setNote":
          return setFact(trackers, who, name, text(action.inputs.text));
        case "addItem":
          return changeItem(trackers, who, name, typed ?? 1);
        case "removeItem":
          return changeItem(trackers, who, name, -(typed ?? 1));
        default:
          return { ok: false, error: "That button isn't available any more." };
      }
    };

    inn.ui.panel({
      id: "trackers",
      title: "Trackers",
      icon: "lucide:heart-pulse",
      render: (story): View =>
        story
          ? panelView(
              readTrackers(story),
              story.participants.map((p) => p.name),
            )
          : { type: "text", text: "Open a story to see its trackers.", style: "muted" },
      onAction: (action, story) => {
        if (!story) return;
        if (action.action === "reset") story.state.clear();
        else if (action.action === "forget") {
          const next = removeCharacter(readTrackers(story), text(record(action.value).who));
          if (isEmpty(next)) story.state.clear();
          else story.state.set(next);
        } else {
          const change = applyByHand(story, action);
          if (!change.ok) inn.ui.toast(change.error);
          else save(story, change);
        }
        inn.ui.refresh();
      },
    });
  },
});
