import type { StoredMessage } from "@thelazyinn/core";
import { useEffect, useRef } from "react";
import { platform } from "../../lib/engine";
import { useSettings } from "../../lib/settings";
import { textOf } from "./actions";
import { beatFor } from "./beats";
import { isDraftTurn, type TurnInfo } from "./useStory";

export const canVibrate = (): boolean =>
  platform.haptics !== undefined ||
  (typeof navigator !== "undefined" &&
    typeof navigator.vibrate === "function" &&
    window.matchMedia("(hover: none)").matches);

function buzz(pattern: number | number[]) {
  if (!canVibrate() || document.hidden) return;
  if (!platform.haptics) {
    navigator.vibrate(pattern);
    return;
  }
  platform.haptics
    .play(typeof pattern === "number" ? [pattern] : pattern)
    .catch((error: unknown) => {
      console.warn("Native haptics failed, using plain vibration", error);
      navigator.vibrate?.(pattern);
    });
}

export function useBuzz(): (pattern: number | number[]) => void {
  const isOn = (useSettings()?.vibration ?? "off") !== "off";
  return (pattern) => {
    if (isOn) buzz(pattern);
  };
}

const ALREADY_THERE = 80;

/** Beats in step with the words as they appear on screen, so it lands with the blur. */
export function useRevealHaptics(shownText: string, isLive: boolean): void {
  const isOn = useSettings()?.vibration === "organic";
  const state = useRef<{ length: number; step: number; until: number; weight: number }>(null);

  useEffect(() => {
    state.current ??= {
      length: shownText.length > ALREADY_THERE ? shownText.length : 0,
      step: 0,
      until: 0,
      weight: 0,
    };
    const now = performance.now();
    const current = state.current;
    if (!isOn || !isLive || shownText.length <= current.length) {
      current.length = shownText.length;
      return;
    }
    const beat = beatFor(shownText.slice(current.length), current.step);
    current.length = shownText.length;
    if (!beat || (now < current.until && beat.weight <= current.weight)) return;
    buzz(beat.pattern);
    current.step += 1;
    current.weight = beat.weight;
    current.until = now + beat.pattern.reduce((sum, ms) => sum + ms, 0) + beat.rest;
  }, [isOn, isLive, shownText]);
}

const HEARTBEAT = [6, 130, 3];
const STARTED = 8;
const FINISHED = 14;

/**
 * Organic: a quiet heartbeat while the AI thinks (the words bring their own beats).
 * Subtle: one tick when the reply starts and one tap when it's done.
 */
export function useReplyHaptics(messages: StoredMessage[], turn: TurnInfo | null): void {
  const mode = useSettings()?.vibration ?? "off";
  const reply = messages.find((message) => message.status === "streaming");
  const replyId = reply?.id;
  const length = reply ? textOf(reply).length : 0;
  const isThinking =
    turn !== null &&
    !isDraftTurn(turn) &&
    turn.stage !== "addons" &&
    turn.stage !== "saving" &&
    length === 0;

  useEffect(() => {
    if (mode !== "organic" || !isThinking) return;
    const timer = setInterval(() => buzz(HEARTBEAT), 2200);
    return () => clearInterval(timer);
  }, [mode, isThinking]);

  const writing = useRef<{ id: string; from: number; hasStarted: boolean }>(null);
  useEffect(() => {
    const last = writing.current;
    if (last && last.id !== replyId) {
      const ended = messages.find((message) => message.id === last.id);
      if (mode === "subtle" && last.hasStarted && ended?.status === "complete") buzz(FINISHED);
      writing.current = null;
    }
    if (!replyId) return;
    writing.current ??= {
      id: replyId,
      from: length > ALREADY_THERE ? length : 0,
      hasStarted: false,
    };
    if (writing.current.hasStarted || length <= writing.current.from) return;
    writing.current.hasStarted = true;
    if (mode === "subtle") buzz(STARTED);
  }, [messages, mode, replyId, length]);
}
