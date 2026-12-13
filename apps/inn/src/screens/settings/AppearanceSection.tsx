import type { ReadingFont } from "@thelazyinn/core";
import { READING_FONTS } from "@thelazyinn/core";
import { Check, Copy, Download, MoreHorizontal, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { useState } from "react";
import { ask, platform, useQuery } from "../../lib/engine";
import { saveSettings, useSettings } from "../../lib/settings";
import { FONTS } from "../../lib/theme";
import { Button, cx, IconButton, Range, Segments } from "../../ui/controls";
import { ErrorState, Loading, Section } from "../../ui/layout";
import { Menu, useFeedback } from "../../ui/overlays";
import { type EditorStart, ThemeEditor, ThemePreview } from "./ThemeEditor";

const useDarkNow = (mode: "system" | "light" | "dark") =>
  mode === "dark" ||
  (mode === "system" && !window.matchMedia("(prefers-color-scheme: light)").matches);

export function AppearanceSection() {
  const settings = useSettings();
  const { attempt, confirm, toast } = useFeedback();
  const { data: themes, error, reload } = useQuery("themes.list", undefined, ["themes"]);
  const [editor, setEditor] = useState<EditorStart>();
  const [size, setSize] = useState<number>();
  const isDark = useDarkNow(settings?.mode ?? "system");
  if (!settings) return <Loading />;
  const shownSize = size ?? settings.textSize;
  const set = (changes: Parameters<typeof saveSettings>[0]) =>
    void attempt(() => saveSettings(changes));

  const importTheme = () =>
    attempt(async () => {
      const [file] = await platform.pickFiles({ accept: [".json"] });
      if (!file) return;
      const made = await ask("library.import", { file });
      toast(`Added ${made.name}`);
    });

  const exportTheme = (id: string) =>
    attempt(async () => {
      const file = await ask("library.export", { kind: "themes", id });
      if ((await platform.saveFile(file)) === "saved") toast("Theme saved as a file");
    });

  const remove = async (id: string, name: string) => {
    const yes = await confirm({
      title: `Delete ${name}?`,
      text: "If you are using it, the inn goes back to its first theme.",
      yes: "Delete theme",
      isDanger: true,
    });
    if (!yes) return;
    await attempt(async () => {
      if (settings.themeId === id) await saveSettings({ themeId: null });
      await ask("themes.delete", { id });
    });
  };

  return (
    <>
      <Section title="Theme">
        {error ? (
          <ErrorState error={error} onRetry={() => void reload()} />
        ) : !themes ? (
          <Loading />
        ) : (
          <ul className="grid grid-cols-2 gap-2 sm:gap-3">
            {themes.map((row, index) => {
              const isChosen =
                settings.themeId === row.id || (settings.themeId === null && index === 0);
              const palette = isDark ? row.theme.dark : row.theme.light;
              return (
                <li key={row.id} className="relative">
                  <button
                    type="button"
                    aria-pressed={isChosen}
                    onClick={() => set({ themeId: row.id })}
                    className={cx(
                      "block w-full rounded-2xl border-2 p-2 text-left",
                      isChosen ? "border-primary" : "border-transparent hover:border-line",
                    )}
                  >
                    <ThemePreview palette={palette} compact />
                    <span className="mt-2 flex items-center gap-1 px-1 text-sm font-medium">
                      {isChosen && <Check className="size-4 text-primary" aria-hidden />}
                      {row.theme.name}
                    </span>
                  </button>
                  <div className="absolute right-3 bottom-3">
                    <Menu
                      items={[
                        {
                          label: "Make a copy to edit",
                          icon: <Copy />,
                          onSelect: () => setEditor({ theme: row.theme, isCopy: true }),
                        },
                        !row.isBuiltIn && {
                          label: "Edit",
                          icon: <Pencil />,
                          onSelect: () =>
                            setEditor({ id: row.id, theme: row.theme, isCopy: false }),
                        },
                        {
                          label: "Save as a file",
                          icon: <Download />,
                          onSelect: () => void exportTheme(row.id),
                        },
                        !row.isBuiltIn && "line",
                        !row.isBuiltIn && {
                          label: "Delete",
                          icon: <Trash2 />,
                          isDanger: true,
                          onSelect: () => void remove(row.id, row.theme.name),
                        },
                      ]}
                    >
                      <IconButton label={`More for ${row.theme.name}`}>
                        <MoreHorizontal />
                      </IconButton>
                    </Menu>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            onClick={() => {
              const first = themes?.[0]?.theme;
              if (first) setEditor({ theme: first, isCopy: true });
            }}
            disabled={!themes?.length}
          >
            <Plus className="size-4" aria-hidden />
            New theme
          </Button>
          <Button onClick={() => void importTheme()}>
            <Upload className="size-4" aria-hidden />
            Add from a file
          </Button>
        </div>
      </Section>
      <Section title="Light or dark">
        <Segments
          label="Light or dark"
          value={settings.mode}
          onChange={(value) => set({ mode: value as "light" | "dark" | "system" })}
          options={[
            { value: "light", label: "Light" },
            { value: "dark", label: "Dark" },
            { value: "system", label: "Device" },
          ]}
        />
      </Section>
      <Section title="Reading font" help="The font of your stories.">
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {READING_FONTS.map((key: ReadingFont) => (
            <li key={key}>
              <button
                type="button"
                aria-pressed={settings.readingFont === key}
                onClick={() => set({ readingFont: key })}
                className={cx(
                  "flex min-h-14 w-full items-center justify-between gap-2 rounded-xl border-2 px-3 py-2 text-left",
                  settings.readingFont === key ? "border-primary" : "border-line hover:bg-accent",
                )}
              >
                <span style={{ fontFamily: FONTS[key].css }} className="text-lg">
                  {FONTS[key].name}
                </span>
                {settings.readingFont === key && (
                  <Check className="size-4 shrink-0 text-primary" aria-hidden />
                )}
              </button>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Text size">
        <Range
          label="Text size"
          min={14}
          max={26}
          value={shownSize}
          onChange={setSize}
          onDone={(value) => {
            set({ textSize: value });
            setSize(undefined);
          }}
        />
        <div
          className="rounded-xl bg-bg p-4 leading-relaxed"
          style={{ fontFamily: FONTS[settings.readingFont].css, fontSize: `${shownSize}px` }}
        >
          <p className="text-narration italic">
            The rain had settled into a steady rhythm on the roof.
          </p>
          <p className="mt-2">
            <q className="text-dialogue">You look like you could use something warm,</q>{" "}
            <span>said Maren, already reaching for a cup.</span>
          </p>
        </div>
      </Section>
      {editor && <ThemeEditor start={editor} onClose={() => setEditor(undefined)} />}
    </>
  );
}
