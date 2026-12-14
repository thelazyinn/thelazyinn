import {
  defineAddon,
  type Inn,
  type JsonObject,
  type JsonValue,
  type PresetV1,
  type PresetValidationIssue,
  type View,
} from "@thelazyinn/sdk";
import { convertPreset, type Note } from "./convert.js";
import { tidyPreset } from "./tidy.js";

type Draft = {
  readonly preset: PresetV1;
  readonly notes: readonly Note[];
  readonly issues: readonly PresetValidationIssue[];
  readonly savedId: string | null;
};

const MAX_LISTED_ISSUES = 8;

const isAppError = (error: unknown): error is Error & { code: string } =>
  error instanceof Error && typeof (error as { code?: unknown }).code === "string";

function decodeFile(value: JsonValue | undefined): { name: string; text: string } | string {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return "Pick a preset file first.";
  }
  const file = value as JsonObject;
  if (typeof file.data !== "string" || typeof file.name !== "string")
    return "Pick a preset file first.";
  try {
    const bytes = Uint8Array.from(atob(file.data), (char) => char.charCodeAt(0));
    return { name: file.name, text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    return "That file couldn't be read as text.";
  }
}

function presetName(typed: JsonValue | undefined, fileName: string): string {
  if (typeof typed === "string" && typed.trim()) return typed.trim();
  return (
    fileName
      .replace(/\.json$/i, "")
      .replace(/[-_]+/g, " ")
      .trim() || "Imported preset"
  );
}

const button = (label: string, action: string, tone?: "good" | "danger"): View => ({
  type: "button",
  label,
  onPress: { action },
  ...(tone ? { tone } : {}),
});

function startView(message: string): View {
  const children: View[] = [
    {
      type: "text",
      text: "Bring in a preset made for SillyTavern or NemoEngine. Pick its .json file and press Convert. Nothing is saved until you say so.",
    },
    { type: "input", name: "file", label: "Preset file", kind: "file" },
    { type: "input", name: "name", label: "Name for the new preset (optional)", kind: "text" },
    button("Convert", "convert"),
  ];
  if (message) children.unshift({ type: "badge", text: message, tone: "warning" });
  return { type: "column", children };
}

function draftView(draft: Draft, message: string, busy: boolean): View {
  const { preset } = draft;
  const switches = preset.sections.reduce((sum, section) => sum + section.controls.length, 0);
  const valid = draft.issues.length === 0;
  const children: View[] = [
    {
      type: "facts",
      items: [
        { label: "Name", value: preset.name },
        { label: "Always on", value: `${preset.blocks.length} prompts` },
        { label: "Switches", value: String(switches) },
      ],
    },
    valid
      ? { type: "badge", text: draft.savedId ? "Saved" : "Ready to save", tone: "good" }
      : { type: "badge", text: "This can't be saved yet", tone: "danger" },
  ];
  if (!valid) {
    children.push({
      type: "column",
      children: draft.issues.slice(0, MAX_LISTED_ISSUES).map(
        (issue): View => ({
          type: "text",
          text: `${issue.path.join(" > ") || "Preset"}: ${issue.message}`,
        }),
      ),
    });
  }
  if (message) children.push({ type: "text", text: message });
  if (draft.notes.length > 0) {
    children.push({
      type: "card",
      title: "Things to know",
      children: draft.notes.map(
        (note): View => ({
          type: "text",
          text: note.level === "warning" ? `Heads up: ${note.text}` : note.text,
          style: note.level === "warning" ? "normal" : "muted",
        }),
      ),
    });
  }
  if (busy) {
    children.push({
      type: "text",
      text: "Asking your AI. This can take a minute.",
      style: "muted",
    });
    return { type: "column", children };
  }
  if (draft.savedId) {
    children.push({ type: "text", text: "Saved. You can pick it from your presets." });
  } else {
    const actions: View[] = [];
    if (valid) actions.push(button("Save to my presets", "save", "good"));
    actions.push(button("Tidy up with AI", "tidy"));
    children.push(
      {
        type: "text",
        text: "Tidy up with AI sends the whole preset to your main AI and asks it to group the switches better. This can cost money. If it doesn't work out, you keep the plain conversion.",
        style: "muted",
      },
      { type: "row", children: actions },
    );
  }
  children.push(button("Start over", "reset"));
  return { type: "column", children };
}

export default defineAddon({
  register(inn: Inn) {
    let draft: Draft | null = null;
    let message = "";
    let busy = false;

    async function check(preset: PresetV1, notes: readonly Note[]): Promise<Draft> {
      const result = await inn.library.presets.validate(preset);
      return result.ok
        ? { preset: result.preset, notes, issues: [], savedId: null }
        : { preset, notes, issues: result.issues, savedId: null };
    }

    async function convert(inputs: JsonObject) {
      const file = decodeFile(inputs.file);
      if (typeof file === "string") {
        message = file;
        return;
      }
      let raw: unknown;
      try {
        raw = JSON.parse(file.text);
      } catch {
        message = "That file isn't valid JSON, so it can't be a preset.";
        return;
      }
      const result = convertPreset(raw, presetName(inputs.name, file.name));
      if (!result.ok) {
        message = result.error;
        return;
      }
      draft = await check(result.conversion.preset, result.conversion.notes);
      message = "";
    }

    async function tidy(current: Draft) {
      busy = true;
      inn.draw.refresh();
      let result: Awaited<ReturnType<typeof tidyPreset>>;
      try {
        result = await tidyPreset(inn, current.preset);
      } finally {
        busy = false;
      }
      if (!result.ok) {
        message = `${result.error} Your plain conversion is unchanged.`;
        return;
      }
      draft = {
        ...current,
        preset: result.preset,
        issues: [],
        notes: [
          ...current.notes,
          {
            level: "info",
            text: "The AI regrouped the switches. Look it over before you rely on it.",
          },
        ],
      };
      message = "";
    }

    inn.pages.add({
      id: "convert",
      title: "Preset Smith",
      icon: "lucide:hammer",
      render: () => (draft ? draftView(draft, message, busy) : startView(message)),
      async onAction(action) {
        if (busy) return;
        message = "";
        try {
          if (action.action === "convert") await convert(action.inputs);
          else if (action.action === "reset") draft = null;
          else if (draft && action.action === "tidy") await tidy(draft);
          else if (draft && action.action === "save" && draft.issues.length === 0) {
            const saved = await inn.library.presets.save(draft.preset);
            draft = { ...draft, savedId: saved.id };
            inn.ui.toast("Preset saved.");
          }
        } catch (error) {
          if (!isAppError(error)) throw error;
          message = error.message;
        }
        inn.draw.refresh();
      },
    });
  },
});
