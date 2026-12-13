import type { ThemePalette, ThemeV1 } from "@thelazyinn/core";
import { THEME_SCHEMA_VERSION } from "@thelazyinn/core";
import { useState } from "react";
import { ask } from "../../lib/engine";
import { Button, Field, Segments, TextInput } from "../../ui/controls";
import { Sheet, useFeedback } from "../../ui/overlays";
import { toHex } from "./colors";

const ENTRIES: { key: keyof ThemePalette; label: string }[] = [
  { key: "bg", label: "Background" },
  { key: "card", label: "Panels and messages" },
  { key: "border", label: "Lines" },
  { key: "accent", label: "Soft highlights" },
  { key: "primary", label: "Main colour, for buttons" },
  { key: "text", label: "Text" },
  { key: "dialogue", label: "Spoken words" },
  { key: "narration", label: "Narration and quiet text" },
];

/** A small made-up scene in a theme's colours. */
export function ThemePreview({
  palette,
  compact = false,
}: {
  palette: ThemePalette;
  compact?: boolean;
}) {
  return (
    <div
      className="flex flex-col gap-1.5 rounded-xl p-3 text-xs"
      style={{ background: palette.bg, color: palette.text, border: `1px solid ${palette.border}` }}
    >
      <div
        className="rounded-lg p-2 leading-snug"
        style={{ background: palette.card, border: `1px solid ${palette.border}` }}
      >
        <span style={{ color: palette.narration }}>She sets down the lantern. </span>
        <span style={{ color: palette.dialogue }}>"Come in out of the rain."</span>
      </div>
      {!compact && (
        <div className="flex gap-2">
          <span
            className="rounded-md px-2 py-1 font-medium"
            style={{ background: palette.primary, color: palette.bg }}
          >
            Send
          </span>
          <span className="rounded-md px-2 py-1" style={{ background: palette.accent }}>
            Menu
          </span>
        </div>
      )}
    </div>
  );
}

export type EditorStart = { id?: string; theme: ThemeV1; isCopy: boolean };

export function ThemeEditor({ start, onClose }: { start: EditorStart; onClose: () => void }) {
  const { attempt, toast } = useFeedback();
  const [name, setName] = useState(start.isCopy ? `${start.theme.name} copy` : start.theme.name);
  const [colors, setColors] = useState({ light: start.theme.light, dark: start.theme.dark });
  const [mode, setMode] = useState<"light" | "dark">("dark");

  const save = async () => {
    const done = await attempt(async () => {
      const theme: ThemeV1 = {
        ...start.theme,
        schemaVersion: THEME_SCHEMA_VERSION,
        id: start.id ? start.theme.id : `custom-${Date.now().toString(36)}`,
        name,
        author: start.isCopy ? "" : start.theme.author,
        light: colors.light,
        dark: colors.dark,
      };
      await ask("themes.save", { id: start.id, theme });
    });
    if (done) {
      toast("Theme saved");
      onClose();
    }
  };

  return (
    <Sheet
      isOpen
      onClose={onClose}
      title={start.id ? "Edit theme" : "New theme"}
      footer={
        <>
          <Button look="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button look="primary" disabled={!name.trim()} onClick={() => void save()}>
            Save theme
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Name">
          {(id) => (
            <TextInput id={id} value={name} onChange={(event) => setName(event.target.value)} />
          )}
        </Field>
        <Segments
          label="Colours for"
          value={mode}
          onChange={(value) => setMode(value as "light" | "dark")}
          options={[
            { value: "light", label: "Light mode" },
            { value: "dark", label: "Dark mode" },
          ]}
        />
        <ThemePreview palette={colors[mode]} />
        <ul className="flex flex-col gap-1">
          {ENTRIES.map(({ key, label }) => (
            <li key={key} className="flex min-h-11 items-center gap-3">
              <input
                type="color"
                aria-label={label}
                value={toHex(colors[mode][key]) ?? "#000000"}
                onChange={(event) =>
                  setColors((all) => ({
                    ...all,
                    [mode]: { ...all[mode], [key]: event.target.value },
                  }))
                }
                className="size-9 shrink-0 cursor-pointer rounded-lg border border-line bg-transparent p-0.5"
              />
              <span className="flex-1 text-sm">{label}</span>
            </li>
          ))}
        </ul>
      </div>
    </Sheet>
  );
}
