import type { ThemePalette, ThemeV1 } from "@thelazyinn/core";
import { THEME_SCHEMA_VERSION } from "@thelazyinn/core";
import { useState } from "react";
import { ask } from "../../lib/engine";
import { Button, Field, Segments, TextInput } from "../../ui/controls";
import { CancelButton, Sheet, useFeedback } from "../../ui/overlays";
import { toHex } from "./colors";

const ENTRIES: { key: keyof ThemePalette; label: string; swatches: string[] }[] = [
  {
    key: "bg",
    label: "Background",
    swatches: ["#1a1412", "#16151f", "#141915", "#12151c", "#fbf9f6", "#f8f4ec"],
  },
  {
    key: "card",
    label: "Bubbles & cards",
    swatches: ["#251e1a", "#201e2b", "#1c241e", "#1b202b", "#ffffff", "#faf6ee"],
  },
  {
    key: "border",
    label: "Borders",
    swatches: ["#372d27", "#322e42", "#2b382e", "#293242", "#dfd7cd", "#d4d4d8"],
  },
  {
    key: "accent",
    label: "Soft highlights",
    swatches: ["#332924", "#2c283d", "#263329", "#242c3b", "#eee6dc", "#e4e4e7"],
  },
  {
    key: "primary",
    label: "Primary accent",
    swatches: ["#e69d2e", "#b185f2", "#4db87d", "#5b9bf8", "#d94e5a", "#38c4b8"],
  },
  {
    key: "text",
    label: "Body text",
    swatches: ["#ece3d8", "#eceaf5", "#e6efe8", "#e8eef7", "#261d17", "#18181b"],
  },
  {
    key: "dialogue",
    label: "Spoken dialogue",
    swatches: ["#f0c06d", "#c7a3f5", "#7fd4a0", "#7eb5f7", "#9e531f", "#6d3db5"],
  },
  {
    key: "narration",
    label: "Narration & muted",
    swatches: ["#a89685", "#9d95b5", "#8da693", "#8e9eb8", "#756558", "#71717a"],
  },
];

/** Miniature theme preview rendered with realistic prose & dialogue tokens. */
export function ThemePreview({
  palette,
  compact = false,
}: {
  palette: ThemePalette;
  compact?: boolean;
}) {
  return (
    <div
      className="flex flex-col gap-1.5 rounded-part p-2.5 text-xs"
      style={{ background: palette.bg, color: palette.text, border: `1px solid ${palette.border}` }}
    >
      <div
        className="rounded-tail px-2.5 py-2 leading-normal font-reading"
        style={{ background: palette.card, border: `1px solid ${palette.border}` }}
      >
        <span style={{ color: palette.narration }} className="italic">
          She sets down the lantern.{" "}
        </span>
        <span style={{ color: palette.dialogue }}>“Come in out of the rain.”</span>
      </div>
      {!compact && (
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <div className="flex gap-1.5">
            <span
              className="rounded-part px-2 py-0.5 text-tiny font-medium"
              style={{ background: palette.primary, color: palette.bg }}
            >
              Send
            </span>
            <span
              className="rounded-part px-2 py-0.5 text-tiny"
              style={{ background: palette.accent }}
            >
              Menu
            </span>
          </div>
          <span
            className="h-2.5 w-10 rounded-full"
            style={{ background: palette.primary, opacity: 0.3 }}
          />
        </div>
      )}
    </div>
  );
}

export type EditorStart = { id?: string; theme: ThemeV1; isCopy: boolean };

export function ThemeEditor({ start, onClose }: { start: EditorStart; onClose: () => void }) {
  const { attempt } = useFeedback();
  const [name, setName] = useState(start.isCopy ? `${start.theme.name} copy` : start.theme.name);
  const [colors, setColors] = useState({ light: start.theme.light, dark: start.theme.dark });
  const [mode, setMode] = useState<"light" | "dark">("dark");

  const updateColor = (key: keyof ThemePalette, value: string) => {
    setColors((all) => ({ ...all, [mode]: { ...all[mode], [key]: value } }));
  };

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
    if (done) onClose();
  };

  return (
    <Sheet
      isOpen
      onClose={onClose}
      asksFirst
      isChanged={colors.light !== start.theme.light || colors.dark !== start.theme.dark}
      title={start.id ? "Edit theme" : "New theme"}
      footer={
        <>
          <CancelButton size="sm" />
          <Button look="primary" size="sm" disabled={!name.trim()} onClick={() => void save()}>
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
          kind="tabs"
          label="Colours for"
          value={mode}
          onChange={(value) => setMode(value as "light" | "dark")}
          options={[
            { value: "light", label: "Light mode" },
            { value: "dark", label: "Dark mode" },
          ]}
        />
        <ThemePreview palette={colors[mode]} />
        <ul className="flex flex-col divide-y divide-hairline overflow-hidden rounded-control border border-hairline bg-surface/50">
          {ENTRIES.map(({ key, label, swatches }) => {
            const hex = toHex(colors[mode][key]) ?? "#000000";
            return (
              <li key={key} className="flex flex-col gap-2 px-3 py-2.5">
                <div className="flex items-center gap-2.5">
                  <label className="relative size-7 shrink-0 cursor-pointer overflow-hidden rounded-part border border-hairline shadow-xs">
                    <span className="block size-full" style={{ background: hex }} />
                    <input
                      type="color"
                      aria-label={label}
                      value={hex}
                      onChange={(event) => updateColor(key, event.target.value)}
                      className="absolute inset-0 cursor-pointer opacity-0"
                    />
                  </label>
                  <span className="min-w-0 flex-1 text-label font-medium text-text">{label}</span>
                  <input
                    type="text"
                    aria-label={`${label} hex value`}
                    value={hex}
                    onChange={(event) => {
                      const next = event.target.value.trim();
                      if (/^#[0-9a-f]{6}$/i.test(next)) updateColor(key, next);
                    }}
                    className="w-20 rounded-part border border-hairline bg-bg px-2 py-1 font-mono text-xs text-muted uppercase outline-none focus:border-primary"
                  />
                </div>
                <div className="flex items-center gap-1.5 pl-9.5">
                  {swatches.map((swatch) => (
                    <button
                      key={swatch}
                      type="button"
                      aria-label={`Set ${label} to ${swatch}`}
                      onClick={() => updateColor(key, swatch)}
                      className="size-4.5 rounded-full border border-hairline transition-transform hover:scale-115"
                      style={{ background: swatch }}
                    />
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </Sheet>
  );
}
