import type { CastMember, StoredMessage } from "@thelazyinn/core";
import { ArrowLeft, PanelLeftClose, PanelLeftOpen, PanelRight, Wand2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ask, useEngineEvent, useIsWide } from "../../lib/engine";
import type { ErrorAction } from "../../lib/errors";
import { go, swap } from "../../lib/nav";
import { useSettings } from "../../lib/settings";
import { isHandheld } from "../../lib/sizes";
import { SHOW_SYNC } from "../../lib/sync";
import { Button, cx, IconButton } from "../../ui/controls";
import { Island } from "../../ui/glass";
import { EmptyState, ErrorState, Loading, Portrait } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import {
  PartSlot,
  StoryDrawProvider,
  useIsPartHidden,
  useIsPartReplaced,
  useStoryDraw,
} from "../addons/AddonDraw";
import { OwnPanel, type SpotId, type SpotRect } from "../addons/OwnPanel";
import { ROOM_FOR_DOCK_AND_DETAILS } from "../addons/windowLogic";
import { columnSlot, dockSlot, stageSlot } from "../addons/windowSlots";
import { pictureJobs } from "../pictures/jobs";
import { type LooksOf, MissingLooksSheet, storyPeople } from "../pictures/Looks";
import { ModelPicker } from "../settings/ModelPicker";
import { StoryConflict } from "../sync/ConflictSheets";
import { Tip } from "../tour/Tip";
import { dictation } from "../voice/dictation";
import { ReadingPill } from "../voice/MessageReading";
import { player, readAloud } from "../voice/player";
import { useVoiceCast, VoicesNote } from "../voice/VoiceCast";
import { VoiceMode } from "../voice/VoiceMode";
import { AddonTray } from "./AddonBits";
import { ActionsContext, type StoryActions, textOf } from "./actions";
import { CharacterPeek } from "./CharacterPeek";
import { Composer, type Restored } from "./Composer";
import { ConnectSheets, type Fixing } from "./ConnectSheets";
import { castColors } from "./castColors";
import { DetailsDrawer, type FoldKey } from "./DetailsDrawer";
import { useReplyHaptics } from "./haptics";
import { useKeyboardGlide } from "./keyboardGlide";
import { MemoryGauge } from "./MemoryGauge";
import { MessageList } from "./MessageList";
import { OpeningSheet } from "./OpeningSheet";
import { PromptInspector } from "./PromptInspector";
import { ReplyProblem } from "./ReplyProblem";
import { SetupNote } from "./SetupNote";
import { TurnLine } from "./TurnLine";
import { DELETE_FOR_GOOD, deleteWithUndo, endUndo } from "./undoDelete";
import { useMemory } from "./useMemory";
import { isDraftTurn, useStory } from "./useStory";

const NOTHING: StoredMessage[] = [];

/** Stories already asked about missing Looks this session. */
const askedForLooks = new Set<string>();

export function StoryView({
  chatId,
  isTalking,
  isListOpen,
  onToggleList,
}: {
  chatId: string;
  isTalking: boolean;
  isListOpen: boolean;
  onToggleList: () => void;
}) {
  const { attempt, confirm, toast } = useFeedback();
  const isWide = useIsWide();
  const story = useStory(chatId);
  const { meta, messages, turn, outcome, sending } = story;
  const [isDetails, setDetails] = useState(false);
  const [focus, setFocus] = useState<{ fold: FoldKey }>();
  const openDetails = useCallback((fold: FoldKey) => {
    setFocus({ fold });
    setDetails(true);
  }, []);
  const [fixing, setFixing] = useState<Fixing>();
  const [isInspecting, setInspecting] = useState(false);
  const [replacing, setReplacing] = useState<string>();
  const [restored, setRestored] = useState<Restored>();
  const [peeked, setPeeked] = useState<CastMember>();
  const [isPeeking, setPeeking] = useState(false);
  const [missingLooks, setMissingLooks] = useState<{ messageId: string; people: LooksOf[] }>();
  useReplyHaptics(isTalking ? NOTHING : messages, isTalking ? null : turn);
  const wasInStory = useRef(false);
  useEffect(() => {
    if (!isTalking) wasInStory.current = true;
  }, [isTalking]);
  const stopTalking = () => (wasInStory.current ? window.history.back() : swap("story", chatId));
  const [scrollToEnd, setScrollToEnd] = useState(0);
  const [scrollTarget, setScrollTarget] = useState<{ messageId: string; seq: number } | null>(null);
  const [takeoverProblem, setTakeoverProblem] = useState<string | null>(null);
  const [isTight, setTight] = useState(false);
  const rowWatch = useRef<ResizeObserver>(undefined);
  const rowRef = useCallback((row: HTMLDivElement | null) => {
    rowWatch.current?.disconnect();
    if (!row) return;
    rowWatch.current = new ResizeObserver(() =>
      setTight(row.offsetWidth < ROOM_FOR_DOCK_AND_DETAILS),
    );
    rowWatch.current.observe(row);
  }, []);

  const [remembered, setRemembered] = useState(0);
  useEngineEvent("changed", ({ what, ids }) => {
    if (what !== "memory" || !ids.includes(chatId)) return;
    // Measuring reads the whole story, so it waits until every chapter is there.
    void ask("memory.state", { chatId }).then(
      ({ kind }) => kind !== "writing" && setRemembered((times) => times + 1),
      () => undefined,
    );
  });
  const measureKey = JSON.stringify([
    messages.at(-1)?.id,
    messages.at(-1)?.status,
    messages.length,
    meta?.memoryLimit,
    meta?.model,
    meta?.presetId,
    meta?.presetValues,
    meta?.cast.map((m) => [m.id, m.isMuted, m.hasLeft, m.model]),
    meta?.notes,
    meta?.own.rememberStories,
    remembered,
  ]);
  const { memory, error: memoryError } = useMemory(chatId, measureKey, turn !== null || !meta);

  // Addons may only read the story that is on screen.
  useEffect(() => {
    const show = (id: string | null) =>
      ask("chats.show", { id }).catch((error) => console.error("Couldn't tell addons", error));
    void show(chatId);
    return () => void show(null);
  }, [chatId]);

  const latest = useRef({ chatId, meta, story, attempt, confirm, toast });
  latest.current = { chatId, meta, story, attempt, confirm, toast };

  const actions = useMemo<StoryActions>(() => {
    const now = () => latest.current;
    const run = (work: () => Promise<unknown>) => void now().attempt(work);
    const regenerate = (message: StoredMessage, speakerId?: string) =>
      run(() =>
        ask("turn.regenerate", {
          chatId: now().chatId,
          messageId: message.id,
          ...(speakerId && { speakerId }),
        }),
      );
    return {
      chatId,
      copy: (message) =>
        run(async () => {
          await navigator.clipboard.writeText(textOf(message));
          now().toast("Copied");
        }),
      edit: async (message, text, resend) => {
        const { chatId: id } = now();
        const done = await now().attempt(() =>
          resend
            ? ask("turn.send", {
                chatId: id,
                text,
                replaces: message.id,
                files: message.parts.flatMap((part) =>
                  part.type === "image" ? [{ hash: part.hash, mimeType: part.mimeType }] : [],
                ),
              })
            : ask("messages.edit", { chatId: id, messageId: message.id, text }),
        );
        if (done && resend) setScrollToEnd((n) => n + 1);
        return done;
      },
      remove: async (message) => {
        const gone = { chatId: now().chatId, messageId: message.id };
        if (!message.hasOriginal) return deleteWithUndo(gone, now());
        // What an addon changed already keeps an original, so there is nothing to undo it with.
        const yes = await now().confirm(DELETE_FOR_GOOD);
        if (yes) run(() => ask("messages.delete", gone));
      },
      restore: (message) =>
        run(() => ask("messages.restore", { chatId: now().chatId, messageId: message.id })),
      regenerate,
      takeBack: () =>
        run(async () => {
          const taken = now().story.messages.findLast((message) => message.role === "user");
          await ask("turn.undo", { chatId: now().chatId });
          if (!taken) return;
          setRestored((before) => ({
            seq: (before?.seq ?? 0) + 1,
            text: textOf(taken),
            files: taken.parts.flatMap((part) =>
              part.type === "image" ? [{ hash: part.hash, mimeType: part.mimeType }] : [],
            ),
          }));
        }),
      peek: (member) => {
        setPeeked(member);
        setPeeking(true);
      },
      illustrate: (message) =>
        run(async () => {
          const { chatId: storyId, meta: story } = now();
          if (!story) return;
          const faces = story.cast.flatMap((member) =>
            !member.hasLeft && member.avatarHash ? [member.avatarHash] : [],
          );
          const start = () =>
            pictureJobs.illustrate({ chatId: storyId, messageId: message.id, faces });
          if (askedForLooks.has(storyId)) return start();
          askedForLooks.add(storyId);
          const missing = (await storyPeople(story.cast)).filter((person) => !person.looks.trim());
          if (missing.length) setMissingLooks({ messageId: message.id, people: missing });
          else start();
        }),
      fork: (message) =>
        run(async () => {
          // A copy would keep the text of a message that is about to go for good.
          await endUndo(now().chatId);
          const { id } = await ask("chats.fork", {
            chatId: now().chatId,
            messageId: message.id,
          });
          go("story", id);
          now().toast("This is a new story. The first one stays as it was.");
        }),
      continueReply: (message) =>
        run(() => ask("turn.continue", { chatId: now().chatId, messageId: message.id })),
      setStart: (message) =>
        run(async () => {
          await ask("memory.setStart", { chatId: now().chatId, messageId: message?.id ?? null });
          now().toast(message ? "The AI starts reading here" : "The AI reads from the beginning");
        }),
      pick: (message, index) => {
        if (index >= message.versionCount) return regenerate(message);
        const messageId = message.versionIds[index];
        if (messageId) run(() => ask("messages.select", { chatId: now().chatId, messageId }));
      },
      fix: (action: ErrorAction, failed?: StoredMessage) => {
        const { chatId: id, meta: current } = now();
        if (action === "retry") return run(() => ask("turn.reply", { chatId: id }));
        if (action === "memory") return openDetails("memory");
        if (action === "chooseModel") return setFixing({ step: "model", failed });
        if (action === "cast") {
          setReplacing(current?.cast.find((member) => member.isMissing)?.id);
        }
        setDetails(true);
      },
      connect: (failed?: StoredMessage) => setFixing({ step: "connect", failed }),
      saveAgain: () => run(() => ask("turn.saveAgain", { chatId: now().chatId })),
    };
  }, [chatId, openDetails]);

  useEngineEvent("notice", (event) => {
    if (event.chatId !== chatId || event.code !== "PICTURE_FAILED") return;
    toast(`The picture couldn't be made. ${event.details?.message ?? ""}`.trim());
  });

  useEngineEvent("ui", (event) => {
    if (event.chatId !== chatId) return;
    if (event.kind === "openDrawer") {
      if (event.tab === "addons") setFocus({ fold: "addons" });
      setDetails(true);
    } else if (event.kind === "readAloud") {
      const isFree = !isTalking && !dictation.state();
      if (document.visibilityState === "visible" && isFree) readAloud(event.messageId);
    } else if (event.kind === "scrollTo") {
      if (event.messageId === "latest") setScrollToEnd((n) => n + 1);
      else setScrollTarget((prev) => ({ messageId: event.messageId, seq: (prev?.seq ?? 0) + 1 }));
    }
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "\\") {
        event.preventDefault();
        setDetails((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const goBack = () => (window.history.length > 1 ? window.history.back() : swap());

  if (story.error && !meta) {
    return (
      <div className="flex h-full flex-col">
        <ErrorState error={story.error} />
        <div className="flex justify-center">
          <Button size="sm" onClick={goBack}>
            Back to stories
          </Button>
        </div>
      </div>
    );
  }
  if (!meta) return <Loading label="Opening the story" />;

  const last = messages.at(-1);
  const lastReply = last?.role === "assistant" ? last : undefined;
  const isBusy = turn !== null && turn.stage !== "addons";
  const speaker = meta.cast.find((member) => member.id === turn?.speakerId);
  const people = meta.cast.filter((member) => member.kind === "ai" && !member.hasLeft);
  const failedInMessage = messages.some(
    (message) => message.id === outcome?.messageId && message.status === "failed" && message.error,
  );

  return (
    <ActionsContext value={actions}>
      <div ref={rowRef} className="flex h-full min-h-0">
        <StoryDrawProvider chatId={chatId} takeoverCrashed={takeoverProblem !== null}>
          <StoryColumn
            chatId={chatId}
            isTalking={isTalking}
            meta={meta}
            story={story}
            turn={turn}
            outcome={outcome}
            sending={sending}
            isWide={isWide}
            isListOpen={isListOpen}
            onToggleList={onToggleList}
            goBack={goBack}
            isDetails={isDetails}
            setDetails={setDetails}
            people={people}
            speaker={speaker}
            last={last}
            lastReply={lastReply}
            isBusy={isBusy}
            failedInMessage={failedInMessage}
            memory={memory}
            memoryError={memoryError}
            scrollToEnd={scrollToEnd}
            setScrollToEnd={setScrollToEnd}
            scrollTarget={scrollTarget}
            attempt={attempt}
            actions={actions}
            onOpenMemory={() => openDetails("memory")}
            onOpenPreset={() => openDetails("writing")}
            onOpenVoices={() => openDetails("voices")}
            takeoverProblem={takeoverProblem}
            onTakeoverProblem={setTakeoverProblem}
            restored={restored}
            onRestore={(text) =>
              setRestored((before) => ({
                seq: (before?.seq ?? 0) + 1,
                text,
                files: [],
                onlyIfEmpty: true,
              }))
            }
          />
        </StoryDrawProvider>
        <div
          ref={dockSlot}
          className={cx(
            "flex h-full min-h-0 shrink-0 flex-col empty:hidden",
            isDetails && isTight && "hidden",
          )}
        />
        <DetailsDrawer
          isOpen={isDetails}
          onClose={() => setDetails(false)}
          focus={focus}
          memory={memory}
          memoryError={memoryError}
          chatId={chatId}
          meta={meta}
          isBusy={isBusy}
          replacing={replacing}
          onReplacing={setReplacing}
          onInspect={() => setInspecting(true)}
        />
        <ConnectSheets
          chatId={chatId}
          model={meta.model}
          cast={meta.cast}
          fixing={fixing}
          onChange={setFixing}
        />
        <CharacterPeek member={peeked} isOpen={isPeeking} onClose={() => setPeeking(false)} />
        <MissingLooksSheet
          key={missingLooks?.messageId}
          people={missingLooks?.people}
          onCancel={() => setMissingLooks(undefined)}
          onDone={() => {
            if (!missingLooks) return;
            setMissingLooks(undefined);
            pictureJobs.illustrate({
              chatId,
              messageId: missingLooks.messageId,
              faces: meta.cast.flatMap((member) =>
                !member.hasLeft && member.avatarHash ? [member.avatarHash] : [],
              ),
            });
          }}
        />
        {isTalking && (
          <VoiceMode chatId={chatId} meta={meta} messages={messages} onClose={stopTalking} />
        )}
        <PromptInspector
          isOpen={isInspecting}
          onClose={() => setInspecting(false)}
          chatId={chatId}
        />
      </div>
    </ActionsContext>
  );
}

function StoryColumn({
  chatId,
  isTalking,
  meta,
  story,
  turn,
  outcome,
  sending,
  isWide,
  isListOpen,
  onToggleList,
  goBack,
  isDetails,
  setDetails,
  people,
  speaker,
  last,
  lastReply,
  isBusy,
  failedInMessage,
  memory,
  memoryError,
  scrollToEnd,
  setScrollToEnd,
  scrollTarget,
  attempt,
  actions,
  onOpenMemory,
  onOpenPreset,
  onOpenVoices,
  takeoverProblem,
  onTakeoverProblem,
  restored,
  onRestore,
}: {
  restored: Restored | undefined;
  onRestore: (text: string) => void;
  chatId: string;
  isTalking: boolean;
  meta: NonNullable<ReturnType<typeof useStory>["meta"]>;
  story: ReturnType<typeof useStory>;
  turn: ReturnType<typeof useStory>["turn"];
  outcome: ReturnType<typeof useStory>["outcome"];
  sending: ReturnType<typeof useStory>["sending"];
  isWide: boolean;
  isListOpen: boolean;
  onToggleList: () => void;
  goBack: () => void;
  isDetails: boolean;
  setDetails: React.Dispatch<React.SetStateAction<boolean>>;
  people: NonNullable<ReturnType<typeof useStory>["meta"]>["cast"];
  speaker: NonNullable<ReturnType<typeof useStory>["meta"]>["cast"][number] | undefined;
  last: StoredMessage | undefined;
  lastReply: StoredMessage | undefined;
  isBusy: boolean;
  failedInMessage: boolean;
  memory: ReturnType<typeof useMemory>["memory"];
  memoryError: ReturnType<typeof useMemory>["error"];
  scrollToEnd: number;
  setScrollToEnd: React.Dispatch<React.SetStateAction<number>>;
  scrollTarget: { messageId: string; seq: number } | null;
  attempt: ReturnType<typeof useFeedback>["attempt"];
  actions: StoryActions;
  onOpenMemory: () => void;
  onOpenPreset: () => void;
  onOpenVoices: () => void;
  takeoverProblem: string | null;
  onTakeoverProblem: (problem: string | null) => void;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const composerWrapRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const isTouch = isHandheld();
  useEffect(() => {
    const head = headRef.current;
    const column = head?.parentElement;
    if (!isTouch || !head || !column) return;
    const sync = () => column.style.setProperty("--head-h", `${head.offsetHeight}px`);
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(head);
    return () => {
      observer.disconnect();
      column.style.removeProperty("--head-h");
    };
  }, [isTouch]);
  useEffect(() => {
    stageSlot(stageRef.current);
    return () => stageSlot(null);
  }, []);
  const [isOpening, setOpening] = useState(false);
  const draw = useStoryDraw();
  const headerHidden = useIsPartHidden("chat.header");
  const headerReplaced = useIsPartReplaced("chat.header");
  const tray = <AddonTray chatId={chatId} onPick={() => setDetails(false)} />;
  const boxTray = headerReplaced && !headerHidden ? tray : null;
  const { showError } = useFeedback();
  const lastRole = last?.role;
  const reported = useRef<typeof outcome>(null);
  useEffect(() => {
    if (reported.current === outcome) return;
    reported.current = outcome;
    // A failure after the user's message, or inside a reply, is shown in the chat itself.
    if (outcome?.error && !outcome.messageId && lastRole !== "user") showError(outcome.error);
  }, [outcome, lastRole, showError]);
  const settings = useSettings();
  const mainModel = settings?.mainModel ?? null;
  const readsReplies =
    !isTalking &&
    (meta.own.readReplies ?? settings?.readReplies) === true &&
    settings?.speechModel != null;
  const readingPill = <ReadingPill messages={story.messages} cast={meta.cast} />;
  const voices = useVoiceCast(chatId);
  const onSent = () => {
    if (readsReplies) player.unlock();
    setScrollToEnd((n) => n + 1);
  };
  /** Messages that were here before a turn wrote into them, as when a reply is continued. */
  const known = useRef<{ turnId: string; ids: Set<string> }>(undefined);
  useEngineEvent("turn", ({ chatId: id, turnId }) => {
    if (id !== chatId || known.current?.turnId === turnId) return;
    known.current = { turnId, ids: new Set(story.messages.map((message) => message.id)) };
  });
  useEngineEvent("reply", ({ chatId: id, messageId, kind }) => {
    if (id !== chatId || kind !== "text" || !readsReplies || known.current?.ids.has(messageId)) {
      return;
    }
    // The story may have been opened in the middle of the turn, which then wasn't seen to begin.
    known.current ??= { turnId: "", ids: new Set() };
    known.current.ids.add(messageId);
    if (document.visibilityState === "visible" && !dictation.state()) {
      readAloud(messageId, { isAutomatic: true });
    }
  });
  const firstPerson = people.find((member) => !member.isMuted);
  const names = people.map((member) => member.name).join(", ");
  const castLine = names === meta.title ? "" : names;
  const modelChip = (
    <ModelPicker
      value={meta.model}
      emptyLabel="Use my main model"
      compact={{ fallback: mainModel }}
      onChange={(model) => void attempt(() => ask("chats.update", { id: chatId, model }))}
    />
  );
  // The portraits already say who is in it, and both lines of names would be cut off.
  const isPhone = isTouch && !isWide;
  const about = (
    <>
      <div className="flex shrink-0 items-center -space-x-2 pl-0.5 touch:pl-0">
        {people.slice(0, 3).map((member) => (
          <button
            key={member.id}
            type="button"
            aria-label={`Look at ${member.name}`}
            disabled={!member.characterId}
            onClick={() => actions.peek(member)}
            className="relative rounded-tail transition-transform duration-(--inn-time-pop) after:absolute after:-inset-y-1 after:inset-x-0 touch:after:-inset-y-1.5 touch:first:after:-left-2 ease-spring enabled:hover:z-10 enabled:hover:scale-110 enabled:active:scale-95"
          >
            <Portrait
              name={member.name}
              hash={member.avatarHash}
              className={cx(
                "ring-2 ring-bg",
                isTouch ? "aspect-square w-9 rounded-full" : "w-6 rounded-tail",
              )}
              letterClassName="text-tiny"
            />
          </button>
        ))}
      </div>
      <div className={cx("flex min-w-0 flex-col justify-center", !isTouch && "flex-1 px-1")}>
        <h1 className="truncate text-sm font-semibold tracking-tight touch:text-label touch:leading-tight">
          {meta.title}
        </h1>
        <div className="flex min-w-0 items-center gap-1 text-xs text-muted touch:leading-tight">
          {castLine && !isPhone && <span className="min-w-0 truncate">{castLine}</span>}
          {(!isWide || isTouch) && (
            <>
              {castLine && !isPhone && <span aria-hidden>·</span>}
              {modelChip}
            </>
          )}
        </div>
      </div>
    </>
  );
  const takeover = draw?.drawData?.takeover.active ?? null;
  const isTakeoverActive = takeover !== null && takeoverProblem === null;
  const [spots, setSpots] = useState<Partial<Record<SpotId, SpotRect | null>>>({});

  useKeyboardGlide(stageRef, composerWrapRef);
  const takeoverKey = takeover ? `${chatId}:${takeover.addonId}:${takeover.frame}` : chatId;
  useEffect(() => {
    void takeoverKey;
    onTakeoverProblem(null);
    setSpots({});
  }, [takeoverKey, onTakeoverProblem]);

  useEffect(() => {
    void isTakeoverActive;
    void takeover?.keepBox;
    const wrap = composerWrapRef.current;
    const stage = stageRef.current;
    if (!wrap || !stage) {
      stage?.style.setProperty("--composer-h", "0px");
      return;
    }
    const sync = () => {
      stage.style.setProperty("--composer-h", `${wrap.offsetHeight}px`);
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [isTakeoverActive, takeover?.keepBox]);

  const lastMember = last?.participantId
    ? meta.cast.find((member) => member.id === last.participantId)
    : undefined;
  const lastWhen = useMemo(
    () =>
      last
        ? {
            role: last.role,
            participantId: last.participantId,
            characterId: lastMember?.characterId ?? null,
            isLatest: true,
          }
        : undefined,
    [last, lastMember?.characterId],
  );
  const turnWhen = useMemo(
    () =>
      speaker
        ? {
            role: "assistant" as const,
            participantId: speaker.id,
            characterId: speaker.characterId ?? null,
          }
        : undefined,
    [speaker],
  );

  return (
    <div
      className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col"
      style={{ contain: "strict" }}
    >
      <div data-addon-css className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
        <div ref={headRef} className="inn-story-head shrink-0">
          {headerHidden && (
            <div
              className={cx(
                "inn-drag shrink-0 border-b border-hairline pt-[var(--inn-safe-top)] max-md:pl-[var(--inn-mac-controls-left)]",
                isDetails
                  ? "max-lg:pr-[var(--inn-win-controls-right)]"
                  : "pr-[var(--inn-win-controls-right)]",
              )}
            >
              <div className="flex min-h-10 items-center gap-2 px-2.5">
                {!isWide ? (
                  <IconButton label="Back to stories" size="sm" onClick={goBack}>
                    <ArrowLeft />
                  </IconButton>
                ) : (
                  <IconButton
                    label={isListOpen ? "Hide story list (⌘B)" : "Show story list (⌘B)"}
                    size="sm"
                    onClick={onToggleList}
                  >
                    {isListOpen ? <PanelLeftClose /> : <PanelLeftOpen />}
                  </IconButton>
                )}
                <div className="flex-1" />
                {tray}
                <IconButton
                  label={isDetails ? "Hide story details (⌘\\)" : "About this story (⌘\\)"}
                  size="sm"
                  onClick={() => setDetails((open) => !open)}
                >
                  <PanelRight />
                </IconButton>
              </div>
            </div>
          )}
          <PartSlot part="chat.header">
            <header
              className={cx(
                "inn-drag shrink-0 border-b border-hairline pt-[var(--inn-safe-top)] max-md:pl-[var(--inn-mac-controls-left)]",
                isDetails
                  ? "max-lg:pr-[var(--inn-win-controls-right)]"
                  : "pr-[var(--inn-win-controls-right)]",
              )}
            >
              <div className="flex min-h-13 items-center gap-1.5 px-2.5 touch:min-h-15 touch:gap-2 touch:px-3 md:px-3.5">
                <Island>
                  {isWide ? (
                    <IconButton
                      label={isListOpen ? "Hide story list (⌘B)" : "Show story list (⌘B)"}
                      size="sm"
                      onClick={onToggleList}
                    >
                      {isListOpen ? <PanelLeftClose /> : <PanelLeftOpen />}
                    </IconButton>
                  ) : (
                    <IconButton label="Back to stories" size="sm" onClick={goBack}>
                      <ArrowLeft />
                    </IconButton>
                  )}
                </Island>
                {isTouch ? (
                  <div className="flex min-w-0 flex-1 justify-center">
                    <Island isTitle>{about}</Island>
                  </div>
                ) : (
                  about
                )}
                {isWide && !isTouch && modelChip}
                <Island>
                  {tray}
                  <IconButton
                    label={isDetails ? "Hide story details (⌘\\)" : "About this story (⌘\\)"}
                    size="sm"
                    aria-pressed={isDetails}
                    className={cx(isDetails && "bg-primary/12 text-primary")}
                    onClick={() => setDetails((open) => !open)}
                  >
                    <PanelRight />
                  </IconButton>
                </Island>
              </div>
            </header>
          </PartSlot>
          {SHOW_SYNC && <StoryConflict chatId={chatId} />}

          {takeover && takeoverProblem !== null && (
            <div
              role="status"
              className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-hairline bg-surface px-3 py-2 font-sans text-xs md:px-6"
            >
              <span className="text-muted">
                <strong className="font-medium text-text">{takeover.name}</strong> stopped working,
                so the regular chat is back. ({takeoverProblem})
              </span>
              <Button size="xs" onClick={() => onTakeoverProblem(null)}>
                Try again
              </Button>
            </div>
          )}

          {(!isTakeoverActive || !spots.belowHeader) && (
            <PartSlot
              part="chat.belowHeader"
              className="mx-auto w-full max-w-[min(100%,var(--inn-chat-width))] shrink-0 px-3 pt-2 empty:hidden md:px-6"
            />
          )}
        </div>

        <div ref={stageRef} className="relative flex min-h-0 flex-1 flex-col">
          {isTakeoverActive && takeover ? (
            <>
              <div className="min-h-0 flex-1">
                <OwnPanel
                  addonId={takeover.addonId}
                  frameId={takeover.frame}
                  fill
                  watchHealth
                  onSpot={(id, area) => setSpots((prev) => ({ ...prev, [id]: area }))}
                  onProblem={(reason) => onTakeoverProblem(reason)}
                />
              </div>
              {spots.belowHeader && (
                <div
                  className="pointer-events-auto absolute overflow-y-auto empty:hidden"
                  style={{
                    left: spots.belowHeader.x,
                    top: spots.belowHeader.y,
                    width: spots.belowHeader.width,
                    height: spots.belowHeader.height,
                    zIndex: 5,
                  }}
                >
                  <PartSlot part="chat.belowHeader" />
                </div>
              )}
              {spots.aboveBox && (
                <div
                  className="pointer-events-auto absolute overflow-y-auto empty:hidden"
                  style={{
                    left: spots.aboveBox.x,
                    top: spots.aboveBox.y,
                    width: spots.aboveBox.width,
                    height: spots.aboveBox.height,
                    zIndex: 5,
                  }}
                >
                  <PartSlot part="chat.aboveBox" />
                </div>
              )}
              {spots.latestFooter && last && lastWhen && (
                <div
                  className="pointer-events-auto absolute overflow-y-auto empty:hidden"
                  style={{
                    left: spots.latestFooter.x,
                    top: spots.latestFooter.y,
                    width: spots.latestFooter.width,
                    height: spots.latestFooter.height,
                    zIndex: 5,
                  }}
                >
                  <PartSlot part="message.footer" when={lastWhen} messageId={last.id} />
                </div>
              )}
              {!takeover.keepBox && !spots.aboveBox && (
                <PartSlot
                  part="chat.aboveBox"
                  className="mx-auto w-full max-w-[min(100%,var(--inn-chat-width))] shrink-0 px-3 py-2 empty:hidden md:px-6"
                />
              )}
              {takeover.keepBox && (
                <div
                  ref={composerWrapRef}
                  className="pointer-events-none absolute inset-x-0 bottom-0 z-10"
                >
                  <Composer
                    key={chatId}
                    chatId={chatId}
                    meta={meta}
                    turn={turn}
                    lastReply={lastReply}
                    seesPictures={memory?.seesPictures ?? null}
                    showAboveBox={!spots.aboveBox}
                    restored={restored}
                    gauge={
                      <>
                        {boxTray}
                        <MemoryGauge memory={memory} error={memoryError} onOpen={onOpenMemory} />
                      </>
                    }
                    onSent={onSent}
                    above={readingPill}
                  />
                </div>
              )}
            </>
          ) : (
            <>
              <div
                ref={columnSlot}
                aria-hidden
                className="invisible absolute h-0 w-(--inn-chat-width) max-w-full"
              />
              <PartSlot
                part="chat.background"
                className="pointer-events-none absolute inset-0 overflow-hidden empty:hidden"
              />
              <MessageList
                messages={story.messages}
                cast={meta.cast}
                hasOlder={story.hasOlder}
                contextStartId={story.contextStartId}
                isBusy={isBusy}
                sending={sending}
                scrollToEnd={scrollToEnd}
                scrollTarget={scrollTarget}
                note={
                  voices?.pickedFor
                    ? {
                        messageId: voices.pickedFor,
                        content: (
                          <VoicesNote chatId={chatId} cast={voices} onChange={onOpenVoices} />
                        ),
                      }
                    : null
                }
                onLoadOlder={async () => {
                  await attempt(() => story.loadOlder());
                }}
              >
                {story.messages.length === 0 && !turn && !sending && (
                  <EmptyState
                    title="A blank page"
                    text="Write the first move below, or start from one of these."
                    action={
                      <div className="flex flex-col items-stretch gap-2 font-sans">
                        {firstPerson && (
                          <Button
                            size="sm"
                            look="tint"
                            onClick={() =>
                              void attempt(() =>
                                ask("turn.reply", { chatId, speakerId: firstPerson.id }),
                              )
                            }
                          >
                            Let {firstPerson.name} speak first
                          </Button>
                        )}
                        <Button
                          size="sm"
                          look="tint"
                          onClick={() => onRestore("*I look around.* Where are we?")}
                        >
                          Ask where we are
                        </Button>
                        <Button
                          size="sm"
                          look="tint"
                          onClick={() => void attempt(() => ask("turn.writeAsMe", { chatId }))}
                        >
                          Write my first line for me
                        </Button>
                        <Button size="sm" onClick={() => setOpening(true)}>
                          <Wand2 aria-hidden />
                          Create or generate an opening
                        </Button>
                      </div>
                    }
                  />
                )}
                {story.messages.length === 1 &&
                  !story.hasOlder &&
                  story.messages[0]?.role === "assistant" &&
                  !turn &&
                  !sending && (
                    <div className="flex justify-center pt-1 font-sans">
                      <Button size="sm" look="tint" onClick={() => setOpening(true)}>
                        <Wand2 aria-hidden />
                        Write a new opening
                      </Button>
                    </div>
                  )}
                {story.messages.length > 1 && !turn && <Tip id="messages" />}
                {meta.setup && (meta.setup.status === "running" || story.messages.length <= 1) && (
                  <SetupNote chatId={chatId} setup={meta.setup} onChange={onOpenPreset} />
                )}
                {turn && !isDraftTurn(turn) && (
                  <PartSlot part="reply.waiting" when={turnWhen}>
                    <TurnLine
                      tint={castColors(meta.cast).get(speaker?.id ?? "")}
                      chatId={chatId}
                      turn={turn}
                      member={speaker}
                      hasReply={story.messages.some(
                        (message) =>
                          message.id === turn.messageId && message.status === "streaming",
                      )}
                    />
                  </PartSlot>
                )}
                {!turn && outcome?.error && !failedInMessage && last?.role === "user" && (
                  <PartSlot part="reply.problem" when={lastWhen}>
                    <ReplyProblem error={outcome.error} isLatest />
                  </PartSlot>
                )}
                {!turn && last?.role === "user" && !outcome?.error && (
                  <div className="flex justify-center py-3 font-sans">
                    <Button size="sm" onClick={() => actions.fix("retry")}>
                      Get a reply
                    </Button>
                  </div>
                )}
              </MessageList>
              <OpeningSheet
                chatId={chatId}
                cast={meta.cast}
                hasExisting={story.messages.length > 0}
                isOpen={isOpening}
                onClose={() => setOpening(false)}
              />
              <div
                ref={composerWrapRef}
                className="pointer-events-none absolute right-[var(--room-right,0px)] bottom-0 left-[var(--room-left,0px)] z-10"
              >
                <Composer
                  key={chatId}
                  chatId={chatId}
                  meta={meta}
                  turn={turn}
                  lastReply={lastReply}
                  seesPictures={memory?.seesPictures ?? null}
                  gauge={
                    <>
                      {boxTray}
                      <MemoryGauge memory={memory} error={memoryError} onOpen={onOpenMemory} />
                    </>
                  }
                  restored={restored}
                  onSent={onSent}
                  above={readingPill}
                />
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
