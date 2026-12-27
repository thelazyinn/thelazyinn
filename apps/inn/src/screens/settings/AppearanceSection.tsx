import type {
  ChatStyle,
  ConversationWidth,
  ReadingFont,
  RevealLook,
  Settings,
  StreamReveal,
  UiScale,
  WaveLook,
} from "@thelazyinn/core";
import { READING_FONTS, STORY_TYPOGRAPHY_BOUNDS } from "@thelazyinn/core";
import {
  Check,
  Copy,
  Download,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
} from "lucide-react";
import { type CSSProperties, useEffect, useState } from "react";
import { ask, platform, useQuery } from "../../lib/engine";
import { saveSettings, useSettings } from "../../lib/settings";
import { STORY_USUAL, screenKind, storyType } from "../../lib/sizes";
import { FONTS, useDeviceIsLight } from "../../lib/theme";
import { Button, Choice, cx, Field, IconButton, Range, Segments } from "../../ui/controls";
import { ErrorState, Loading, Section } from "../../ui/layout";
import { Menu, useFeedback } from "../../ui/overlays";
import { RichMarkdown } from "../../ui/RichMarkdown";
import { canVibrate } from "../story/haptics";
import { Prose } from "../story/Prose";
import { useReducedMotion } from "../story/streamReveal";
import { pretendVoice, VoiceGlow, VoiceWave } from "../voice/VoiceWave";
import { PageTabs } from "./PageTabs";
import { type EditorStart, ThemeEditor, ThemePreview } from "./ThemeEditor";

const WAVES: { id: WaveLook; name: string; hint: string }[] = [
  { id: "ribbons", name: "Ribbons", hint: "Soft bands that fold over each other" },
  { id: "glow", name: "Glow", hint: "Light that rises from the bottom edge" },
  { id: "silk", name: "Silk", hint: "Sheets that slide over each other" },
  { id: "prism", name: "Prism", hint: "Colors that turn bright where they cross" },
];

const CHAT_STYLE_CARDS: { id: ChatStyle; name: string; hint: string }[] = [
  {
    id: "bubbles",
    name: "Bubbles",
    hint: "Cozy left & right message bubbles",
  },
  {
    id: "novel",
    name: "Novel",
    hint: "A page of a book, with nothing else on it",
  },
  {
    id: "script",
    name: "Tavern Script",
    hint: "A play, with names beside the lines",
  },
];

const UI_FONT_OPTIONS = READING_FONTS.map((key) => ({
  value: key,
  label: FONTS[key].name,
  hint: FONTS[key].kind,
}));

const STORY_SAMPLE =
  "*The rain had settled into a steady rhythm on the roof.*\n\n“You look like you could use something warm,” said Maren, already reaching for a cup.";

const REVEAL_HINTS: Record<StreamReveal, string> = {
  instant: "Shows the text the moment the AI sends it.",
  smooth: "Brings words in one after another at a steady pace.",
  paragraph: "Waits until a paragraph is complete, then brings it in.",
};

const REVEAL_CARDS: { id: RevealLook; name: string; hint: string }[] = [
  { id: "focus", name: "Focus", hint: "Goes from blurred to sharp" },
  { id: "rise", name: "Rise", hint: "Drifts up into place" },
  { id: "ink", name: "Ink", hint: "Appears as if a pen writes it" },
  { id: "ember", name: "Ember", hint: "Arrives glowing, then cools" },
];

const REVEAL_CHUNKS = [
  "*The rain ",
  "had settled into ",
  "a steady rhythm ",
  "on the roof.*\n\n",
  "“You look like ",
  "you could use ",
  "something warm,” ",
  "said Maren, ",
  "already reaching ",
  "for a cup.",
] as const;

const PARTS = [
  { value: "theme", label: "Theme" },
  { value: "chat", label: "Chat" },
  { value: "voice", label: canVibrate() ? "Voice & touch" : "Voice" },
] as const;

export function AppearanceSection({ part }: { part: string | undefined }) {
  return (
    <PageTabs section="appearance" label="Appearance" parts={PARTS} part={part}>
      {(shown) => <AppearancePart part={shown} />}
    </PageTabs>
  );
}

function AppearancePart({ part }: { part: (typeof PARTS)[number]["value"] }) {
  const settings = useSettings();
  const { attempt, confirm, toast } = useFeedback();
  const { data: themes, error, reload } = useQuery("themes.list", undefined, ["themes"]);
  const [editor, setEditor] = useState<EditorStart>();
  const [draft, setDraft] = useState<{
    textSize?: number;
    lineHeight?: number;
    paragraphGap?: number;
  }>({});
  const deviceIsLight = useDeviceIsLight();
  const isDark =
    settings?.mode === "dark" || ((settings?.mode ?? "system") === "system" && !deviceIsLight);
  useEffect(() => {
    if (!settings) return;
    setDraft((prev) => {
      let changed = false;
      const next = { ...prev };
      if (next.textSize !== undefined && next.textSize === settings.textSize) {
        delete next.textSize;
        changed = true;
      }
      if (next.lineHeight !== undefined && next.lineHeight === settings.lineHeight) {
        delete next.lineHeight;
        changed = true;
      }
      if (next.paragraphGap !== undefined && next.paragraphGap === settings.paragraphGap) {
        delete next.paragraphGap;
        changed = true;
      }
      return changed ? next : prev;
    });
  }, [settings]);
  if (!settings) return <Loading />;
  const chosenWave = WAVES.find(({ id }) => id === settings.waveLook)?.id ?? "ribbons";
  const kind = screenKind();
  const usual = STORY_USUAL[kind];
  const {
    textSize: shownSize,
    lineHeight: shownLineHeight,
    paragraphGap: shownParagraphGap,
  } = { ...storyType(settings, kind), ...draft };
  const activeFont = FONTS[settings.readingFont] ?? FONTS.lora;
  const set = (changes: Parameters<typeof saveSettings>[0]) => attempt(() => saveSettings(changes));
  const commitTypography = (key: "textSize" | "lineHeight" | "paragraphGap", value: number) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    void set({ [key]: value }).then((ok) => {
      if (!ok) {
        setDraft((prev) => {
          if (prev[key] !== value) return prev;
          const { [key]: _reverted, ...rest } = prev;
          return rest;
        });
      }
    });
  };

  const backToUsual = (key: "textSize" | "lineHeight" | "paragraphGap") => {
    setDraft(({ [key]: _dropped, ...rest }) => rest);
    void set({ [key]: null });
  };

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
      isShared: true,
      isDanger: true,
    });
    if (!yes) return;
    await attempt(async () => {
      if (settings.themeId === id) await saveSettings({ themeId: null });
      await ask("themes.delete", { id });
    });
  };

  if (part === "chat")
    return (
      <>
        <Section
          title="Chat layout"
          variant="plain"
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
                    "flex flex-col rounded-card border p-2 text-left transition-[border-color,background-color] duration-150 touch:p-3 touch:pb-4",
                    isChosen
                      ? "border-primary bg-primary/8 ring-1 ring-primary"
                      : "border-hairline bg-surface/60 hover:border-line hover:bg-accent/40",
                  )}
                >
                  <ChatStyleSketch style={option.id} />
                  <div className="mt-2.5 flex items-center gap-1.5 touch:px-1.5">
                    {isChosen && <Check className="size-3.5 shrink-0 text-primary" aria-hidden />}
                    <span className="text-sm font-semibold text-text">{option.name}</span>
                  </div>
                  <span className="mt-0.5 text-xs leading-snug text-muted touch:px-1.5">
                    {option.hint}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="hidden flex-col gap-1.5 border-t border-hairline pt-4 md:flex">
            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
              <span className="text-label font-medium text-text">Conversation width</span>
              <span className="text-xs text-muted">How wide the reading column stretches</span>
            </div>
            <Segments
              label="Conversation width"
              value={settings.conversationWidth}
              onChange={(value) => void set({ conversationWidth: value as ConversationWidth })}
              options={[
                { value: "narrow", label: "Narrow" },
                { value: "default", label: "Default" },
                { value: "wide", label: "Wide" },
              ]}
            />
          </div>
        </Section>
        <Section
          title="Text generation"
          variant="plain"
          help="Choose how new AI replies appear on screen while streaming."
        >
          <div className="flex flex-col gap-2">
            <Segments
              label="Text generation"
              value={settings.streamReveal}
              onChange={(value) => void set({ streamReveal: value as StreamReveal })}
              options={[
                { value: "instant", label: "Instant" },
                { value: "smooth", label: "By word" },
                { value: "paragraph", label: "By paragraph" },
              ]}
            />
            <p className="text-xs text-muted">{REVEAL_HINTS[settings.streamReveal]}</p>
          </div>
          {settings.streamReveal !== "instant" && (
            <div className="grid grid-cols-2 gap-2.5">
              {REVEAL_CARDS.map((option) => (
                <LookCard
                  key={option.id}
                  name={option.name}
                  hint={option.hint}
                  isChosen={settings.revealLook === option.id}
                  onChoose={() => void set({ revealLook: option.id })}
                />
              ))}
            </div>
          )}
          <StreamRevealPreview
            mode={settings.streamReveal}
            look={settings.revealLook}
            chatStyle={settings.chatStyle}
          />
        </Section>
        <Section
          title="Story typography"
          variant="plain"
          help="Customize the typeface, size, line spacing, and paragraph gap inside your stories."
        >
          <div>
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs text-muted">
              <span className="font-medium">Preview</span>
              <span className="tabular-nums">
                {activeFont.name} · {shownSize}px · {shownLineHeight.toFixed(2)}× ·{" "}
                {shownParagraphGap.toFixed(2)}em
              </span>
            </div>
            <div
              className={cx(
                settings.chatStyle === "bubbles" &&
                  "rounded-card rounded-tl-tail bg-card px-4 py-3",
                settings.chatStyle === "novel" && "inn-novel py-0.5",
                settings.chatStyle === "script" && "py-0.5",
              )}
              style={
                {
                  "--inn-reading": activeFont.css,
                  "--inn-text-size": `${shownSize}px`,
                  "--inn-line-height": String(shownLineHeight),
                  "--inn-paragraph-gap": `${shownParagraphGap}em`,
                } as CSSProperties
              }
            >
              <RichMarkdown text={STORY_SAMPLE} mode="prose" />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-label font-medium text-text">Story typeface</span>
            <Choice
              label="Story typeface"
              value={settings.readingFont}
              onChange={(value) => void set({ readingFont: value as ReadingFont })}
              options={READING_FONTS.map((key) => ({
                value: key,
                label: FONTS[key].name,
                hint: FONTS[key].kind,
              }))}
            />
          </div>

          <div className="flex flex-col gap-4 border-t border-hairline pt-4">
            <TypographySlider
              label="Story text size"
              valueText={`${shownSize}px`}
              value={shownSize}
              min={STORY_TYPOGRAPHY_BOUNDS.textSize.min}
              max={STORY_TYPOGRAPHY_BOUNDS.textSize.max}
              step={STORY_TYPOGRAPHY_BOUNDS.textSize.step}
              isDefault={shownSize === usual.textSize}
              onChange={(value) => setDraft((prev) => ({ ...prev, textSize: value }))}
              onDone={(value) => commitTypography("textSize", value)}
              onReset={() => backToUsual("textSize")}
            />
            <TypographySlider
              label="Line spacing"
              help="Vertical breathing room between lines of prose."
              valueText={`${shownLineHeight.toFixed(2)}×`}
              value={shownLineHeight}
              min={STORY_TYPOGRAPHY_BOUNDS.lineHeight.min}
              max={STORY_TYPOGRAPHY_BOUNDS.lineHeight.max}
              step={STORY_TYPOGRAPHY_BOUNDS.lineHeight.step}
              isDefault={Math.abs(shownLineHeight - usual.lineHeight) < 0.001}
              onChange={(value) => setDraft((prev) => ({ ...prev, lineHeight: value }))}
              onDone={(value) => commitTypography("lineHeight", value)}
              onReset={() => backToUsual("lineHeight")}
            />
            <TypographySlider
              label="Paragraph spacing"
              help="Gap between paragraphs inside each message."
              valueText={`${shownParagraphGap.toFixed(2)}em`}
              value={shownParagraphGap}
              min={STORY_TYPOGRAPHY_BOUNDS.paragraphGap.min}
              max={STORY_TYPOGRAPHY_BOUNDS.paragraphGap.max}
              step={STORY_TYPOGRAPHY_BOUNDS.paragraphGap.step}
              isDefault={Math.abs(shownParagraphGap - usual.paragraphGap) < 0.001}
              onChange={(value) => setDraft((prev) => ({ ...prev, paragraphGap: value }))}
              onDone={(value) => commitTypography("paragraphGap", value)}
              onReset={() => backToUsual("paragraphGap")}
            />
          </div>
        </Section>
      </>
    );
  if (part === "voice")
    return (
      <>
        {" "}
        <Section
          title="Voice waves"
          variant="plain"
          help="What moves while the app reads to you or writes down what you say."
        >
          <div className="grid grid-cols-2 gap-2.5">
            {WAVES.map((option) => (
              <LookCard
                key={option.id}
                name={option.name}
                hint={option.hint}
                isChosen={chosenWave === option.id}
                onChoose={() => void set({ waveLook: option.id })}
              >
                {option.id === "glow" ? (
                  <span className="relative isolate block h-10 w-full rounded-part border border-hairline bg-card">
                    <VoiceGlow look="glow" mode="live" read={pretendVoice} />
                  </span>
                ) : (
                  <VoiceWave
                    look={option.id}
                    mode="live"
                    read={pretendVoice}
                    className="h-10 w-full"
                  />
                )}
              </LookCard>
            ))}
          </div>
          <Field
            label="Controls while it reads"
            help={
              settings.readingControls === "message"
                ? "Along the bottom of the message. Small ones float above the text box when you scroll away."
                : "Always in one place, floating above the text box."
            }
          >
            {() => (
              <Segments
                label="Controls while it reads"
                value={settings.readingControls}
                onChange={(place) => void set({ readingControls: place as "message" | "box" })}
                options={[
                  { value: "message", label: "In the message" },
                  { value: "box", label: "Above the text box" },
                ]}
              />
            )}
          </Field>
        </Section>
        {canVibrate() && (
          <Section title="Vibration" variant="plain">
            <div className="flex flex-col gap-2">
              <Segments
                label="Vibration"
                value={settings.vibration}
                onChange={(value) => void set({ vibration: value as Settings["vibration"] })}
                options={[
                  { value: "off", label: "Off" },
                  { value: "subtle", label: "Subtle" },
                  { value: "organic", label: "Organic" },
                ]}
              />
              <p className="text-xs text-muted">{VIBRATION_HINTS[settings.vibration]}</p>
            </div>
          </Section>
        )}
      </>
    );
  return (
    <>
      {" "}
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
      <Section title="Color theme" variant="plain">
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
                    "flex flex-col rounded-card border p-2 transition-[border-color,background-color] duration-150 touch:p-3",
                    isChosen
                      ? "border-primary bg-primary/8 ring-1 ring-primary"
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
                  <div className="mt-2 flex items-center justify-between gap-1 pl-0.5 touch:pl-1.5">
                    <button
                      type="button"
                      onClick={() => set({ themeId: row.id })}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                    >
                      {isChosen && <Check className="size-3.5 shrink-0 text-primary" aria-hidden />}
                      <span className="truncate text-label font-medium text-text">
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
      <Section
        title="Interface typography"
        variant="plain"
        help="Controls menus, sidebars, and buttons independently from your story prose."
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <span className="text-label font-medium text-text">Interface font</span>
            <Choice
              label="Interface font"
              value={settings.uiFont}
              onChange={(value) => set({ uiFont: value as ReadingFont })}
              options={UI_FONT_OPTIONS}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-label font-medium text-text">Interface density</span>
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
      {editor && <ThemeEditor start={editor} onClose={() => setEditor(undefined)} />}
    </>
  );
}

const VIBRATION_HINTS: Record<Settings["vibration"], string> = {
  off: "Your phone stays still.",
  subtle: "A tick when a reply starts and a tap when it's done.",
  organic: "Light taps that follow the words as they're written.",
};

function LookCard({
  name,
  hint,
  isChosen,
  onChoose,
  children,
}: {
  name: string;
  hint: string;
  isChosen: boolean;
  onChoose: () => void;
  children?: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={isChosen}
      onClick={onChoose}
      className={cx(
        "flex min-w-0 flex-col rounded-card border p-2.5 text-left transition-[border-color,background-color] duration-150",
        children === undefined ? "touch:px-4.5 touch:py-4" : "touch:p-3.5 touch:pb-4",
        isChosen
          ? "border-primary bg-primary/8 ring-1 ring-primary"
          : "border-hairline bg-surface/60 hover:border-line hover:bg-accent/40",
      )}
    >
      {children}
      <span
        className={cx("flex items-center gap-1.5", children !== undefined && "mt-1.5 touch:px-1.5")}
      >
        {isChosen && <Check className="size-3.5 shrink-0 text-primary" aria-hidden />}
        <span className="text-sm font-semibold text-text">{name}</span>
      </span>
      <span
        className={cx(
          "mt-0.5 text-xs leading-snug text-muted",
          children !== undefined && "touch:px-1.5",
        )}
      >
        {hint}
      </span>
    </button>
  );
}

function StreamRevealPreview({
  mode,
  look,
  chatStyle,
}: {
  mode: StreamReveal;
  look: RevealLook;
  chatStyle: ChatStyle;
}) {
  const reducedMotion = useReducedMotion();
  const [run, setRun] = useState(0);
  const [state, setState] = useState<{ text: string; isStreaming: boolean }>({
    text: STORY_SAMPLE,
    isStreaming: false,
  });
  const shown = `${mode} ${look}`;
  const [previous, setPrevious] = useState(shown);
  if (shown !== previous) {
    setPrevious(shown);
    setRun((count) => count + 1);
  }

  useEffect(() => {
    if (run === 0) return;
    let index = 0;
    let built = "";
    setState({ text: "", isStreaming: true });
    const timers: ReturnType<typeof setTimeout>[] = [];
    const pushNext = () => {
      if (index < REVEAL_CHUNKS.length) {
        built += REVEAL_CHUNKS[index];
        index += 1;
        setState({ text: built, isStreaming: true });
        timers.push(setTimeout(pushNext, 180));
      } else {
        setState({ text: built, isStreaming: false });
      }
    };
    timers.push(setTimeout(pushNext, 60));
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [run]);

  return (
    <div>
      <div className="mb-2.5 flex items-center justify-between gap-2 text-xs text-muted">
        <span className="font-medium">Preview</span>
        <Button look="quiet" size="xs" onClick={() => setRun((count) => count + 1)}>
          <RotateCcw aria-hidden />
          Replay
        </Button>
      </div>
      <div
        className={cx(
          "min-h-24",
          chatStyle === "bubbles" && "rounded-card rounded-tl-tail bg-card px-4 py-3",
          chatStyle === "novel" && "inn-novel py-0.5",
          chatStyle === "script" && "py-0.5",
        )}
      >
        <Prose
          key={`${mode}-${run}`}
          text={state.text}
          isStreaming={state.isStreaming}
          revealMode={mode}
        />
      </div>
      {reducedMotion && mode !== "instant" && (
        <p className="mt-2.5 text-xs text-muted">
          Reduced motion is enabled on your device, so replies appear instantly.
        </p>
      )}
    </div>
  );
}

function TypographySlider({
  label,
  help,
  valueText,
  value,
  min,
  max,
  step,
  isDefault,
  onChange,
  onDone,
  onReset,
}: {
  label: string;
  help?: string;
  valueText: string;
  value: number;
  min: number;
  max: number;
  step: number;
  isDefault: boolean;
  onChange: (value: number) => void;
  onDone: (value: number) => void;
  onReset: () => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <span className="text-label font-medium text-text">{label}</span>
          {help && <p className="text-xs text-muted">{help}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="text-xs font-medium text-muted tabular-nums">{valueText}</span>
          {isDefault ? (
            <span className="rounded-part border border-hairline bg-surface px-2 py-0.5 text-tiny font-medium text-muted">
              Default
            </span>
          ) : (
            <Button look="quiet" size="xs" onClick={onReset} title={`Reset ${label} to default`}>
              <RotateCcw aria-hidden />
              Reset
            </Button>
          )}
        </div>
      </div>
      <Range
        label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={onChange}
        onDone={onDone}
      />
    </div>
  );
}

/** Miniature architectural sketch illustrating each chat layout style. */
function ChatStyleSketch({ style }: { style: ChatStyle }) {
  if (style === "bubbles") {
    return (
      <div className="flex h-16 flex-col justify-center gap-1.5 rounded-part border border-hairline bg-bg p-2">
        <div className="flex items-start gap-1.5">
          <span className="mt-0.5 h-4 w-3 shrink-0 rounded-tail bg-accent" />
          <div className="w-3/4 rounded-part rounded-tl-tail border border-hairline bg-card px-2 py-1.5">
            <span className="block h-1.5 w-5/6 rounded-full bg-dialogue/70" />
            <span className="mt-1 block h-1.5 w-3/5 rounded-full bg-muted/45" />
          </div>
        </div>
        <div className="ml-auto w-3/5 rounded-part rounded-br-tail border border-bubble-user-line bg-bubble-user px-2 py-1.5">
          <span className="block h-1.5 w-4/5 rounded-full bg-text/65" />
        </div>
      </div>
    );
  }
  if (style === "novel") {
    return (
      <div className="flex h-16 flex-col justify-center gap-1 rounded-part border border-hairline bg-bg px-4 py-2">
        <span className="ml-2.5 block h-1 rounded-full bg-muted/50" />
        <span className="block h-1 w-4/5 rounded-full bg-muted/50" />
        <span className="ml-2.5 block h-1 rounded-full bg-dialogue/70" />
        <span className="block h-1 w-3/5 rounded-full bg-dialogue/70" />
        <span className="mx-4 mt-1 block h-1 rounded-full bg-text/60" />
        <span className="mx-4 block h-1 w-2/5 rounded-full bg-text/60" />
      </div>
    );
  }
  return (
    <div className="grid h-16 grid-cols-[2.25rem_1fr] content-center items-center gap-x-2 gap-y-1.5 rounded-part border border-hairline bg-bg p-2">
      <span data-tint="teal" className="ml-auto h-1.5 w-6 rounded-full bg-who" />
      <span className="h-1.5 rounded-full bg-dialogue/65" />
      <span className="ml-auto h-1.5 w-7 rounded-full bg-primary/80" />
      <span className="h-1.5 w-3/4 rounded-full bg-text/60" />
      <span data-tint="rose" className="ml-auto h-1.5 w-5 rounded-full bg-who" />
      <span className="h-1.5 w-11/12 rounded-full bg-dialogue/65" />
    </div>
  );
}
