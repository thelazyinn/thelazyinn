import type { CastMember, StoredMessage } from "@thelazyinn/core";
import { ArrowUp, ImagePlus, PenLine, Square, Undo2, X } from "lucide-react";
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
import { Avatar } from "../../ui/layout";
import { Menu, useFeedback } from "../../ui/overlays";
import { AddonPlace } from "../addons/AddonPlace";
import { AddonButtons, AddonMenu, useCommandsFromAddons } from "./AddonBits";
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
  onSent: () => void;
};

export function Composer({
  chatId,
  meta,
  turn,
  lastReply,
  seesPictures,
  gauge,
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
    el.style.height = `${Math.min(el.scrollHeight, 224)}px`;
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
    const sent = await attempt(() =>
      ask("turn.send", { chatId, text: words, files: attached, ...(speakerId && { speakerId }) }),
    );
    setSending(false);
    if (sent) {
      setText("");
      setFiles([]);
      onSent();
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
    const now = drafting.current;
    if (event.chatId !== chatId || !now) return;
    now.turnId ??= event.turnId;
    if (now.turnId !== event.turnId) return;
    const next = applyDraftPiece(now.text, event.start, event.piece);
    if (next.result !== "applied") return;
    now.text = next.text;
    setText(`${now.base}${now.base && !now.base.endsWith("\n") ? "\n\n" : ""}${next.text}`);
  });
  useEngineEvent("turn", (event) => {
    if (event.chatId === chatId && event.stage === "ended") drafting.current = null;
  });

  const canSend = (text.trim().length > 0 || files.length > 0) && !isSending;
  return (
    <section
      aria-label="Write a message"
      className="relative shrink-0 border-t border-line bg-bg px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
      onDrop={onDrop}
      onDragOver={(event) => event.preventDefault()}
    >
      <div className="mx-auto w-full max-w-[calc(70ch+4rem)]">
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
        <div className="mb-2 max-h-40 overflow-y-auto empty:hidden">
          <AddonPlace place="composer.above" chatId={chatId} />
          <AddonButtons place="composer.above" chatId={chatId} />
        </div>
        {hasGroup && (
          <fieldset className="mb-2 flex items-center gap-1 overflow-x-auto">
            <legend className="sr-only">Let someone speak now</legend>
            <span className="shrink-0 pr-1 text-xs text-muted" aria-hidden>
              Speak now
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
        {(files.length > 0 || uploading > 0) && (
          <div className="mb-2 flex flex-wrap gap-2">
            {files.map((file) => (
              <Thumb
                key={file.hash}
                hash={file.hash}
                onRemove={() => setFiles((all) => all.filter((one) => one.hash !== file.hash))}
              />
            ))}
            {uploading > 0 && (
              <div
                className="size-16 animate-pulse rounded-xl bg-accent"
                role="status"
                aria-label="Adding picture"
              />
            )}
          </div>
        )}
        {files.length > 0 && seesPictures === false && (
          <p role="alert" className="mb-2 text-sm text-danger">
            The AI model in this story can't see pictures. Choose another model, or take the
            pictures out.
          </p>
        )}
        <div className="flex items-end gap-2 rounded-2xl border border-line bg-card p-2 focus-within:border-primary">
          <textarea
            ref={box}
            rows={1}
            value={text}
            aria-label="Your message"
            placeholder="Write your message…"
            aria-autocomplete="list"
            aria-controls={isMenuOpen ? listId : undefined}
            aria-activedescendant={isMenuOpen ? `${listId}-${current}` : undefined}
            enterKeyHint={isWide ? "send" : "enter"}
            className="max-h-56 min-h-11 flex-1 resize-none bg-transparent px-2 py-2.5 font-reading text-base leading-relaxed outline-none placeholder:text-muted/70"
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
          {isBusy ? (
            <button
              type="button"
              aria-label="Stop"
              title="Stop"
              onClick={() => void attempt(() => ask("turn.stop", { chatId }))}
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl bg-accent text-text hover:brightness-110"
            >
              <Square className="size-4 fill-current" />
            </button>
          ) : (
            <button
              type="button"
              aria-label="Send"
              title="Send"
              disabled={!canSend}
              onClick={() => void send()}
              className={cx(
                "inline-flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary text-on-primary transition",
                !canSend && "opacity-40",
              )}
            >
              <ArrowUp className="size-5" />
            </button>
          )}
        </div>
        <div className="mt-1 flex items-center gap-0.5">
          <IconButton label="Attach pictures" onClick={attach}>
            <ImagePlus />
          </IconButton>
          <IconButton label="Write as me" disabled={isBusy} onClick={() => void writeAsMe()}>
            <PenLine />
          </IconButton>
          <IconButton
            label="Undo my last message"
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
              className="ml-1 inline-flex min-h-11 items-center gap-2 rounded-xl px-2 text-sm text-muted hover:bg-accent hover:text-text md:min-h-9"
            >
              <Avatar name={me?.name ?? "You"} hash={me?.avatarHash} className="size-6 text-xs" />
              <span className="max-w-28 truncate">{me?.name ?? "You"}</span>
            </button>
          </Menu>
          <AddonMenu place="composer.menu" chatId={chatId} />
          <div className="flex-1" />
          {gauge}
        </div>
      </div>
    </section>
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
      className="inline-flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-accent disabled:opacity-40 md:size-9"
    >
      <Avatar name={member.name} hash={member.avatarHash} className="size-8" />
    </button>
  );
}

function Thumb({ hash, onRemove }: { hash: string; onRemove: () => void }) {
  const url = usePicture(hash);
  return (
    <div className="relative size-16 overflow-hidden rounded-xl bg-accent">
      {url && <img src={url} alt="Attachment" className="size-full object-cover" />}
      <button
        type="button"
        aria-label="Remove picture"
        onClick={onRemove}
        className="absolute top-0.5 right-0.5 inline-flex size-6 items-center justify-center rounded-full bg-bg/80 text-text before:absolute before:-inset-3 before:content-['']"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}
