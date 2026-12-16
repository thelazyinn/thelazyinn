import type { StoredMessage } from "@thelazyinn/core";
import { ArrowLeft, PanelLeftClose, PanelLeftOpen, PanelRight } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ask, useEngineEvent, useIsWide } from "../../lib/engine";
import type { ErrorAction } from "../../lib/errors";
import { swap } from "../../lib/nav";
import { Button, cx, IconButton } from "../../ui/controls";
import { EmptyState, ErrorState, Loading, Portrait } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import { PartSlot, StoryDrawProvider, useIsPartHidden, useStoryDraw } from "../addons/AddonDraw";
import { OwnPanel, type SpotId, type SpotRect } from "../addons/OwnPanel";
import { ROOM_FOR_DOCK_AND_DETAILS } from "../addons/windowLogic";
import { bubbleSlot, dockSlot } from "../addons/windowSlots";
import { ActionsContext, type StoryActions, textOf } from "./actions";
import { Composer } from "./Composer";
import { DetailsDrawer } from "./DetailsDrawer";
import { MemoryGauge } from "./MemoryGauge";
import { MemorySheet } from "./MemorySheet";
import { MessageList } from "./MessageList";
import { PromptInspector } from "./PromptInspector";
import { ReplyProblem } from "./ReplyProblem";
import { TurnLine } from "./TurnLine";
import { useMemory } from "./useMemory";
import { useStory } from "./useStory";

export function StoryView({
  chatId,
  isListOpen,
  onToggleList,
}: {
  chatId: string;
  isListOpen: boolean;
  onToggleList: () => void;
}) {
  const { attempt, confirm, toast } = useFeedback();
  const isWide = useIsWide();
  const story = useStory(chatId);
  const { meta, messages, turn, outcome, sending } = story;
  const [isDetails, setDetails] = useState(false);
  const [drawerTab, setDrawerTab] = useState<"story" | "addons">("story");
  const [isMemory, setMemory] = useState(false);
  const [isInspecting, setInspecting] = useState(false);
  const [replacing, setReplacing] = useState<string>();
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
        const yes = await now().confirm({
          title: "Delete this message?",
          text: "It's deleted for good. Any other versions of it stay.",
          yes: "Delete message",
          isDanger: true,
        });
        if (yes) {
          run(() => ask("messages.delete", { chatId: now().chatId, messageId: message.id }));
        }
      },
      restore: (message) =>
        run(() => ask("messages.restore", { chatId: now().chatId, messageId: message.id })),
      regenerate,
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
      fix: (action: ErrorAction) => {
        const { chatId: id, meta: current } = now();
        if (action === "retry") return run(() => ask("turn.reply", { chatId: id }));
        if (action === "memory") return setMemory(true);
        if (action === "cast") {
          setReplacing(current?.cast.find((member) => member.isMissing)?.id);
        }
        setDetails(true);
      },
      saveAgain: () => run(() => ask("turn.saveAgain", { chatId: now().chatId })),
    };
  }, [chatId]);

  useEngineEvent("ui", (event) => {
    if (event.chatId !== chatId) return;
    if (event.kind === "openDrawer") {
      setDrawerTab(event.tab);
      setDetails(true);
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
            onOpenMemory={() => setMemory(true)}
            takeoverProblem={takeoverProblem}
            onTakeoverProblem={setTakeoverProblem}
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
          tab={drawerTab}
          onTabChange={setDrawerTab}
          chatId={chatId}
          meta={meta}
          isBusy={isBusy}
          replacing={replacing}
          onReplacing={setReplacing}
          onInspect={() => setInspecting(true)}
        />
        <MemorySheet
          isOpen={isMemory}
          onClose={() => setMemory(false)}
          chatId={chatId}
          meta={meta}
          memory={memory}
          error={memoryError}
          onInspect={() => setInspecting(true)}
        />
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
  takeoverProblem,
  onTakeoverProblem,
}: {
  chatId: string;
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
  takeoverProblem: string | null;
  onTakeoverProblem: (problem: string | null) => void;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const composerWrapRef = useRef<HTMLDivElement>(null);
  const draw = useStoryDraw();
  const headerHidden = useIsPartHidden("chat.header");
  const takeover = draw?.drawData?.takeover.active ?? null;
  const isTakeoverActive = takeover !== null && takeoverProblem === null;
  const [spots, setSpots] = useState<Partial<Record<SpotId, SpotRect | null>>>({});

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
            <div className="flex min-h-13 items-center gap-1.5 px-2.5 md:px-3.5">
              {!isWide && (
                <IconButton label="Back to stories" size="sm" onClick={goBack}>
                  <ArrowLeft />
                </IconButton>
              )}
              {isWide && (
                <IconButton
                  label={isListOpen ? "Hide story list (⌘B)" : "Show story list (⌘B)"}
                  size="sm"
                  onClick={onToggleList}
                >
                  {isListOpen ? <PanelLeftClose /> : <PanelLeftOpen />}
                </IconButton>
              )}
              <div className="flex shrink-0 items-center -space-x-2 pl-0.5">
                {people.slice(0, 3).map((member) => (
                  <Portrait
                    key={member.id}
                    name={member.name}
                    hash={member.avatarHash}
                    className="w-6 rounded-lg ring-2 ring-bg"
                    letterClassName="text-[11px]"
                  />
                ))}
              </div>
              <h1 className="min-w-0 flex-1 truncate px-1 text-base font-semibold tracking-tight">
                {meta.title}
              </h1>
              <IconButton
                label={isDetails ? "Hide story details (⌘\\)" : "About this story (⌘\\)"}
                size="sm"
                aria-pressed={isDetails}
                className={cx(isDetails && "bg-primary/12 text-primary")}
                onClick={() => setDetails((open) => !open)}
              >
                <PanelRight />
              </IconButton>
            </div>
          </header>
        </PartSlot>

        {takeover && takeoverProblem !== null && (
          <div
            role="status"
            className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-hairline bg-surface px-3 py-2 font-sans text-xs md:px-6"
          >
            <span className="text-muted">
              <strong className="font-medium text-text">{takeover.name}</strong> stopped working, so
              the regular chat is back. ({takeoverProblem})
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

        <div ref={stageRef} className="relative flex min-h-0 flex-1 flex-col">
          <div
            ref={bubbleSlot}
            className="pointer-events-none absolute right-3 bottom-[calc(var(--composer-h,0px)+0.5rem)] z-20 flex flex-col items-end gap-2 empty:hidden"
          />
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
                    gauge={
                      <MemoryGauge memory={memory} error={memoryError} onOpen={onOpenMemory} />
                    }
                    onSent={() => setScrollToEnd((n) => n + 1)}
                  />
                </div>
              )}
            </>
          ) : (
            <>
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
                onLoadOlder={async () => {
                  await attempt(() => story.loadOlder());
                }}
              >
                {story.messages.length === 0 && !turn && (
                  <EmptyState title="A blank page" text="Write the first move below to begin." />
                )}
                {turn && (
                  <PartSlot part="reply.waiting" when={turnWhen}>
                    <TurnLine chatId={chatId} turn={turn} speaker={speaker?.name} />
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
                  gauge={<MemoryGauge memory={memory} error={memoryError} onOpen={onOpenMemory} />}
                  onSent={() => setScrollToEnd((n) => n + 1)}
                />
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
