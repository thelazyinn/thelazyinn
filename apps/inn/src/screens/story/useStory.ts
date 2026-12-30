import type { EngineError, EngineErrorData, StoredMessage, TurnStage } from "@thelazyinn/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { ask, type RequestResult, toError, useEngineEvent } from "../../lib/engine";
import { applyReplyPiece, type ReplyPiece } from "./streaming";

export type Opened = RequestResult<"chats.open">;
export type StoryMeta = Omit<Opened, "messages" | "hasOlder" | "contextStartId">;
export type TurnInfo = {
  turnId: string;
  stage: TurnStage;
  speakerId?: string;
  messageId?: string;
  isDraft?: boolean;
};
export type Outcome = { status: "failed" | "stopped"; error?: EngineErrorData; messageId?: string };
/** A turn that writes into the message box: nobody from the cast speaks and no message is made. */
export const isDraftTurn = (turn: TurnInfo | null): boolean => turn?.isDraft === true;
type Page = { messages: StoredMessage[]; hasOlder: boolean; contextStartId: string | null };

export type SendingMessage = {
  turnId: string;
  text: string;
  files: { hash: string; mimeType: string }[];
  participantId: string | null;
};
const PAGE = 50;
const RETRY_AFTER = 500;

/** One open story: its details, its messages kept in step while a reply arrives, and the turn. */
export function useStory(chatId: string) {
  const [meta, setMeta] = useState<StoryMeta>();
  const [error, setError] = useState<EngineError>();
  const [page, setPage] = useState<Page>({ messages: [], hasOlder: false, contextStartId: null });
  const [turn, setTurn] = useState<TurnInfo | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [sending, setSending] = useState<SendingMessage | null>(null);
  const live = useRef({
    messages: [] as StoredMessage[],
    pending: [] as ReplyPiece[],
    run: 0,
    isWaiting: false,
    timer: undefined as ReturnType<typeof setTimeout> | undefined,
    isSaved: false,
  });

  const show = useCallback((next: Page) => {
    live.current.messages = next.messages;
    setPage(next);
    if (live.current.isSaved) {
      live.current.isSaved = false;
      setSending(null);
    }
  }, []);

  const sync = useCallback(async () => {
    const state = live.current;
    state.run += 1;
    const mine = state.run;
    state.isWaiting = true;
    clearTimeout(state.timer);
    try {
      const next = await ask("messages.page", {
        chatId,
        limit: Math.max(PAGE, state.messages.length),
      });
      if (mine !== state.run) return;
      let messages = next.messages;
      const unfit: ReplyPiece[] = [];
      for (const piece of state.pending.splice(0)) {
        const applied = applyReplyPiece(messages, piece);
        messages = applied.messages;
        if (applied.result === "gap" || applied.result === "missing") unfit.push(piece);
      }
      state.pending = unfit;
      state.isWaiting = unfit.length > 0;
      show({ ...next, messages });
      if (unfit.length > 0) state.timer = setTimeout(() => void sync(), RETRY_AFTER);
    } catch (problem) {
      if (mine !== state.run) return;
      state.isWaiting = false;
      state.isSaved = false;
      setSending(null);
      setError(toError(problem));
    }
  }, [chatId, show]);

  const refreshMeta = useCallback(async () => {
    try {
      const {
        messages: _m,
        hasOlder: _o,
        contextStartId: _c,
        ...rest
      } = await ask("chats.open", {
        id: chatId,
      });
      setMeta(rest);
    } catch (problem) {
      setError(toError(problem));
    }
  }, [chatId]);

  useEffect(() => {
    let isWanted = true;
    ask("chats.open", { id: chatId }).then(
      ({ messages, hasOlder, contextStartId, ...rest }) => {
        if (!isWanted) return;
        setMeta(rest);
        setTurn(rest.turn);
        show({ messages, hasOlder, contextStartId });
      },
      (problem) => isWanted && setError(toError(problem)),
    );
    const state = live.current;
    return () => {
      isWanted = false;
      state.run += 1;
      clearTimeout(state.timer);
    };
  }, [chatId, show]);

  const isMine = (ids: string[]) => ids.length === 0 || ids.includes(chatId);
  useEngineEvent("changed", ({ what, ids }) => {
    if (!isMine(ids)) return;
    if (what === "messages") void sync();
    else if (what === "chats" || what === "cast" || what === "notes") void refreshMeta();
  });

  useEngineEvent("reply", (piece) => {
    if (piece.chatId !== chatId) return;
    const state = live.current;
    if (state.isWaiting) {
      state.pending.push(piece);
      return;
    }
    const applied = applyReplyPiece(state.messages, piece);
    if (applied.result === "applied") {
      show({ ...page, messages: applied.messages });
    } else if (applied.result !== "stale") {
      state.pending.push(piece);
      void sync();
    }
  });

  useEngineEvent("sending", (event) => {
    if (event.chatId !== chatId) return;
    if (event.status === "done") {
      // It stays until the saved message is on the page, or the story would jump back and forth.
      live.current.isSaved = true;
      void sync();
      return;
    }
    live.current.isSaved = false;
    setSending({
      turnId: event.turnId,
      text: event.text,
      files: event.files,
      participantId: event.participantId,
    });
  });

  useEngineEvent("turn", (event) => {
    if (event.chatId !== chatId) return;
    if (event.stage === "ended") {
      setTurn(null);
      setOutcome(
        event.status === "failed" || event.status === "stopped"
          ? { status: event.status, error: event.error, messageId: event.messageId }
          : null,
      );
      void sync();
      void refreshMeta();
      return;
    }
    setOutcome(null);
    setTurn((old) => ({
      turnId: event.turnId,
      stage: event.stage,
      speakerId: event.speakerId ?? old?.speakerId,
      messageId: event.messageId ?? old?.messageId,
      isDraft: event.isDraft,
    }));
  });

  const loadOlder = useCallback(async () => {
    const first = live.current.messages[0];
    if (!first) return;
    const older = await ask("messages.page", { chatId, before: first.id, limit: PAGE });
    show({
      messages: [...older.messages, ...live.current.messages],
      hasOlder: older.hasOlder,
      contextStartId: older.contextStartId,
    });
  }, [chatId, show]);

  return {
    meta,
    error,
    ...page,
    turn,
    outcome,
    sending,
    clearOutcome: useCallback(() => setOutcome(null), []),
    sync,
    refreshMeta,
    loadOlder,
  };
}
