import type { CastMember, StoredMessage } from "@thelazyinn/core";
import { ArrowUp, ChevronDown, ImagePlus, PenLine, Square, Undo2, X } from "lucide-react";
import {
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ask, platform, useEngineEvent, useIsWide, usePicture, useQuery } from "../../lib/engine";
import { cx, IconButton } from "../../ui/controls";
import { Avatar, Portrait } from "../../ui/layout";
import { Menu, useFeedback } from "../../ui/overlays";
import { PartSlot } from "../addons/AddonDraw";
import { AddonButtons, AddonTray, useCommandsFromAddons } from "./AddonBits";
import { type CommandContext, listCommands } from "./commands";
import { applyDraftPiece } from "./streaming";
import { TriggerMenu, type TriggerOption } from "./TriggerMenu";
import { applyTrigger, findTrigger, matchQuery, parseCommand } from "./triggers";
import { type DraftFile, useDraft } from "./useDraft";
import type { StoryMeta, TurnInfo } from "./useStory";

export type ComposerProps = {
  chatId: string;
  meta: StoryMeta;
  turn: TurnInfo | null;
  lastReply: StoredMessage | undefined;
  seesPictures: boolean | null;
  gauge: ReactNode;
  showAboveBox?: boolean;
  onSent: () => void;
};

export function Composer({
  chatId,
  meta,
  turn,
  lastReply,
  seesPictures,
  gauge,
  showAboveBox = true,
  onSent,
}: ComposerProps) {
  const { attempt, toast } = useFeedback();
  const isWide = useIsWide();
  const listId = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(meta.draft.text);
  const [files, setFiles] = useState<DraftFile[]>(meta.draft.files);
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [closedAt, setClosedAt] = useState<number>();
  const [isSending, setSending] = useState(false);
  const [uploading, setUploading] = useState(0);
  const drafting = useRef<{ turnId?: string; base: string; text: string } | null>(null);
  const isBusy = turn !== null;

  useDraft(chatId, text, files, { saved: meta.draft, isPaused: isSending });
  const texts = useQuery("savedTexts.list", undefined, ["savedTexts"]);
  useCommandsFromAddons();
  const personas = useQuery("personas.list", undefined, ["personas"]);

  const people = meta.cast.filter((member) => member.kind === "ai" && !member.hasLeft);
  const speakers = people.filter((member) => !member.isMuted);
  const hasGroup = people.length > 1;
  const me = meta.cast.find((member) => member.id === meta.activeParticipantId);

  useLayoutEffect(() => {
    void text;
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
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
      setText(event.text ?? "");
      if (event.files) setFiles(event.files);
    } else if (event.kind === "insert" && event.text) {
      const start = box.current?.selectionStart ?? text.length;
      const end = box.current?.selectionEnd ?? start;
      edit(`${text.slice(0, start)}${event.text}${text.slice(end)}`, start + event.text.length);
    }
  });
  useEngineEvent("turn", (event) => {
    if (event.chatId === chatId && event.stage === "ended") drafting.current = null;
  });

  const canSend = (text.trim().length > 0 || files.length > 0) && !isSending;
  return (
    <PartSlot part="chat.box" className="pointer-events-none">
      <section
        aria-label="Write a message"
        className="pointer-events-none px-3 pt-10 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-gradient-to-t from-bg from-55% via-bg/85 via-80% to-transparent md:px-6"
        onDrop={onDrop}
        onDragOver={(event) => event.preventDefault()}
      >
        <div className="pointer-events-auto mx-auto w-full max-w-[min(100%,var(--inn-chat-width))]">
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
            <p role="alert" className="mb-2 px-1 text-[13px] text-danger">
              The AI model in this story can't see pictures. Choose another model, or remove them.
            </p>
          )}
          {/* Unified Floating Hearth Composer */}
          <div className="rounded-2xl border border-line-soft bg-card shadow-[var(--shadow-composer)] transition-[border-color] duration-150 focus-within:border-primary/75">
            {(files.length > 0 || uploading > 0) && (
              <div className="flex flex-wrap gap-2 px-3 pt-3">
                {files.map((file) => (
                  <Thumb
                    key={file.hash}
                    hash={file.hash}
                    onRemove={() => setFiles((all) => all.filter((one) => one.hash !== file.hash))}
                  />
                ))}
                {uploading > 0 && (
                  <div
                    className="size-14 animate-pulse rounded-xl bg-accent"
                    role="status"
                    aria-label="Adding picture"
                  />
                )}
              </div>
            )}
            <textarea
              ref={box}
              rows={1}
              value={text}
              aria-label="Your message"
              placeholder="Write your move…"
              aria-autocomplete="list"
              aria-controls={isMenuOpen ? listId : undefined}
              aria-activedescendant={isMenuOpen ? `${listId}-${current}` : undefined}
              enterKeyHint={isWide ? "send" : "enter"}
              className="block max-h-52 min-h-11 w-full resize-none bg-transparent px-3.5 pt-3 pb-1.5 font-reading text-base leading-relaxed text-text outline-none placeholder:text-muted/60 md:text-[15px]"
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
            <div className="flex items-center gap-0.5 px-2 pb-2">
              <IconButton label="Attach pictures" size="sm" onClick={attach}>
                <ImagePlus />
              </IconButton>
              <IconButton
                label="Write as me"
                size="sm"
                disabled={isBusy}
                onClick={() => void writeAsMe()}
              >
                <PenLine />
              </IconButton>
              <IconButton
                label="Undo my last message"
                size="sm"
                disabled={isBusy}
                onClick={() => void undoLast()}
              >
                <Undo2 />
              </IconButton>
              <Menu
                items={[
                  {
                    label: "No persona",
                    onSelect: () =>
                      void attempt(() => ask("cast.setPersona", { chatId, personaId: null })),
                  },
                  ...(personas.data ?? []).map((persona) => ({
                    label: persona.name,
                    onSelect: () =>
                      void attempt(() => ask("cast.setPersona", { chatId, personaId: persona.id })),
                  })),
                ]}
              >
                <button
                  type="button"
                  aria-label={`Writing as ${me?.name ?? "you"}. Change persona`}
                  title="Change persona"
                  className="ml-0.5 inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-muted transition-colors hover:bg-accent/80 hover:text-text"
                >
                  <Avatar
                    name={me?.name ?? "You"}
                    hash={me?.avatarHash}
                    className="size-5 text-[10px]"
                  />
                  <span className="max-w-24 truncate">{me?.name ?? "You"}</span>
                  <ChevronDown className="size-3 opacity-70" aria-hidden />
                </button>
              </Menu>
              <AddonTray chatId={chatId} />
              <div className="flex-1" />
              {gauge}
              {isBusy ? (
                <button
                  type="button"
                  aria-label="Stop"
                  title="Stop"
                  onClick={() => void attempt(() => ask("turn.stop", { chatId }))}
                  className="ml-1 inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent text-text transition-[background-color,transform] duration-150 hover:brightness-110 active:scale-95 md:size-8"
                >
                  <Square className="size-3.5 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  aria-label="Send"
                  title="Send"
                  disabled={!canSend}
                  onClick={() => void send()}
                  className={cx(
                    "ml-1 inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary text-on-primary shadow-[inset_0_1px_0_oklch(1_0_0/0.18)] transition-[opacity,transform] duration-150 active:scale-95 md:size-8",
                    !canSend && "opacity-35 active:scale-100",
                  )}
                >
                  <ArrowUp className="size-4" />
                </button>
              )}
            </div>
          </div>
        </div>
      </section>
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
      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-hairline bg-card/80 pr-2.5 pl-1 text-xs font-medium text-text/90 transition-colors hover:border-primary/40 hover:bg-accent disabled:opacity-40"
    >
      <Portrait
        name={member.name}
        hash={member.avatarHash}
        className="w-4.5 rounded-full aspect-square"
        letterClassName="text-[10px]"
      />
      <span className="max-w-24 truncate">{member.name}</span>
    </button>
  );
}

function Thumb({ hash, onRemove }: { hash: string; onRemove: () => void }) {
  const url = usePicture(hash);
  return (
    <div className="relative size-14 overflow-hidden rounded-xl border border-hairline bg-accent">
      {url && <img src={url} alt="Attachment" className="size-full object-cover" />}
      <button
        type="button"
        aria-label="Remove picture"
        onClick={onRemove}
        className="absolute top-0.5 right-0.5 inline-flex size-5 items-center justify-center rounded-full bg-bg/85 text-text before:absolute before:-inset-2 before:content-['']"
      >
        <X className="size-3" />
      </button>
    </div>
  );
}
