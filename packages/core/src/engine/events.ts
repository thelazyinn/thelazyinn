import type { EngineErrorData } from "./errors.js";

export type TurnStage =
  | "choosingSpeaker"
  | "preparing"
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
  | "usage";

export type EngineEvents = {
  turn: {
    chatId: string;
    turnId: string;
    stage: TurnStage;
    speakerId?: string;
    messageId?: string;
    /** With `ended`: how it went. */
    status?: "complete" | "stopped" | "failed";
    error?: EngineErrorData;
    costUsd?: number | null;
  };
  /** A new piece of an arriving reply. Text pieces say where they start; tools come whole. */
  reply: {
    chatId: string;
    messageId: string;
    part: number;
    kind: "text" | "thinking" | "tool";
    start: number;
    piece: string;
  };
  /** "Write as me", on its way to the message box. */
  draft: { chatId: string; turnId: string; start: number; piece: string };
  changed: { what: Changed; ids: string[] };
  notice: { chatId?: string; addonId?: string; code: string; details?: Record<string, string> };
  /** Something an addon asks of the screen. Always show its name with it. */
  addon: { addonId: string; name: string } & (
    | { kind: "refresh" }
    | { kind: "toast"; text: string }
    | { kind: "openPanel"; panelId: string }
    | { kind: "panelMessage"; data: unknown }
    /** Answer with `addons.answer`. */
    | { kind: "keep"; askId: string; what: "preset" | "lorebook"; itemName: string }
  );
  progress: { taskId: string; done: number; total: number };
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
}
