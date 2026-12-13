import type { ChatStyle, ReadingFont, UiScale } from "@thelazyinn/core";
import { READING_FONTS } from "@thelazyinn/core";
import { Check, Copy, Download, MoreHorizontal, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { useState } from "react";
import { ask, platform, useQuery } from "../../lib/engine";
import { saveSettings, useSettings } from "../../lib/settings";
import { FONTS } from "../../lib/theme";
import { Button, Choice, cx, IconButton, Range, Segments } from "../../ui/controls";
import { ErrorState, Loading, Section } from "../../ui/layout";
import { Menu, useFeedback } from "../../ui/overlays";
import { type EditorStart, ThemeEditor, ThemePreview } from "./ThemeEditor";

const useDarkNow = (mode: "system" | "light" | "dark") =>
  mode === "dark" ||
  (mode === "system" && !window.matchMedia("(prefers-color-scheme: light)").matches);

const CHAT_STYLE_CARDS: { id: ChatStyle; name: string; hint: string }[] = [
  {
    id: "bubbles",
    name: "Bubbles",
    hint: "Cozy left & right message bubbles",
  },
  {
    id: "novel",
    name: "Novel",
    hint: "Seamless book-like prose flow",
  },
  {
    id: "script",
    name: "Tavern Script",
    hint: "Compact rows for group scenes",
  },
];

const UI_FONT_OPTIONS = READING_FONTS.map((key) => ({
  value: key,
  label: FONTS[key].name,
  hint: FONTS[key].kind,
}));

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
      <Section
        title="Chat layout"
        help="Pick how conversations look on screen. Works with every color theme."
      >
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          {CHAT_STYLE_CARDS.map((option) => {
            const isChosen = settings.chatStyle === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={isChosen}
                onClick={() => set({ chatStyle: option.id })}
                className={cx(
                  "flex flex-col rounded-xl border p-2.5 text-left transition-[border-color,background-color] duration-150",
                  isChosen
                    ? "border-primary bg-primary/8"
                    : "border-hairline bg-surface/60 hover:border-line hover:bg-accent/40",
                )}
              >
                <ChatStyleSketch style={option.id} />
                <div className="mt-2.5 flex items-center gap-1.5">
                  {isChosen && <Check className="size-3.5 shrink-0 text-primary" aria-hidden />}
                  <span className="text-[13.5px] font-semibold text-text">{option.name}</span>
                </div>
                <span className="mt-0.5 text-xs leading-snug text-muted">{option.hint}</span>
              </button>
            );
          })}
        </div>
      </Section>

      <Section title="Color theme">
        {error ? (
          <ErrorState error={error} onRetry={() => void reload()} />
        ) : !themes ? (
          <Loading />
        ) : (
          <ul className="grid grid-cols-2 gap-2.5">
            {themes.map((row, index) => {
              const isChosen =
                settings.themeId === row.id || (settings.themeId === null && index === 0);
              const palette = isDark ? row.theme.dark : row.theme.light;
              return (
                <li
                  key={row.id}
                  className={cx(
                    "flex flex-col rounded-xl border p-2 transition-[border-color,background-color] duration-150",
                    isChosen
                      ? "border-primary bg-primary/8"
                      : "border-hairline bg-surface/40 hover:border-line",
                  )}
                >
                  <button
                    type="button"
                    aria-pressed={isChosen}
                    onClick={() => set({ themeId: row.id })}
                    className="block w-full text-left"
                  >
                    <ThemePreview palette={palette} compact />
                  </button>
                  <div className="mt-2 flex items-center justify-between gap-1 pl-0.5">
                    <button
                      type="button"
                      onClick={() => set({ themeId: row.id })}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                    >
                      {isChosen && <Check className="size-3.5 shrink-0 text-primary" aria-hidden />}
                      <span className="truncate text-[13px] font-medium text-text">
                        {row.theme.name}
                      </span>
                    </button>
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
                      <IconButton label={`More for ${row.theme.name}`} size="xs">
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
            size="sm"
            onClick={() => {
              const first = themes?.[0]?.theme;
              if (first) setEditor({ theme: first, isCopy: true });
            }}
            disabled={!themes?.length}
          >
            <Plus aria-hidden />
            New theme
          </Button>
          <Button size="sm" look="quiet" onClick={() => void importTheme()}>
            <Upload aria-hidden />
            Import file
          </Button>
        </div>
      </Section>

      <Section title="Light or dark" variant="plain">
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

      <Section
        title="Interface typography"
        help="Controls menus, sidebars, and buttons independently from your story prose."
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium text-text">Interface font</span>
            <Choice
              label="Interface font"
              value={settings.uiFont}
              onChange={(value) => set({ uiFont: value as ReadingFont })}
              options={UI_FONT_OPTIONS}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium text-text">Interface density</span>
            <Segments
              label="Interface density"
              value={settings.uiScale}
              onChange={(value) => set({ uiScale: value as UiScale })}
              options={[
                { value: "compact", label: "Compact" },
                { value: "default", label: "Default" },
                { value: "relaxed", label: "Relaxed" },
              ]}
            />
          </div>
        </div>
      </Section>

      <Section title="Story prose" help="The typeface and reading size inside your stories.">
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {READING_FONTS.map((key: ReadingFont) => {
            const isSelected = settings.readingFont === key;
            return (
              <li key={key}>
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => set({ readingFont: key })}
                  className={cx(
                    "flex min-h-12 w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-colors",
                    isSelected
                      ? "border-primary bg-primary/8"
                      : "border-hairline bg-surface/40 hover:bg-accent/50",
                  )}
                >
                  <span className="min-w-0">
                    <span
                      style={{ fontFamily: FONTS[key].css }}
                      className="block truncate text-[16px] text-text"
                    >
                      {FONTS[key].name}
                    </span>
                    <span className="block text-[11px] text-muted">{FONTS[key].kind}</span>
                  </span>
                  {isSelected && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="pt-1">
          <div className="mb-1 flex items-center justify-between">
            <span className="text-[13px] font-medium text-text">Story text size</span>
            <span className="text-xs font-medium text-muted tabular-nums">{shownSize}px</span>
          </div>
          <Range
            label="Story text size"
            min={13}
            max={24}
            value={shownSize}
            onChange={setSize}
            onDone={(value) => {
              set({ textSize: value });
              setSize(undefined);
            }}
          />
        </div>
        <div
          className="rounded-xl border border-hairline bg-bg p-4"
          style={{
            fontFamily: FONTS[settings.readingFont].css,
            fontSize: `${shownSize}px`,
            lineHeight: "var(--inn-line-height)",
          }}
        >
          <p className="text-narration italic">
            The rain had settled into a steady rhythm on the roof.
          </p>
          <p className="mt-1.5">
            <q className="text-dialogue before:content-none after:content-none">
              “You look like you could use something warm,”
            </q>{" "}
            <span>said Maren, already reaching for a cup.</span>
          </p>
        </div>
      </Section>

      {editor && <ThemeEditor start={editor} onClose={() => setEditor(undefined)} />}
    </>
  );
}

/** Miniature architectural sketch illustrating each chat layout style. */
function ChatStyleSketch({ style }: { style: ChatStyle }) {
  if (style === "bubbles") {
    return (
      <div className="flex h-16 flex-col justify-center gap-1.5 rounded-lg border border-hairline bg-bg p-2">
        <div className="flex items-start gap-1.5">
          <span className="mt-0.5 h-4 w-3 shrink-0 rounded-[3px] bg-accent" />
          <div className="w-3/4 rounded-lg rounded-tl-xs border border-hairline bg-card px-2 py-1.5">
            <span className="block h-1.5 w-5/6 rounded-full bg-dialogue/70" />
            <span className="mt-1 block h-1.5 w-3/5 rounded-full bg-muted/45" />
          </div>
        </div>
        <div className="ml-auto w-3/5 rounded-lg rounded-br-xs border border-bubble-user-line bg-bubble-user px-2 py-1.5">
          <span className="block h-1.5 w-4/5 rounded-full bg-text/65" />
        </div>
      </div>
    );
  }
  if (style === "novel") {
    return (
      <div className="flex h-16 flex-col justify-center gap-2 rounded-lg border border-hairline bg-bg px-2.5 py-2">
        <div>
          <span className="block h-1.5 w-full rounded-full bg-dialogue/70" />
          <span className="mt-1 block h-1.5 w-4/5 rounded-full bg-muted/45" />
        </div>
        <div className="border-l-2 border-primary/65 pl-2">
          <span className="block h-1.5 w-3/4 rounded-full bg-text/65" />
        </div>
      </div>
    );
  }
  return (
    <div className="flex h-16 flex-col justify-center gap-1.5 rounded-lg border border-hairline bg-bg p-2">
      <div className="flex items-center gap-1.5">
        <span className="h-3.5 w-2.5 shrink-0 rounded-[2px] bg-accent" />
        <span className="h-1.5 w-8 rounded-full bg-primary/70" />
        <span className="h-1.5 flex-1 rounded-full bg-dialogue/65" />
      </div>
      <div className="flex items-center gap-1.5 rounded bg-surface px-1 py-1">
        <span className="size-3 shrink-0 rounded-full bg-primary/35" />
        <span className="h-1.5 w-6 rounded-full bg-text/60" />
        <span className="h-1.5 flex-1 rounded-full bg-muted/50" />
      </div>
      <div className="flex items-center gap-1.5">
        <span className="h-3.5 w-2.5 shrink-0 rounded-[2px] bg-accent" />
        <span className="h-1.5 w-9 rounded-full bg-muted/60" />
        <span className="h-1.5 flex-1 rounded-full bg-dialogue/55" />
      </div>
    </div>
  );
}
