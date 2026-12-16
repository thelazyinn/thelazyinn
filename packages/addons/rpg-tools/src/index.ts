import {
  type Action,
  defineAddon,
  type Inn,
  type JsonObject,
  type JsonValue,
  type Story,
  type Tool,
  type ToolResult,
  type View,
} from "@thelazyinn/sdk";
import { parseTrack } from "./command.js";
import { describeRoll, parseDice, type RollMode, roll } from "./dice.js";
import {
  addToMeter,
  applySharedHpChange,
  type Change,
  changeItem,
  cleanText,
  isEmpty,
  parseTrackers,
  removeCharacter,
  setFact,
  setMeter,
  sharedHp,
  summarize,
  type Trackers,
  upgradeTrackers,
} from "./tracker.js";
import {
  changedView,
  diceView,
  dieTone,
  glanceView,
  panelView,
  rolledView,
  rollView,
} from "./views.js";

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

const readTrackers = (story: Story): Trackers => parseTrackers(story.state.get());

function persistTrackers(inn: Inn, story: Story, trackers: Trackers): void {
  if (trackers.characters.length === 0) story.state.clear();
  else story.state.set(trackers);
  inn.shared.set("hp", sharedHp(trackers), story);
}

function save(inn: Inn, story: Story, change: Change): ToolResult {
  if (!change.ok) return { text: change.error, isError: true };
  persistTrackers(inn, story, change.trackers);
  return { text: change.text };
}

function describeChange(
  inn: Inn,
  story: Story,
  change: Change,
  changed: { meter: string; before: Trackers } | { note: string; text: string },
): ToolResult {
  const result = save(inn, story, change);
  if (!change.ok) return result;
  const { name } = change.character;
  if ("note" in changed) {
    return {
      ...result,
      data: {
        character: name,
        note: { label: cleanText(changed.note, 40), text: cleanText(changed.text, 200) },
      },
    };
  }
  const wanted = cleanText(changed.meter, 40).toLowerCase();
  const isThis = (m: { name: string }) => m.name.toLowerCase() === wanted;
  const meter = change.character.meters.find(isThis);
  const before = changed.before.characters.find((c) => c.name === name)?.meters.find(isThis);
  return {
    ...result,
    data: {
      character: name,
      ...(meter && {
        meter: {
          name: meter.name,
          value: meter.value,
          max: meter.max,
          ...(before && before.value !== meter.value && { before: before.value }),
        },
      }),
    },
  };
}

function runRoll(notation: string, mode: RollMode, reason: string): ToolResult & { view?: View } {
  const parsed = parseDice(notation, mode);
  if (!parsed.ok) return { text: parsed.error, isError: true };
  const result = roll(parsed.spec);
  const line = describeRoll(result);
  return {
    text: reason ? `${reason}: ${line}` : line,
    data: { total: result.total, line, tone: dieTone(result), ...(reason && { reason }) },
    view: rollView(result, reason),
  };
}

function updateTracker(inn: Inn, args: JsonObject, story: Story): ToolResult {
  const who = text(args.character);
  const note = text(args.note);
  const trackers = readTrackers(story);
  if (note) {
    const said = text(args.text);
    return describeChange(inn, story, setFact(trackers, who, note, said), { note, text: said });
  }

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
    ? describeChange(inn, story, change, { meter, before: trackers })
    : { text: "Nothing to change.", isError: true };
}

function modifyInventory(inn: Inn, args: JsonObject, story: Story): ToolResult {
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
  const result = save(inn, story, change);
  if (!change.ok) return result;
  return {
    ...result,
    data: {
      text: change.text,
      character: change.character.name,
      item: cleanText(args.item, 40),
      delta: action === "add" ? count : -count,
    },
  };
}

const tools = (inn: Inn, enabled: Tool["isEnabled"]): Tool[] => [
  {
    name: "roll_dice",
    isEnabled: enabled,
    display: { render: (call) => rolledView(call.result?.data) },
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
    execute: async (args) => {
      const notation = text(args.notation);
      const mode = text(args.mode) || "normal";
      if (!MODES.includes(mode))
        return { text: "Use normal, advantage or disadvantage.", isError: true };
      const parsed = parseDice(notation, mode as RollMode);
      if (!parsed.ok) return { text: parsed.error, isError: true };
      const reason = text(args.reason).slice(0, 80);
      const picked = await inn.ui.open("dice", { notation, mode, reason }, { as: "floating" });
      if (picked && typeof picked === "object" && !Array.isArray(picked)) {
        const pickedText = (picked as JsonObject).text;
        const pickedData = (picked as JsonObject).data;
        if (typeof pickedText === "string" && pickedText) {
          return { text: pickedText, ...(pickedData !== undefined && { data: pickedData }) };
        }
      }
      const { view: _view, ...res } = runRoll(notation, mode as RollMode, reason);
      return res;
    },
  },
  {
    name: "update_tracker",
    isEnabled: enabled,
    display: { render: (call) => changedView(call.result?.data, call.result?.text) },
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
    execute: (args, story) => updateTracker(inn, args, story),
  },
  {
    name: "modify_inventory",
    isEnabled: enabled,
    display: { render: (call) => changedView(call.result?.data, call.result?.text) },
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
    execute: (args, story) => modifyInventory(inn, args, story),
  },
];

export default defineAddon({
  register(inn: Inn) {
    const aiToolsOn = async () => (await inn.settings.get()).aiTools !== false;

    inn.state.onUpgrade((value, oldVersion) => upgradeTrackers(value, oldVersion));

    inn.settings.define([
      {
        kind: "toggle",
        name: "aiTools",
        label: "Let the AI roll dice and update trackers",
        help: "Turn this off to keep dice and trackers in your hands only.",
        value: true,
      },
    ]);

    inn.shared.allowChanges("hp", (wanted, _from, story) => {
      if (!story) return undefined;
      const change = applySharedHpChange(
        readTrackers(story),
        wanted,
        story.participants.map((p) => p.name),
      );
      if (!change?.ok) return undefined;
      persistTrackers(inn, story, change.trackers);
      inn.draw.refresh();
      return sharedHp(change.trackers);
    });

    for (const tool of tools(inn, aiToolsOn)) inn.tools.add(tool);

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
        return { text: save(inn, story, change).text };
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

    inn.ui.glance({
      id: "trackers",
      title: "Trackers",
      icon: "lucide:heart-pulse",
      render: (story) => glanceView(readTrackers(story)),
      onAction: () => void inn.ui.open("trackers", null, { as: "side", remember: true }),
    });

    inn.ui.button({
      id: "trackers",
      place: "tray",
      label: "Trackers",
      icon: "lucide:heart-pulse",
      onPress: () => void inn.ui.open("trackers", null, { as: "side", remember: true }),
    });

    const applyByHand = (story: Story, action: Action): Change => {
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
        if (action.action === "reset") {
          story.state.clear();
          inn.shared.set("hp", {}, story);
        } else if (action.action === "forget") {
          const next = removeCharacter(readTrackers(story), text(record(action.value).who));
          persistTrackers(inn, story, next);
        } else {
          const change = applyByHand(story, action);
          if (!change.ok) inn.ui.toast(change.error);
          else save(inn, story, change);
        }
        inn.draw.refresh();
      },
    });

    inn.ui.panel({
      id: "dice",
      title: "Roll dice",
      icon: "lucide:dices",
      render: (_story, data) => {
        const input = record(data);
        return diceView({
          notation: text(input.notation) || "d20",
          mode: text(input.mode) || "normal",
          reason: text(input.reason),
        });
      },
      onAction: (action) => {
        const target = record(action.value);
        const notation = text(target.notation) || "d20";
        const mode = MODES.includes(text(target.mode)) ? (text(target.mode) as RollMode) : "normal";
        const reason = text(target.reason);
        if (action.action === "roll") {
          const { view: _view, ...res } = runRoll(notation, mode, reason);
          inn.ui.close("dice", {
            text: res.text,
            ...(res.data !== undefined && { data: res.data }),
          });
          return;
        }
        if (action.action === "manual") {
          const rolled = amount(action.inputs.manual);
          if (rolled === undefined || !Number.isInteger(rolled)) {
            inn.ui.toast("Type a whole number rolled on your dice.");
            return;
          }
          const line = `${notation} = ${rolled}`;
          inn.ui.close("dice", {
            text: reason ? `${reason}: ${line}` : line,
            data: { total: rolled, line, manual: true, ...(reason && { reason }) },
          });
          return;
        }
        inn.ui.close("dice");
      },
    });
  },
});
