import type { By, Part } from "@thelazyinn/sdk";
import type { Status } from "knapsync";
import type { EngineErrorData } from "./errors.js";

export type TurnStage =
  | "choosingSpeaker"
  | "preparing"
  /** The story no longer fits, and the reply waits until its oldest part is remembered. */
  | "remembering"
  | "waiting"
  | "writing"
  | "saving"
  | "addons"
  | "ended";

export type Changed =
  | "settings"
  | "chats"
  | "folders"
  | "messages"
  | "cast"
  | "notes"
  | "characters"
  | "personas"
  | "presets"
  | "lorebooks"
  | "themes"
  | "savedTexts"
  | "connections"
  | "models"
  | "addons"
  | "usage"
  | "pictures"
  | "voices"
  | "sounds"
  | "memory";

export type EngineEvents = {
  turn: {
    chatId: string;
    turnId: string;
    stage: TurnStage;
    speakerId?: string;
    messageId?: string;
    /** This turn writes into the message box and makes no message. */
    isDraft?: boolean;
    /** With `ended`: how it went. */
    status?: "complete" | "stopped" | "failed";
    error?: EngineErrorData;
    costUsd?: number | null;
    by?: By;
  };
  /** Items another device changed have just been written here, as `kind:id`. */
  arrived: { items: string[] };
  /** A new piece of an arriving reply. Text pieces say where they start; tools come whole. */
  reply: {
    chatId: string;
    messageId: string;
    part: number;
    kind: "text" | "thinking" | "tool";
    start: number;
    piece: string;
    replace?: boolean;
  };
  /** "Write as me", on its way to the message box. */
  draft: { chatId: string; turnId: string; start: number; piece: string };
  /** A user message waiting on `change.message` before being saved. */
  sending: {
    chatId: string;
    turnId: string;
    status: "started" | "done";
    text: string;
    files: { hash: string; mimeType: string }[];
    participantId: string | null;
  };
  /** Changes to the message box requested by an addon or undo. */
  composer: {
    chatId: string;
    kind: "set" | "insert" | "focus";
    text?: string;
    files?: { hash: string; mimeType: string }[];
  };
  /** Screen actions requested by an addon (`scrollTo`, `openDrawer`). */
  ui:
    | { chatId: string; kind: "scrollTo"; messageId: string }
    | { chatId: string; kind: "readAloud"; messageId: string }
    | { chatId: string; kind: "openDrawer"; tab: "story" | "addons" };
  /** Progress of one picture. A moment names its story and message; a portrait its subject. */
  "picture.stage": {
    jobId: string;
    chatId: string | null;
    messageId: string | null;
    characterId: string | null;
    personaId: string | null;
    stage: "writing" | "painting" | "saving" | "done" | "failed";
  };
  /** `isFromSync` marks what another device already dealt with. */
  changed: { what: Changed; ids: string[]; by?: By; isFromSync?: boolean };
  notice: { chatId?: string; addonId?: string; code: string; details?: Record<string, string> };
  /** Something an addon asks of the screen. Always show its name with it. */
  addon: { addonId: string; name: string } & (
    | { kind: "refresh"; part?: Part }
    | { kind: "toast"; text: string }
    | { kind: "windows" }
    | { kind: "frameMessage"; frameId: string; copy?: string; data: unknown }
    | { kind: "frameEvent"; event: string; data: unknown }
    /** Answer with `addons.answer`. */
    | { kind: "keep"; askId: string; what: "preset" | "lorebook"; itemName: string }
  );
  progress: { taskId: string; done: number; total: number };
  sync: Status;
  released: { reason: "takenOver" | "closed" };
};

type Listener = (data: never) => void;

export class Events {
  private readonly listeners = new Map<string, Set<Listener>>();

  on<K extends keyof EngineEvents>(name: K, listener: (data: EngineEvents[K]) => void) {
    const set = this.listeners.get(name) ?? new Set<Listener>();
    this.listeners.set(name, set);
    set.add(listener as Listener);
    return () => {
      set.delete(listener as Listener);
    };
  }

  emit<K extends keyof EngineEvents>(name: K, data: EngineEvents[K]): void {
    for (const listener of this.listeners.get(name) ?? []) {
      (listener as (data: EngineEvents[K]) => void)(data);
    }
  }

  changed(what: Changed, ...ids: string[]): void {
    this.emit("changed", { what, ids });
  }

  changedBy(what: Changed, by: By, ...ids: string[]): void {
    this.emit("changed", { what, ids, by });
  }
}
