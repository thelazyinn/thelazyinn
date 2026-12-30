import { type CastMember, type StoredMessage, withoutCues } from "@thelazyinn/core";
import { createContext, useContext } from "react";
import type { ErrorAction } from "../../lib/errors";

/** What a message can ask the story to do. The object never changes, so messages needn't redraw. */
export type StoryActions = {
  chatId: string;
  copy: (message: StoredMessage) => void;
  edit: (message: StoredMessage, text: string, resend: boolean) => Promise<boolean>;
  remove: (message: StoredMessage) => void;
  restore: (message: StoredMessage) => void;
  takeBack: () => void;
  peek: (member: CastMember) => void;
  regenerate: (message: StoredMessage, speakerId?: string) => void;
  continueReply: (message: StoredMessage) => void;
  setStart: (message: StoredMessage | null) => void;
  /** Makes a new story of everything up to this message, and opens it. */
  fork: (message: StoredMessage) => void;
  illustrate: (message: StoredMessage) => void;
  pick: (message: StoredMessage, index: number) => void;
  /** A button under an error that needs the screen to do something. */
  fix: (action: ErrorAction, failed?: StoredMessage) => void;
  /** Connects an AI here in the story, and gets the reply that was waiting for it. */
  connect: (failed?: StoredMessage) => void;
  saveAgain: () => void;
};

export const ActionsContext = createContext<StoryActions | undefined>(undefined);

export function useActions(): StoryActions {
  const actions = useContext(ActionsContext);
  if (!actions) throw new Error("Story actions are missing");
  return actions;
}

/** With the tags for sounds, which only the edit box shows. */
export const rawTextOf = (message: StoredMessage): string =>
  message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");

export const textOf = (message: StoredMessage): string =>
  withoutCues(rawTextOf(message), message.status === "streaming");
