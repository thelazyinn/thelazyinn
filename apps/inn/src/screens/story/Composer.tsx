import type { CastMember, StoredMessage } from "@thelazyinn/core";
import { ArrowUp, AudioLines, ImagePlus, Mic, PenLine, Plus, Square, X } from "lucide-react";
import {
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ask, platform, useEngineEvent, useIsWide, usePicture, useQuery } from "../../lib/engine";
import { go } from "../../lib/nav";
import { useSettings } from "../../lib/settings";
import { isHandheld } from "../../lib/sizes";
import { cx, IconButton } from "../../ui/controls";
import { Glass } from "../../ui/glass";
import { Avatar, Portrait } from "../../ui/layout";
import { Menu, useFeedback } from "../../ui/overlays";
import { PartSlot } from "../addons/AddonDraw";
import { AddonStripInStory } from "../addons/AddonStrip";
import { Glance } from "../addons/Glance";
import { PersonaSheet } from "../library/PersonaSheet";
import { DictationPanel } from "../voice/DictationPanel";
import { dictation, microphoneWords, useDictating } from "../voice/dictation";
import { joinWords } from "../voice/dictationStore";
import { player } from "../voice/player";
import { AddonButtons, useCommandsFromAddons } from "./AddonBits";
import { type CommandContext, listCommands } from "./commands";
import { InkDots } from "./MessageParts";
import { takeOff } from "./sendFlight";
import { useSmoothBox } from "./smoothBox";
import { applyDraftPiece } from "./streaming";
import { TriggerMenu, type TriggerOption } from "./TriggerMenu";
import { applyTrigger, findTrigger, matchQuery, parseCommand } from "./triggers";
import { type DraftFile, useDraft } from "./useDraft";
import { isDraftTurn, type StoryMeta, type TurnInfo } from "./useStory";

export type ComposerProps = {
  chatId: string;
  meta: StoryMeta;
  turn: TurnInfo | null;
  lastReply: StoredMessage | undefined;
  seesPictures: boolean | null;
  gauge: ReactNode;
  /** Floats above the box, such as the controls of a voice reading. */
  above?: ReactNode;
  showAboveBox?: boolean;
  /** Words to put in the box, such as a message that was taken back. */
  restored?: Restored;
  onSent: () => void;
};

export type Restored = { seq: number; text: string; files: DraftFile[]; onlyIfEmpty?: boolean };

export function Composer({
  chatId,
  meta,
  turn,
  lastReply,
  seesPictures,
  gauge,
  above,
  showAboveBox = true,
  restored,
  onSent,
}: ComposerProps) {
  const { attempt, toast, showError } = useFeedback();
  const settings = useSettings();
  const dictating = useDictating();
  /** What the box held before the person began to speak. */
  const before = useRef("");
  const isWide = useIsWide();
  const listId = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  const composer = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [text, setText] = useState(meta.draft.text);
  const [files, setFiles] = useState<DraftFile[]>(meta.draft.files);
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [closedAt, setClosedAt] = useState<number>();
  const [isSending, setSending] = useState(false);
  const [isFocused, setFocused] = useState(false);
  const [uploading, setUploading] = useState(0);
  const drafting = useRef<{ turnId?: string; base: string; text: string } | null>(null);
  const isBusy = turn !== null;
  const isDrafting = isDraftTurn(turn);
  const lastRestored = useRef(restored?.seq);

  useEffect(() => {
    const el = composer.current;
    if (!isFocused || !el) return;
    const leave = (event: FocusEvent) => {
      if (!el.contains(event.relatedTarget as Node | null)) setFocused(false);
    };
    el.addEventListener("focusout", leave);
    return () => el.removeEventListener("focusout", leave);
  }, [isFocused]);

  /** Changes the text from outside the box. What is being dictated stays after it. */
  const changeText = (change: (typed: string) => string) => {
    const spoken = dictation.state();
    if (!spoken) return setText(change);
    before.current = change(before.current);
    setText(joinWords(before.current, spoken.text));
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: changeText only reads refs and stores
  useLayoutEffect(() => {
    if (!restored || restored.seq === lastRestored.current) return;
    lastRestored.current = restored.seq;
    box.current?.focus();
    if (restored.onlyIfEmpty && (box.current?.value || files.length > 0)) return;
    changeText((typed) =>
      typed.trim() ? [restored.text, typed].filter(Boolean).join("\n\n") : restored.text,
    );
    setFiles((attached) => [
      ...restored.files,
      ...attached.filter((file) => !restored.files.some((one) => one.hash === file.hash)),
    ]);
    setCaret(restored.text.length);
  }, [restored, files]);

  useDraft(chatId, text, files, { saved: meta.draft, isPaused: isSending });
  const texts = useQuery("savedTexts.list", undefined, ["savedTexts"]);
  useCommandsFromAddons();
  const personas = useQuery("personas.list", undefined, ["personas"]);
  const [isNewPersona, setNewPersona] = useState(false);

  const people = meta.cast.filter((member) => member.kind === "ai" && !member.hasLeft);
  const speakers = people.filter((member) => !member.isMuted);
  const hasGroup = people.length > 1;
  const me = meta.cast.find((member) => member.id === meta.activeParticipantId);

  useLayoutEffect(() => {
    const el = box.current;
    const frame = scroller.current;
    if (!el || !frame) return;
    const isTypingAtEnd = document.activeElement === el && el.selectionStart === text.length;
    if (isTypingAtEnd) frame.scrollTop = frame.scrollHeight;
  }, [text]);

  const trigger = useMemo(() => findTrigger(text, caret, { hasGroup }), [text, caret, hasGroup]);
  const options = useMemo((): TriggerOption[] => {
    if (!trigger || trigger.start === closedAt) return [];
    if (trigger.kind === "/") {
      return matchQuery(listCommands(), trigger.query, (c) => c.name).map((command) => ({
        id: command.name,
        label: `/${command.name}${command.argument ? ` ${command.argument}` : ""}`,
        hint: command.hint,
      }));
    }
    if (trigger.kind === "#") {
      return matchQuery(texts.data ?? [], trigger.query, (t) => t.name).map((saved) => ({
        id: saved.id,
        label: saved.name,
        hint: saved.text.slice(0, 80),
      }));
    }
    return matchQuery(speakers, trigger.query, (member) => member.name).map((member) => ({
      id: member.id,
      label: member.name,
      hint: "Speaks next",
    }));
  }, [trigger, closedAt, texts.data, speakers]);
  const isMenuOpen = trigger !== null && options.length > 0;
  const current = Math.min(active, Math.max(0, options.length - 1));

  const edit = (next: string, position = next.length) => {
    setText(next);
    setCaret(position);
    setClosedAt(undefined);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(position, position);
    });
  };

  const context = (): CommandContext => ({
    chatId,
    lastReplyId: lastReply?.id,
    send: async (words) => {
      await submit(words, []);
    },
    undo: undoLast,
    tell: toast,
  });

  const submit = async (words: string, attached: DraftFile[], speakerId?: string) => {
    // The keyboard goes only after the message is in its place, so they don't move at once.
    takeOff(box.current, () => {
      if (isHandheld() && !box.current?.value) box.current?.blur();
    });
    setSending(true);
    setText("");
    setFiles([]);
    onSent();
    const sent = await attempt(() =>
      ask("turn.send", { chatId, text: words, files: attached, ...(speakerId && { speakerId }) }),
    );
    setSending(false);
    if (!sent) {
      setText((cur) => cur || words);
      setFiles((cur) => (cur.length > 0 ? cur : attached));
    }
    return sent;
  };

  const send = async (speakerId?: string) => {
    const command = parseCommand(
      text,
      listCommands().map((c) => c.name),
    );
    if (command) {
      const found = listCommands().find((c) => c.name === command.name);
      if (found) {
        const typed = text;
        setText("");
        if (!(await attempt(() => found.run(context(), command.argument)))) setText(typed);
      }
      return;
    }
    if (!text.trim() && files.length === 0) {
      if (speakerId) await attempt(() => ask("turn.reply", { chatId, speakerId }));
      return;
    }
    await submit(text, files, speakerId);
  };

  const undoLast = async () => {
    const ok = await attempt(() => ask("turn.undo", { chatId }));
    if (!ok) return;
    const opened = await ask("chats.open", { id: chatId }).catch(() => undefined);
    if (opened) {
      setText(opened.draft.text);
      setFiles(opened.draft.files);
    }
  };

  const pick = (option: TriggerOption) => {
    if (!trigger) return;
    if (trigger.kind === "/") {
      const command = listCommands().find((c) => c.name === option.id);
      if (!command) return;
      if (command.argument) {
        const done = applyTrigger(text, trigger, `/${command.name} `);
        edit(done.text, done.caret);
      } else {
        const typed = text;
        setText("");
        void attempt(() => command.run(context(), "")).then((ok) => ok || setText(typed));
      }
      return;
    }
    if (trigger.kind === "#") {
      const saved = texts.data?.find((one) => one.id === option.id);
      if (saved) {
        const done = applyTrigger(text, trigger, saved.text);
        edit(done.text, done.caret);
      }
      return;
    }
    const done = applyTrigger(text, trigger, `@${option.label} `);
    edit(done.text, done.caret);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (isMenuOpen) {
      const keys: Record<string, () => void> = {
        ArrowDown: () => setActive((current + 1) % options.length),
        ArrowUp: () => setActive((current - 1 + options.length) % options.length),
        Escape: () => setClosedAt(trigger?.start),
      };
      const chosen = options[current];
      if (event.key === "Enter" || event.key === "Tab") {
        if (chosen && !event.shiftKey) {
          event.preventDefault();
          pick(chosen);
          return;
        }
      } else if (keys[event.key]) {
        event.preventDefault();
        keys[event.key]?.();
        return;
      }
    }
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    if ((isWide && !event.shiftKey) || event.metaKey || event.ctrlKey) {
      event.preventDefault();
      if (!isBusy && !isSending) void send();
    }
  };

  const addFiles = async (blobs: Blob[]) => {
    const pictures = blobs.filter((blob) => blob.type.startsWith("image/"));
    if (pictures.length < blobs.length) toast("Only pictures can be attached.");
    setUploading((n) => n + pictures.length);
    for (const file of pictures) {
      await attempt(async () => {
        const added = await ask("files.add", { file });
        setFiles((all) => (all.some((one) => one.hash === added.hash) ? all : [...all, added]));
      });
      setUploading((n) => n - 1);
    }
  };
  const attach = () =>
    void attempt(async () => {
      const picked = await platform.pickFiles({ accept: ["image/*"], multiple: true });
      await addFiles(picked.map((file) => file.content));
    });
  const onPaste = (event: ClipboardEvent) => {
    const pictures = [...event.clipboardData.files].filter((file) =>
      file.type.startsWith("image/"),
    );
    if (pictures.length === 0) return;
    event.preventDefault();
    void addFiles(pictures);
  };
  const onDrop = (event: DragEvent) => {
    if (event.dataTransfer.files.length === 0) return;
    event.preventDefault();
    void addFiles([...event.dataTransfer.files]);
  };

  const writeAsMe = async () => {
    drafting.current = { base: text, text: "" };
    const started = await attempt(() => ask("turn.writeAsMe", { chatId }));
    if (!started) drafting.current = null;
  };
  useEngineEvent("draft", (event) => {
    if (event.chatId !== chatId) return;
    drafting.current ??= { turnId: event.turnId, base: text, text: "" };
    const now = drafting.current;
    now.turnId ??= event.turnId;
    if (now.turnId !== event.turnId) return;
    const next = applyDraftPiece(now.text, event.start, event.piece);
    if (next.result !== "applied") return;
    now.text = next.text;
    setText(`${now.base}${now.base && !now.base.endsWith("\n") ? "\n\n" : ""}${next.text}`);
  });
  useEngineEvent("composer", (event) => {
    if (event.chatId !== chatId) return;
    if (event.kind === "focus") {
      requestAnimationFrame(() => box.current?.focus());
    } else if (event.kind === "set") {
      changeText(() => event.text ?? "");
      if (event.files) setFiles(event.files);
    } else if (event.kind === "insert" && event.text && dictation.state()) {
      changeText((typed) => typed + event.text);
    } else if (event.kind === "insert" && event.text) {
      const start = box.current?.selectionStart ?? text.length;
      const end = box.current?.selectionEnd ?? start;
      edit(`${text.slice(0, start)}${event.text}${text.slice(end)}`, start + event.text.length);
    }
  });
  useEngineEvent("turn", (event) => {
    if (event.chatId === chatId && event.stage === "ended") drafting.current = null;
  });

  // The words go into the message as they come, so nothing is lost if the page is left.
  const said = dictating?.text ?? "";
  useEffect(() => {
    if (said) setText(joinWords(before.current, said));
  }, [said]);
  useEffect(() => () => dictation.cancel(), []);

  const endDictation = async (ending: Promise<string | undefined>, isSent = false) => {
    const words = await ending;
    if (words === undefined) return;
    if (!words) {
      toast("Nothing was heard. Check that the right microphone is on, and try again.");
      return;
    }
    const all = joinWords(before.current, words);
    if (isSent) await submit(all, files);
    else edit(all);
  };
  const dictate = async () => {
    player.stop();
    before.current = text;
    try {
      await dictation.start(chatId, () => void endDictation(dictation.stop()));
    } catch (error) {
      const words = microphoneWords(error);
      if (words) toast(words);
      else showError(error);
    }
  };
  const isDictating = dictating !== null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only while the person speaks
  useEffect(() => {
    if (!isDictating) return;
    const leave = () => {
      if (document.visibilityState === "hidden") void endDictation(dictation.stop());
    };
    document.addEventListener("visibilitychange", leave);
    return () => document.removeEventListener("visibilitychange", leave);
  }, [isDictating]);

  const canSend = (text.trim().length > 0 || files.length > 0) && !isSending;
  const isExpanded = text.length > 0 || (isFocused && !isDrafting);
  useSmoothBox(composer);
  return (
    <PartSlot part="chat.box" className="pointer-events-none">
      <section
        aria-label="Write a message"
        className="inn-chat-box pointer-events-none px-3 pt-10 pb-[max(0.75rem,var(--inn-safe-bottom))] bg-gradient-to-t from-bg from-55% via-bg/85 via-80% to-transparent md:px-6"
        onDrop={onDrop}
        onDragOver={(event) => event.preventDefault()}
      >
        <div className="pointer-events-auto relative mx-auto w-full max-w-[min(100%,var(--inn-chat-width))]">
          {isWide && <Glance className="absolute right-1 bottom-full mb-1" />}
          {isMenuOpen && trigger && (
            <TriggerMenu
              id={listId}
              title={
                trigger.kind === "/"
                  ? "Commands"
                  : trigger.kind === "#"
                    ? "Saved texts"
                    : "Who speaks next"
              }
              options={options}
              active={current}
              onPick={pick}
            />
          )}
          {showAboveBox && (
            <div className="mb-2 max-h-40 overflow-y-auto empty:hidden">
              <PartSlot part="chat.aboveBox" />
              <AddonButtons place="composer.above" chatId={chatId} />
            </div>
          )}
          {!isWide && <AddonStripInStory />}
          {above}
          {hasGroup && (
            <fieldset className="inn-scroll-x mb-2 flex items-center gap-1.5">
              <legend className="sr-only">Let someone speak now</legend>
              <span className="shrink-0 pr-0.5 text-xs font-medium text-muted" aria-hidden>
                Speak next
              </span>
              {speakers.map((member) => (
                <SpeakerButton
                  key={member.id}
                  member={member}
                  isDisabled={isBusy || isSending}
                  onPick={() => void send(member.id)}
                />
              ))}
            </fieldset>
          )}
          {files.length > 0 && seesPictures === false && (
            <p role="alert" className="mb-2 px-1 text-label text-danger">
              The AI model in this story can't see pictures. Choose another model, or remove them.
            </p>
          )}
          <Glass
            plain="border border-line-soft bg-card shadow-[var(--shadow-composer)]"
            ref={composer}
            data-busy={isBusy || undefined}
            data-expanded={isExpanded || undefined}
            className="inn-composer inn-round rounded-box"
          >
            {isDrafting && (
              <div
                role="status"
                className="flex items-center gap-2.5 px-4 pt-2.5 font-sans text-xs font-medium"
              >
                <InkDots />
                <span className="inn-shimmer">Writing as {me?.name ?? "you"}…</span>
              </div>
            )}
            {(files.length > 0 || uploading > 0) && (
              <div className="flex flex-wrap gap-2 px-3.5 pt-3.5">
                {files.map((file) => (
                  <Thumb
                    key={file.hash}
                    hash={file.hash}
                    onRemove={() => setFiles((all) => all.filter((one) => one.hash !== file.hash))}
                  />
                ))}
                {uploading > 0 && (
                  <div
                    className="size-14 motion-safe:animate-pulse rounded-control bg-accent"
                    role="status"
                    aria-label="Adding picture"
                  />
                )}
              </div>
            )}
            {dictating && (
              <DictationPanel
                dictating={dictating}
                text={text}
                canSend={!isBusy && !isSending}
                onStop={() => void endDictation(dictation.stop())}
                onSend={() => {
                  if (meta.own.readReplies ?? settings?.readReplies) player.unlock();
                  void endDictation(dictation.stop(), true);
                }}
                onRetry={() => void endDictation(dictation.retry())}
                onKeep={() => {
                  dictation.cancel();
                  edit(text);
                }}
                onDiscard={() => {
                  dictation.cancel();
                  edit(before.current);
                }}
              />
            )}
            <div
              hidden={isDictating}
              className={cx(
                "grid grid-cols-[auto_minmax(0,1fr)_auto] gap-0.5",
                isExpanded ? "items-end gap-y-1 p-3 touch:p-3.5" : "items-center p-2",
              )}
            >
              <div
                data-slides
                className={cx("flex items-end gap-0.5", isExpanded && "col-start-1 row-start-2")}
              >
                <Menu
                  align="start"
                  items={[
                    { label: "Add picture", icon: <ImagePlus />, onSelect: attach },
                    {
                      label: "Write as me",
                      icon: <PenLine />,
                      hint: "The AI drafts your next message for you to edit",
                      isDisabled: isBusy,
                      onSelect: () => void writeAsMe(),
                    },
                  ]}
                >
                  <IconButton label="Add" size="sm">
                    <Plus />
                  </IconButton>
                </Menu>
                <Menu
                  align="start"
                  items={[
                    {
                      label: "No persona",
                      isChecked: !me?.personaId,
                      onSelect: () =>
                        void attempt(() => ask("cast.setPersona", { chatId, personaId: null })),
                    },
                    ...(personas.data ?? []).map((persona) => ({
                      label: persona.name,
                      isChecked: me?.personaId === persona.id,
                      onSelect: () =>
                        void attempt(() =>
                          ask("cast.setPersona", { chatId, personaId: persona.id }),
                        ),
                    })),
                    "line",
                    {
                      label: "New persona…",
                      icon: <Plus />,
                      onSelect: () => setNewPersona(true),
                    },
                  ]}
                >
                  <button
                    type="button"
                    aria-label={`Writing as ${me?.name ?? "you"}. Change persona`}
                    title={`Writing as ${me?.name ?? "you"}`}
                    className="relative inline-flex size-9 shrink-0 items-center justify-center rounded-full transition-[background-color,transform] before:absolute before:-inset-0.5 before:content-[''] hover:bg-accent/80 active:scale-95 pointer-fine:size-8 touch:size-10"
                  >
                    <Avatar
                      name={me?.name ?? "You"}
                      hash={me?.avatarHash}
                      className="size-6.5 text-tiny pointer-fine:size-6"
                    />
                  </button>
                </Menu>
              </div>
              <div
                ref={scroller}
                data-slides
                className={cx(
                  "max-h-52 min-h-9 min-w-0 overflow-y-auto overscroll-contain pointer-fine:min-h-8 touch:min-h-10",
                  isExpanded ? "col-span-3 row-start-1 px-1.5 pt-1" : "grid content-center",
                )}
              >
                <div className="inn-grow" data-value={text}>
                  <textarea
                    ref={box}
                    rows={1}
                    value={text}
                    aria-label="Your message"
                    placeholder={isWide ? "Write your move…" : "Write…"}
                    aria-autocomplete="list"
                    aria-controls={isMenuOpen ? listId : undefined}
                    aria-activedescendant={isMenuOpen ? `${listId}-${current}` : undefined}
                    enterKeyHint={isWide ? "send" : "enter"}
                    className="block w-full resize-none overflow-hidden bg-transparent text-text outline-none placeholder:text-muted"
                    onFocus={() => setFocused(true)}
                    onChange={(event) => {
                      setText(event.target.value);
                      setCaret(event.target.selectionStart);
                      setClosedAt(undefined);
                      setActive(0);
                    }}
                    onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
                    onKeyDown={onKeyDown}
                    onPaste={onPaste}
                  />
                </div>
              </div>
              <div
                data-slides
                className={cx("flex items-end gap-0.5", isExpanded && "col-start-3 row-start-2")}
              >
                {gauge}
                {settings?.dictationModel && (
                  <IconButton
                    label="Dictate"
                    size="sm"
                    disabled={isDrafting || isSending}
                    onClick={() => void dictate()}
                  >
                    <Mic />
                  </IconButton>
                )}
                {(settings?.talkSpeechModel ?? settings?.speechModel) && (
                  <IconButton
                    label="Voice mode"
                    size="sm"
                    disabled={isBusy || isDrafting || isSending}
                    onClick={() => go("story", chatId, "voice")}
                  >
                    <AudioLines />
                  </IconButton>
                )}
                <button
                  type="button"
                  aria-label={isBusy ? "Stop" : "Send"}
                  title={isBusy ? "Stop" : "Send"}
                  disabled={!isBusy && !canSend}
                  onMouseDown={(event) => isHandheld() && event.preventDefault()}
                  onClick={() =>
                    isBusy ? void attempt(() => ask("turn.stop", { chatId })) : void send()
                  }
                  className={cx(
                    "relative inline-flex size-9 shrink-0 items-center justify-center rounded-full transition-[background-color,color,opacity,transform] active:scale-90 disabled:opacity-35 disabled:active:scale-100 pointer-fine:size-8 touch:size-10",
                    isBusy
                      ? "bg-accent text-text hover:brightness-110"
                      : "bg-primary text-on-primary shadow-[inset_0_1px_0_oklch(1_0_0/0.18)]",
                  )}
                >
                  <ArrowUp
                    className={cx(
                      "absolute size-4 transition-[opacity,scale,rotate] duration-(--inn-time-pop) ease-spring motion-reduce:transition-none",
                      isBusy && "scale-0 rotate-90 opacity-0",
                    )}
                    aria-hidden
                  />
                  <Square
                    className={cx(
                      "absolute size-3.5 fill-current transition-[opacity,scale,rotate] duration-(--inn-time-pop) ease-spring motion-reduce:transition-none",
                      !isBusy && "scale-0 -rotate-90 opacity-0",
                    )}
                    aria-hidden
                  />
                </button>
              </div>
            </div>
          </Glass>
        </div>
      </section>
      <PersonaSheet
        isOpen={isNewPersona}
        onClose={() => setNewPersona(false)}
        onMade={(personaId) => {
          setNewPersona(false);
          void attempt(() => ask("cast.setPersona", { chatId, personaId }));
        }}
      />
    </PartSlot>
  );
}

function SpeakerButton({
  member,
  isDisabled,
  onPick,
}: {
  member: CastMember;
  isDisabled: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={isDisabled}
      onClick={onPick}
      title={`Let ${member.name} speak now`}
      aria-label={`Let ${member.name} speak now`}
      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-button border border-hairline bg-card/80 pr-2.5 pl-1 text-xs font-medium text-text/90 transition-colors hover:border-primary/40 hover:bg-accent disabled:opacity-40"
    >
      <Portrait
        name={member.name}
        hash={member.avatarHash}
        className="w-4.5 rounded-tail touch:rounded-full aspect-square"
        letterClassName="text-tiny"
      />
      <span className="max-w-24 truncate">{member.name}</span>
    </button>
  );
}

function Thumb({ hash, onRemove }: { hash: string; onRemove: () => void }) {
  const url = usePicture(hash);
  return (
    <div className="relative size-14 overflow-hidden rounded-control border border-hairline bg-accent">
      {url && <img src={url} alt="Attachment" className="size-full object-cover" />}
      <button
        type="button"
        aria-label="Remove picture"
        onClick={onRemove}
        className="absolute top-0.5 right-0.5 inline-flex size-5 items-center justify-center rounded-button bg-bg/85 text-text before:absolute before:-inset-2 before:content-['']"
      >
        <X className="size-3" />
      </button>
    </div>
  );
}
