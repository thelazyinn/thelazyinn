import type { EngineError } from "@thelazyinn/core";
import type { JsonValue, Setting } from "@thelazyinn/sdk";
import {
  Archive,
  ArchiveRestore,
  ChevronRight,
  Download,
  Eye,
  FolderInput,
  Pin,
  PinOff,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ask, type Query, useQuery } from "../../lib/engine";
import type { GuidePage } from "../../lib/guidePages";
import { href, swap } from "../../lib/nav";
import { useSettings } from "../../lib/settings";
import {
  Button,
  Choice,
  cx,
  Field,
  IconButton,
  TextArea,
  TextInput,
  Toggle,
} from "../../ui/controls";
import { Guide } from "../../ui/Guide";
import { Loading, More } from "../../ui/layout";
import { SidePanel, Unfold } from "../../ui/motion";
import { Sheet, useFeedback } from "../../ui/overlays";
import { glide } from "../../ui/timing";
import { StoryWords } from "../voice/StoryWords";
import { useVoiceCast, VoiceCast } from "../voice/VoiceCast";
import { CastSection } from "./CastSection";
import { fillOf } from "./MemoryGauge";
import {
  isGroup,
  StoryGroupReplies,
  StoryLanguage,
  StoryNarrator,
  StoryPictures,
  StoryReading,
} from "./OwnChoices";
import { WritingSettings } from "./ReplySettings";
import { StoryMemory } from "./StoryMemory";
import type { Memory } from "./useMemory";
import type { StoryMeta } from "./useStory";
import { useStoryMenu } from "./useStoryMenu";

const desktopDock = window.matchMedia("(min-width: 1024px)");
const subscribeDock = (listener: () => void) => {
  desktopDock.addEventListener("change", listener);
  return () => desktopDock.removeEventListener("change", listener);
};
const useCanDock = () => useSyncExternalStore(subscribeDock, () => desktopDock.matches);

const FOLDS_STORAGE_KEY = "lazyinn.storyDrawer.folds";
const FOLDS = ["writing", "memory", "voices", "pictures", "addons", "tools"] as const;
export type FoldKey = (typeof FOLDS)[number];
type FoldState = Partial<Record<FoldKey, boolean>>;

function loadFolds(): FoldState {
  try {
    const stored = JSON.parse(localStorage.getItem(FOLDS_STORAGE_KEY) ?? "{}") as FoldState;
    return Object.fromEntries(FOLDS.map((key) => [key, stored[key] === true]));
  } catch {
    return {};
  }
}

function saveFolds(next: FoldState): void {
  try {
    localStorage.setItem(FOLDS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors cleanly.
  }
}

function FoldableBlock({
  fold,
  title,
  summary,
  guide,
  isOpen,
  onToggle,
  children,
}: {
  fold: FoldKey;
  title: string;
  summary: string;
  guide: GuidePage;
  isOpen: boolean;
  onToggle: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <section data-fold={fold} className="relative scroll-mt-2 border-b border-hairline py-1.5">
      {isOpen && <Guide page={guide} about={title} className="absolute! top-3.5 right-0 z-10" />}
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => onToggle(!isOpen)}
        className="flex min-h-11 w-full items-center gap-2 py-1.5 text-left transition-colors hover:text-primary"
      >
        <ChevronRight
          className={cx(
            "size-4 shrink-0 text-muted transition-transform duration-(--inn-time-pop) ease-spring motion-reduce:transition-none",
            isOpen && "rotate-90",
          )}
          aria-hidden
        />
        <div className="min-w-0 flex-1">
          <h3 className="text-label font-semibold tracking-tight text-text">{title}</h3>
          {!isOpen && <p className="truncate text-xs text-muted">{summary}</p>}
        </div>
      </button>
      <Unfold isOpen={isOpen}>
        <div className="pt-2 pb-3">{children}</div>
      </Unfold>
    </section>
  );
}

/**
 * Story inspector: docks side-by-side on wide desktops (>=1024px) so chat & composer remain fully
 * visible, and opens as an almost full-height swipeable bottom sheet on phones & narrow windows.
 */
export function DetailsDrawer({
  isOpen,
  onClose,
  focus,
  memory,
  memoryError,
  chatId,
  meta,
  isBusy,
  replacing,
  onReplacing,
  onInspect,
}: {
  isOpen: boolean;
  onClose: () => void;
  /** The section to open and show. A new object asks again. */
  focus?: { fold: FoldKey };
  memory?: Memory;
  memoryError?: EngineError;
  chatId: string;
  meta: StoryMeta;
  isBusy: boolean;
  replacing: string | undefined;
  onReplacing: (id: string | undefined) => void;
  onInspect: () => void;
}) {
  const canDock = useCanDock();
  const storyAddons = useQuery("addons.storyAddons", isOpen ? { chatId } : null, [
    "addons",
    "chats",
  ]);
  const [folds, setFolds] = useState<FoldState>(loadFolds);
  const menu = useStoryMenu((id) => id === chatId && swap());

  const setFold = useCallback((key: FoldKey, open: boolean) => {
    setFolds((prev) => {
      if (prev[key] === open) return prev;
      const next = { ...prev, [key]: open };
      saveFolds(next);
      return next;
    });
  }, []);
  const fold = (key: FoldKey) => ({
    fold: key,
    isOpen: folds[key] === true,
    onToggle: (open: boolean) => setFold(key, open),
  });

  const story = {
    id: chatId,
    title: meta.title,
    isPinned: meta.isPinned,
    isArchived: meta.isArchived,
    folderId: meta.folderId,
  };
  useEffect(() => {
    if (!isOpen || !canDock) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, canDock, onClose]);

  const folded = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focus) return;
    setFold(focus.fold, true);
    // The section and the panel are still opening until then.
    const timer = setTimeout(
      () =>
        folded.current
          ?.querySelector(`[data-fold="${focus.fold}"]`)
          ?.scrollIntoView({ block: "start", behavior: glide() }),
      400,
    );
    return () => clearTimeout(timer);
  }, [focus, setFold]);
  const settings = useSettings();
  const voices = useVoiceCast(isOpen ? chatId : null);
  const hasDictation = settings?.dictationModel != null;
  const ownVoices = voices?.people.filter((person) => person.isChosen).length ?? 0;
  const voicesSummary = !voices
    ? "Language and unusual words"
    : ownVoices > 0
      ? `${ownVoices} chosen by you`
      : "Picked by the app";

  const picturesSummary = !settings?.picturePainter
    ? "Nobody paints yet"
    : meta.aiPictures
      ? "The AI may add some"
      : "Only when you ask";

  const writingSummary = meta.model?.modelId ?? "Main model";

  const addonList = storyAddons.data ?? [];
  const activeAddons = addonList.filter((a) => a.isEnabledInStory).length;
  const offAddons = addonList.length - activeAddons;
  const addonsSummary = !storyAddons.data
    ? "Per-story addon controls"
    : addonList.length === 0
      ? "No addons turned on"
      : offAddons > 0
        ? `${activeAddons} active, ${offAddons} off`
        : `${activeAddons} active`;

  const activeNotes = meta.notes.filter((note) => note.isEnabled).length;
  const memorySummary = [
    memory && `${Math.round(fillOf(memory) * 100)}% full`,
    activeNotes > 0 && (activeNotes === 1 ? "1 note" : `${activeNotes} notes`),
  ]
    .filter(Boolean)
    .join(", ");

  const content = (
    <div ref={folded}>
      <section className="border-b border-hairline pb-4">
        <TitleField key={meta.title} chatId={chatId} title={meta.title} />
        <div className="mt-3 grid grid-cols-3 gap-1.5">
          <QuickAction
            icon={meta.isPinned ? <PinOff /> : <Pin />}
            label={meta.isPinned ? "Unpin" : "Pin"}
            active={meta.isPinned}
            onClick={() => menu.actions.pin(story)}
          />
          <QuickAction
            icon={meta.isArchived ? <ArchiveRestore /> : <Archive />}
            label={meta.isArchived ? "Bring back" : "Archive"}
            active={meta.isArchived}
            onClick={() => void menu.actions.archive(story)}
          />
          <QuickAction
            icon={<FolderInput />}
            label="Folder…"
            onClick={() => menu.actions.move(story)}
          />
        </div>
      </section>
      <section className="border-b border-hairline py-4">
        <h3 className="mb-2.5 text-label font-semibold tracking-tight text-text">People</h3>
        <CastSection
          chatId={chatId}
          meta={meta}
          isBusy={isBusy}
          replacing={replacing}
          onReplacing={onReplacing}
        />
        {isGroup(meta) && (
          <div className="mt-4">
            <StoryGroupReplies chatId={chatId} meta={meta} />
          </div>
        )}
      </section>
      <FoldableBlock {...fold("writing")} title="Writing" summary={writingSummary} guide="presets">
        <WritingSettings chatId={chatId} meta={meta} />
      </FoldableBlock>
      <FoldableBlock
        {...fold("memory")}
        title="Memory"
        summary={memorySummary || "What the AI remembers, notes and lorebooks"}
        guide="memory"
      >
        <StoryMemory chatId={chatId} meta={meta} memory={memory} error={memoryError} />
      </FoldableBlock>
      {(voices || hasDictation) && (
        <FoldableBlock
          {...fold("voices")}
          title={voices ? "Voices" : "Dictation"}
          summary={voicesSummary}
          guide="reading-aloud"
        >
          <div className="flex flex-col gap-5">
            {voices && (
              <VoiceCast chatId={chatId} cast={voices} language={meta.own.voiceLanguage} />
            )}
            <More label="Only for this story">
              <div className="flex flex-col gap-5 pt-2">
                <p className="text-label leading-normal text-muted">
                  Everything here follows{" "}
                  <a className="text-primary underline" href={href("settings", "voice")}>
                    your Voice settings
                  </a>{" "}
                  until you choose something else.
                </p>
                {voices && (
                  <StoryReading chatId={chatId} meta={meta} isPerformed={voices.isPerformed} />
                )}
                {voices && hasDictation && <StoryNarrator chatId={chatId} meta={meta} />}
                <StoryLanguage chatId={chatId} meta={meta} />
                <StoryWords chatId={chatId} />
              </div>
            </More>
          </div>
        </FoldableBlock>
      )}
      <FoldableBlock
        {...fold("pictures")}
        title="Pictures"
        summary={picturesSummary}
        guide="pictures"
      >
        <StoryPictures chatId={chatId} meta={meta} />
      </FoldableBlock>
      <FoldableBlock
        {...fold("addons")}
        title="Addons"
        summary={addonsSummary}
        guide="using-addons"
      >
        <StoryAddonsSection chatId={chatId} meta={meta} storyAddons={storyAddons} />
      </FoldableBlock>
      <FoldableBlock
        {...fold("tools")}
        title="Tools and export"
        summary="See what the AI was sent, export the story"
        guide="story-panel"
      >
        <div className="flex flex-col divide-y divide-hairline overflow-hidden rounded-control border border-hairline bg-card/70">
          <UtilityRow
            icon={<Eye />}
            label="See what the AI was sent"
            onClick={() => {
              if (!canDock) onClose();
              onInspect();
            }}
          />
          <UtilityRow
            icon={<Download />}
            label="Export story…"
            onClick={() => menu.actions.export(story)}
          />
        </div>
      </FoldableBlock>
      <div className="pt-4 pb-2">
        <div className="overflow-hidden rounded-control border border-hairline bg-card/70">
          <UtilityRow
            icon={<Trash2 />}
            label="Delete story…"
            isDanger
            onClick={() => void menu.actions.remove(story)}
          />
        </div>
      </div>
    </div>
  );

  return (
    <>
      {canDock ? (
        <SidePanel isOpen={isOpen} side="right">
          <aside
            aria-label="About this story"
            className="flex h-full w-[21rem] shrink-0 flex-col border-l border-hairline bg-sidebar"
          >
            <header className="inn-drag flex min-h-13 shrink-0 items-center gap-2 border-b border-hairline pr-[calc(0.5rem+var(--inn-win-controls-right))] pl-4">
              <h2 className="min-w-0 flex-1 truncate text-sm font-semibold tracking-tight">
                About this story
              </h2>
              <Guide page="story-panel" about="About this story" />
              <IconButton label="Close story details" size="sm" onClick={onClose}>
                <X />
              </IconButton>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
              {content}
            </div>
          </aside>
        </SidePanel>
      ) : (
        <Sheet
          isOpen={isOpen}
          onClose={onClose}
          side
          isTall
          title="About this story"
          guide="story-panel"
        >
          {content}
          {menu.dialogs}
        </Sheet>
      )}
      {canDock && menu.dialogs}
    </>
  );
}

const FOLLOW_GENERAL = "__follow_general";
const APP_OWN_CHAT = "__app_own_chat";

function StoryAddonsSection({
  chatId,
  meta,
  storyAddons,
}: {
  chatId: string;
  meta: StoryMeta;
  storyAddons: Query<
    {
      addonId: string;
      name: string;
      status: string;
      isEnabledInStory: boolean;
      takeover: { title: string } | null;
      fields: Setting[];
      values: Record<string, JsonValue>;
      generalValues: Record<string, JsonValue>;
      overriddenKeys: string[];
    }[]
  >;
}) {
  const settings = useSettings();
  const { attempt, toast } = useFeedback();

  if (storyAddons.isLoading && !storyAddons.data) return <Loading />;
  const list = storyAddons.data ?? [];
  const takeoverAddons = list.filter((a) => a.takeover !== null && a.isEnabledInStory);
  const generalTakeoverId = settings?.takeoverAddonId ?? null;
  const generalLabel = generalTakeoverId
    ? (list.find((a) => a.addonId === generalTakeoverId)?.takeover?.title ??
      list.find((a) => a.addonId === generalTakeoverId)?.name ??
      generalTakeoverId)
    : "App's own chat";
  const takeoverValue =
    meta.takeoverAddonId === null
      ? FOLLOW_GENERAL
      : meta.takeoverAddonId === ""
        ? APP_OWN_CHAT
        : meta.takeoverAddonId;

  return (
    <div className="flex flex-col gap-4">
      {(takeoverAddons.length > 0 || meta.takeoverAddonId !== null) && (
        <section className="border-b border-hairline pb-4">
          <Choice
            label="Who draws the chat"
            value={takeoverValue}
            options={[
              { value: FOLLOW_GENERAL, label: `Follow general choice (${generalLabel})` },
              { value: APP_OWN_CHAT, label: "App's own chat" },
              ...takeoverAddons.map((a) => ({
                value: a.addonId,
                label: a.takeover?.title ?? a.name,
              })),
            ]}
            onChange={(value) => {
              const next = value === FOLLOW_GENERAL ? null : value === APP_OWN_CHAT ? "" : value;
              void attempt(() => ask("chats.update", { id: chatId, takeoverAddonId: next }));
            }}
          />
        </section>
      )}
      {list.length === 0 ? (
        <p className="text-label leading-normal text-muted">No story addons are turned on.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {list.map((addon) => (
            <StoryAddonCard
              key={addon.addonId}
              chatId={chatId}
              addon={addon}
              onReload={() => void storyAddons.reload()}
              onToast={toast}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function StoryAddonCard({
  chatId,
  addon,
  onReload,
  onToast,
}: {
  chatId: string;
  addon: {
    addonId: string;
    name: string;
    status: string;
    isEnabledInStory: boolean;
    fields: Setting[];
    values: Record<string, JsonValue>;
    generalValues: Record<string, JsonValue>;
    overriddenKeys: string[];
  };
  onReload: () => void;
  onToast: (msg: string) => void;
}) {
  const { attempt } = useFeedback();
  const [edits, setEdits] = useState<Record<string, JsonValue>>({});
  const [isSaving, setSaving] = useState(false);

  const hasEdits = Object.keys(edits).length > 0;
  const hasOverrides = addon.overriddenKeys.length > 0;

  const save = async () => {
    setSaving(true);
    const ok = await attempt(() =>
      ask("addons.saveStorySettings", {
        chatId,
        addonId: addon.addonId,
        values: edits,
      }),
    );
    setSaving(false);
    if (ok) {
      setEdits({});
      onReload();
    }
  };

  const resetAll = async () => {
    const resets = Object.fromEntries(addon.overriddenKeys.map((k) => [k, null]));
    const ok = await attempt(() =>
      ask("addons.saveStorySettings", {
        chatId,
        addonId: addon.addonId,
        values: resets,
      }),
    );
    if (ok) {
      setEdits({});
      onToast("Reset to general default");
      onReload();
    }
  };

  return (
    <li className="rounded-control border border-hairline bg-card/70 p-3 touch:p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-label font-semibold">{addon.name}</span>
        <Toggle
          label="Use in this story"
          checked={addon.isEnabledInStory}
          onChange={(enabled) =>
            void attempt(async () => {
              await ask("addons.setStoryEnabled", {
                chatId,
                addonId: addon.addonId,
                enabled,
              });
              onReload();
            })
          }
        />
      </div>
      {addon.isEnabledInStory && addon.fields.length > 0 && (
        <div className="mt-3 flex flex-col gap-3 border-t border-hairline pt-3">
          {addon.fields.map((field) => {
            const current = field.name in edits ? edits[field.name] : addon.values[field.name];
            const isOverridden = addon.overriddenKeys.includes(field.name);
            return (
              <div key={field.name} className="flex flex-col gap-1">
                <PerStoryField
                  field={field}
                  value={current}
                  onChange={(val) => setEdits((prev) => ({ ...prev, [field.name]: val }))}
                />
                {isOverridden && (
                  <button
                    type="button"
                    className="self-start text-xs font-medium text-primary hover:underline"
                    onClick={() =>
                      void attempt(async () => {
                        await ask("addons.saveStorySettings", {
                          chatId,
                          addonId: addon.addonId,
                          values: { [field.name]: null },
                        });
                        setEdits((prev) => {
                          const { [field.name]: _, ...rest } = prev;
                          return rest;
                        });
                        onReload();
                      })
                    }
                  >
                    Reset to general default
                  </button>
                )}
              </div>
            );
          })}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {hasEdits && (
              <Button size="xs" look="primary" isBusy={isSaving} onClick={() => void save()}>
                Save
              </Button>
            )}
            {hasOverrides && (
              <Button size="xs" look="quiet" onClick={() => void resetAll()}>
                <RotateCcw aria-hidden />
                Reset all to general default
              </Button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

function PerStoryField({
  field,
  value,
  onChange,
}: {
  field: Setting;
  value: JsonValue | undefined;
  onChange: (value: JsonValue) => void;
}) {
  if (field.kind === "toggle") {
    return (
      <Toggle label={field.label} help={field.help} checked={value === true} onChange={onChange} />
    );
  }
  return (
    <Field label={field.label} help={field.help}>
      {(id) => {
        if (field.kind === "longText") {
          return (
            <TextArea
              id={id}
              value={String(value ?? "")}
              onChange={(e) => onChange(e.target.value)}
            />
          );
        }
        if (field.kind === "number") {
          return (
            <TextInput
              id={id}
              type="number"
              min={field.min}
              max={field.max}
              value={value === undefined ? "" : String(value)}
              onChange={(e) => e.target.value !== "" && onChange(Number(e.target.value))}
            />
          );
        }
        if (field.kind === "choice") {
          return (
            <Choice
              id={id}
              value={String(value ?? "")}
              onChange={onChange}
              options={field.choices.map((c) => ({ value: c.value, label: c.label }))}
            />
          );
        }
        return (
          <TextInput
            id={id}
            value={String(value ?? "")}
            onChange={(e) => onChange(e.target.value)}
          />
        );
      }}
    </Field>
  );
}

function QuickAction({
  icon,
  label,
  active = false,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cx(
        "flex flex-col items-center justify-center gap-1 rounded-control border border-hairline py-2 text-xs font-medium transition-colors touch:min-h-13 [&_svg]:size-4",
        active
          ? "border-primary/40 bg-primary/12 text-primary"
          : "bg-card/70 text-muted hover:bg-accent hover:text-text",
      )}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

function UtilityRow({
  icon,
  label,
  isDanger = false,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  isDanger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        "flex min-h-11 w-full items-center gap-2.5 px-3 text-left text-label font-medium transition-colors hover:bg-accent/70 pointer-fine:min-h-9 [&_svg]:size-4 [&_svg]:shrink-0",
        isDanger ? "text-danger" : "text-text [&_svg]:text-muted",
      )}
    >
      {icon}
      <span className="flex-1 truncate">{label}</span>
    </button>
  );
}

function TitleField({ chatId, title }: { chatId: string; title: string }) {
  const { attempt } = useFeedback();
  const [text, setText] = useState(title);
  const save = () => {
    const next = text.trim();
    if (!next) return setText(title);
    if (next !== title) void attempt(() => ask("chats.update", { id: chatId, title: next }));
  };
  return (
    <Field label="Name">
      {(id) => (
        <TextInput
          id={id}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onBlur={save}
          onKeyDown={(event) => {
            // Enter also picks a word where an input method offers several.
            if (event.key === "Enter" && !event.nativeEvent.isComposing) event.currentTarget.blur();
          }}
        />
      )}
    </Field>
  );
}
