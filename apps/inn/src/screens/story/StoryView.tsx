import type { StoredMessage } from "@thelazyinn/core";
import { ArrowLeft, PanelLeftClose, PanelLeftOpen, PanelRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ask, useIsWide } from "../../lib/engine";
import type { ErrorAction } from "../../lib/errors";
import { swap } from "../../lib/nav";
import { Button, cx, IconButton } from "../../ui/controls";
import { EmptyState, ErrorState, Loading, Portrait } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import { AddonMenu } from "./AddonBits";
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
  const { meta, messages, turn, outcome } = story;
  const [isDetails, setDetails] = useState(false);
  const [isMemory, setMemory] = useState(false);
  const [isInspecting, setInspecting] = useState(false);
  const [replacing, setReplacing] = useState<string>();
  const [scrollToEnd, setScrollToEnd] = useState(0);
  const stageRef = useRef<HTMLDivElement>(null);
  const composerWrapRef = useRef<HTMLDivElement>(null);
  const isReady = meta !== undefined;

  useEffect(() => {
    if (!isReady) return;
    const wrap = composerWrapRef.current;
    const stage = stageRef.current;
    if (!wrap || !stage) return;
    const sync = () => {
      stage.style.setProperty("--composer-h", `${wrap.offsetHeight}px`);
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [isReady]);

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
      <div className="flex h-full min-h-0">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="flex min-h-13 shrink-0 items-center gap-1.5 border-b border-hairline px-2.5 pt-[env(safe-area-inset-top)] md:px-3.5">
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
                  className="w-6 rounded-md ring-2 ring-bg"
                  letterClassName="text-[11px]"
                />
              ))}
            </div>
            <h1 className="min-w-0 flex-1 truncate px-1 text-[15px] font-semibold tracking-tight">
              {meta.title}
            </h1>
            <AddonMenu place="story.menu" chatId={chatId} />
            <IconButton
              label={isDetails ? "Hide story details (⌘\\)" : "About this story (⌘\\)"}
              size="sm"
              aria-pressed={isDetails}
              className={cx(isDetails && "bg-accent text-text")}
              onClick={() => setDetails((open) => !open)}
            >
              <PanelRight />
            </IconButton>
          </header>
          <div ref={stageRef} className="relative flex min-h-0 flex-1 flex-col">
            <MessageList
              messages={messages}
              cast={meta.cast}
              hasOlder={story.hasOlder}
              contextStartId={story.contextStartId}
              isBusy={isBusy}
              scrollToEnd={scrollToEnd}
              onLoadOlder={async () => {
                await attempt(() => story.loadOlder());
              }}
            >
              {messages.length === 0 && !turn && (
                <EmptyState title="A blank page" text="Write the first move below to begin." />
              )}
              {turn && <TurnLine chatId={chatId} turn={turn} speaker={speaker?.name} />}
              {!turn && outcome?.error && !failedInMessage && last?.role === "user" && (
                <ReplyProblem error={outcome.error} isLatest />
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
                gauge={
                  <MemoryGauge memory={memory} error={memoryError} onOpen={() => setMemory(true)} />
                }
                onSent={() => setScrollToEnd((n) => n + 1)}
              />
            </div>
          </div>
        </div>
        <DetailsDrawer
          isOpen={isDetails}
          onClose={() => setDetails(false)}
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
