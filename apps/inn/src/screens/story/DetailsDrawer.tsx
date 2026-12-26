import type { JsonValue, Setting } from "@thelazyinn/sdk";
import {
  Archive,
  ChevronRight,
  Download,
  Eye,
  FolderInput,
  Pin,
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
import { swap } from "../../lib/nav";
import { useSettings } from "../../lib/settings";
import {
  Button,
  Choice,
  cx,
  Field,
  IconButton,
  TAB_BAR,
  Tab,
  TextArea,
  TextInput,
  Toggle,
} from "../../ui/controls";
import { Guide } from "../../ui/Guide";
import { Loading } from "../../ui/layout";
import { SidePanel, Unfold } from "../../ui/motion";
import { Sheet, useFeedback } from "../../ui/overlays";
import { StoryWords } from "../voice/StoryWords";
import { useVoiceCast, VoiceCast } from "../voice/VoiceCast";
import { CastSection } from "./CastSection";
import { LorebooksSection } from "./LorebooksSection";
import { NotesSection } from "./NotesSection";
import {
  isGroup,
  StoryGroupReplies,
  StoryLanguage,
  StoryNarrator,
  StoryPictures,
  StoryReading,
} from "./OwnChoices";
import { PresetSettings, ReplySettings } from "./ReplySettings";
import type { StoryMeta } from "./useStory";
import { useStoryMenu } from "./useStoryMenu";

const desktopDock = window.matchMedia("(min-width: 1024px)");
const subscribeDock = (listener: () => void) => {
  desktopDock.addEventListener("change", listener);
  return () => desktopDock.removeEventListener("change", listener);
};
const useCanDock = () => useSyncExternalStore(subscribeDock, () => desktopDock.matches);

const FOLDS_STORAGE_KEY = "lazyinn.storyDrawer.folds";
type FoldKey = "writing" | "voices" | "pictures" | "addons" | "notes" | "lorebooks" | "tools";
type FoldState = Record<FoldKey, boolean>;
const DEFAULT_FOLDS: FoldState = {
  writing: false,
  voices: false,
  pictures: false,
  addons: false,
  notes: false,
  lorebooks: false,
  tools: false,
};

function loadFolds(): FoldState {
  try {
    const raw = localStorage.getItem(FOLDS_STORAGE_KEY);
    if (!raw) return DEFAULT_FOLDS;
    const parsed = JSON.parse(raw) as Partial<FoldState>;
    return {
      writing: parsed.writing === true,
      voices: parsed.voices === true,
      pictures: parsed.pictures === true,
      addons: parsed.addons === true,
      notes: parsed.notes === true,
      lorebooks: parsed.lorebooks === true,
      tools: parsed.tools === true,
    };
  } catch {
    return DEFAULT_FOLDS;
  }
}

function saveFolds(next: FoldState): void {
  try {
    localStorage.setItem(FOLDS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors cleanly.
  }
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-b border-hairline py-4 first:pt-1 last:border-b-0">
      <h3 className="mb-2.5 text-label font-semibold tracking-tight text-text">{title}</h3>
      {children}
    </section>
  );
}

function FoldableBlock({
  title,
  summary,
  guide,
  isOpen,
  onToggle,
  children,
}: {
  title: string;
  summary: string;
  guide: GuidePage;
  isOpen: boolean;
  onToggle: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <section className="relative border-b border-hairline py-1.5">
      {isOpen && <Guide page={guide} about={title} className="absolute! top-3.5 right-0 z-10" />}
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => onToggle(!isOpen)}
        className="flex min-h-11 w-full items-center gap-2 py-1.5 text-left transition-colors hover:text-primary"
      >
        <ChevronRight
          className={cx(
            "size-4 shrink-0 text-muted transition-transform duration-150",
            isOpen && "rotate-90",
          )}
          aria-hidden
        />
        <span className="min-w-0 flex-1">
          <span className="block text-label font-semibold tracking-tight text-text">{title}</span>
          {!isOpen && <span className="block truncate text-xs text-muted">{summary}</span>}
        </span>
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
  tab,
  onTabChange,
  focusAddons,
  focusVoices,
  chatId,
  meta,
  isBusy,
  replacing,
  onReplacing,
  onInspect,
}: {
  isOpen: boolean;
  onClose: () => void;
  tab: "story" | "preset";
  onTabChange: (tab: "story" | "preset") => void;
  focusAddons?: number;
  focusVoices?: number;
  chatId: string;
  meta: StoryMeta;
  isBusy: boolean;
  replacing: string | undefined;
  onReplacing: (id: string | undefined) => void;
  onInspect: () => void;
}) {
  const canDock = useCanDock();
  const lorebooks = useQuery("lorebooks.list", isOpen ? undefined : null, ["lorebooks"]);
  const storyAddons = useQuery("addons.storyAddons", isOpen ? { chatId } : null, [
    "addons",
    "chats",
  ]);
  const [folds, setFolds] = useState<FoldState>(loadFolds);
  const menu = useStoryMenu((id) => id === chatId && swap());

  const setFold = (key: FoldKey, open: boolean) => {
    setFolds((prev) => {
      const next = { ...prev, [key]: open };
      saveFolds(next);
      return next;
    });
  };

  const story = {
    id: chatId,
    title: meta.title,
    isPinned: meta.isPinned,
    isArchived: meta.isArchived,
    folderId: meta.folderId,
  };
  const allItems = menu
    .items(story)
    .flatMap((item) => (item && item !== "line" && item.label !== "Rename" ? [item] : []));

  const findAction = (prefix: string) =>
    allItems.find((item) => item.label.toLowerCase().startsWith(prefix.toLowerCase()));
  const pinAction = findAction("pin") ?? findAction("unpin");
  const archiveAction = findAction("archive") ?? findAction("unarchive");
  const folderAction = findAction("move to folder") ?? findAction("folder");
  const exportItems = allItems.filter((item) => item.label.toLowerCase().startsWith("export"));
  const deleteAction = allItems.find((item) => item.isDanger);

  useEffect(() => {
    if (!isOpen || !canDock) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, canDock, onClose]);

  const voicesFold = useRef<HTMLDivElement>(null);
  const openFold = useCallback((key: FoldKey) => {
    setFolds((prev) => {
      if (prev[key]) return prev;
      const next = { ...prev, [key]: true };
      saveFolds(next);
      return next;
    });
  }, []);
  useEffect(() => {
    if (focusAddons) openFold("addons");
  }, [focusAddons, openFold]);
  useEffect(() => {
    if (!focusVoices) return;
    openFold("voices");
    const timer = setTimeout(
      () => voicesFold.current?.scrollIntoView({ block: "start", behavior: "smooth" }),
      400,
    );
    return () => clearTimeout(timer);
  }, [focusVoices, openFold]);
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

  const activeNotes = meta.notes.filter((n) => n.isEnabled).length;
  const offNotes = meta.notes.length - activeNotes;
  const notesSummary =
    meta.notes.length === 0
      ? "No notes yet"
      : offNotes > 0
        ? `${activeNotes} active, ${offNotes} off`
        : `${activeNotes} active`;

  const enabledBooks = (lorebooks.data ?? []).filter((b) => b.isEnabled);
  const lorebooksSummary = !lorebooks.data
    ? "World facts & entries"
    : enabledBooks.length === 0
      ? "None active"
      : `${enabledBooks.length} available`;

  const toolsSummary = "Inspect prompt, export story";

  const guide = tab === "preset" ? "presets" : "story-panel";
  const about = tab === "preset" ? "Presets" : "About this story";
  const tabBar = (
    <div role="tablist" aria-label="Drawer sections" className={TAB_BAR}>
      {(
        [
          { id: "story", label: "Story" },
          { id: "preset", label: "Preset" },
        ] as const
      ).map((item) => {
        const selected = tab === item.id;
        return (
          <Tab
            key={item.id}
            layoutId="drawer-tab-underline"
            isCurrent={selected}
            role="tab"
            aria-selected={selected}
            onClick={() => onTabChange(item.id)}
          >
            {item.label}
          </Tab>
        );
      })}
    </div>
  );

  const storyTab = (
    <>
      <Block title="Story">
        <TitleField key={meta.title} chatId={chatId} title={meta.title} />
        <div className="mt-3 grid grid-cols-3 gap-1.5">
          {pinAction && (
            <QuickAction
              icon={<Pin />}
              label={meta.isPinned ? "Unpin" : "Pin"}
              active={meta.isPinned}
              onClick={pinAction.onSelect}
            />
          )}
          {archiveAction && (
            <QuickAction
              icon={<Archive />}
              label={meta.isArchived ? "Unarchive" : "Archive"}
              active={meta.isArchived}
              onClick={archiveAction.onSelect}
            />
          )}
          {folderAction && (
            <QuickAction icon={<FolderInput />} label="Folder" onClick={folderAction.onSelect} />
          )}
        </div>
      </Block>
      <Block title="People">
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
      </Block>
      <FoldableBlock
        title="How the AI writes"
        summary={writingSummary}
        guide="models"
        isOpen={folds.writing}
        onToggle={(open) => setFold("writing", open)}
      >
        <ReplySettings chatId={chatId} meta={meta} />
      </FoldableBlock>
      {(voices || hasDictation) && (
        <FoldableBlock
          title={voices ? "Voices" : "Dictation"}
          summary={voicesSummary}
          guide="reading-aloud"
          isOpen={folds.voices}
          onToggle={(open) => setFold("voices", open)}
        >
          <div ref={voicesFold} className="flex scroll-mt-14 flex-col gap-5">
            {voices && (
              <VoiceCast chatId={chatId} cast={voices} language={meta.own.voiceLanguage} />
            )}
            {voices && (
              <StoryReading chatId={chatId} meta={meta} isPerformed={voices.isPerformed} />
            )}
            {voices && hasDictation && <StoryNarrator chatId={chatId} meta={meta} />}
            <StoryLanguage chatId={chatId} meta={meta} />
            <StoryWords chatId={chatId} />
          </div>
        </FoldableBlock>
      )}
      <FoldableBlock
        title="Pictures"
        summary={picturesSummary}
        guide="pictures"
        isOpen={folds.pictures}
        onToggle={(open) => setFold("pictures", open)}
      >
        <StoryPictures chatId={chatId} meta={meta} />
      </FoldableBlock>
      <FoldableBlock
        title="Addons"
        summary={addonsSummary}
        guide="using-addons"
        isOpen={folds.addons}
        onToggle={(open) => setFold("addons", open)}
      >
        <StoryAddonsSection chatId={chatId} meta={meta} storyAddons={storyAddons} />
      </FoldableBlock>
      <FoldableBlock
        title="Notes"
        summary={notesSummary}
        guide="memory"
        isOpen={folds.notes}
        onToggle={(open) => setFold("notes", open)}
      >
        <NotesSection chatId={chatId} notes={meta.notes} />
      </FoldableBlock>
      <FoldableBlock
        title="Lorebooks"
        summary={lorebooksSummary}
        guide="lorebooks"
        isOpen={folds.lorebooks}
        onToggle={(open) => setFold("lorebooks", open)}
      >
        <LorebooksSection chatId={chatId} />
      </FoldableBlock>
      <FoldableBlock
        title="Tools and export"
        summary={toolsSummary}
        guide="story-panel"
        isOpen={folds.tools}
        onToggle={(open) => setFold("tools", open)}
      >
        <div className="flex flex-col divide-y divide-hairline overflow-hidden rounded-xl border border-hairline bg-card/70">
          <UtilityRow
            icon={<Eye />}
            label="Inspect prompt"
            onClick={() => {
              if (!canDock) onClose();
              onInspect();
            }}
          />
          {exportItems.map((item) => (
            <UtilityRow
              key={item.label}
              icon={<Download />}
              label={item.label}
              onClick={item.onSelect}
            />
          ))}
        </div>
      </FoldableBlock>
      {deleteAction && (
        <div className="pt-4 pb-2">
          <div className="overflow-hidden rounded-xl border border-hairline bg-card/70">
            <UtilityRow
              icon={<Trash2 />}
              label="Delete story…"
              isDanger
              onClick={deleteAction.onSelect}
            />
          </div>
        </div>
      )}
    </>
  );

  const content = (
    <>
      <div className="mb-3">{tabBar}</div>
      {tab === "story" ? storyTab : <PresetSettings chatId={chatId} meta={meta} />}
    </>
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
              <Guide page={guide} about={about} />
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
        <Sheet isOpen={isOpen} onClose={onClose} side isTall title="About this story" guide={guide}>
          {content}
        </Sheet>
      )}
      {menu.dialogs}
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
        <p className="text-label leading-snug text-muted">No story addons are turned on.</p>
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
      onToast("Saved");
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
    <li className="rounded-xl border border-hairline bg-card/70 p-3">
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
        "flex flex-col items-center justify-center gap-1 rounded-xl border border-hairline py-2 text-xs font-medium transition-colors [&_svg]:size-4",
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
        "flex min-h-10 w-full items-center gap-2.5 px-3 text-left text-label font-medium transition-colors hover:bg-accent/70 pointer-fine:min-h-9 [&_svg]:size-4 [&_svg]:shrink-0",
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
  return (
    <Field label="Name">
      {(id) => (
        <div className="flex gap-1.5">
          <TextInput id={id} value={text} onChange={(event) => setText(event.target.value)} />
          <Button
            size="sm"
            disabled={!text.trim() || text.trim() === title}
            onClick={() => void attempt(() => ask("chats.update", { id: chatId, title: text }))}
          >
            Save
          </Button>
        </div>
      )}
    </Field>
  );
}
