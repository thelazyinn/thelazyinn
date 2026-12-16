import type { StoredMessage } from "@thelazyinn/core";
import { useEffect, useRef } from "react";
import { useSettings } from "../../lib/settings";
import { textOf } from "./actions";
import { beatFor } from "./beats";
import { isDraftTurn, type TurnInfo } from "./useStory";

export const canVibrate = (): boolean =>
  typeof navigator !== "undefined" &&
  typeof navigator.vibrate === "function" &&
  window.matchMedia("(hover: none)").matches;

function buzz(pattern: number | number[]) {
  if (!canVibrate() || document.hidden) return;
  navigator.vibrate(pattern);
}

export function useBuzz(): (ms: number) => void {
  const isOn = useSettings()?.haptics ?? false;
  return (ms) => {
    if (isOn) buzz(ms);
  };
}

const ALREADY_THERE = 80;

/** Beats in step with the words as they appear on screen, so it lands with the blur. */
export function useRevealHaptics(shownText: string, isLive: boolean): void {
  const isOn = useSettings()?.haptics ?? false;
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

/** A quiet heartbeat while the AI thinks, until its first words arrive. */
export function useReplyHaptics(messages: StoredMessage[], turn: TurnInfo | null): void {
  const isOn = useSettings()?.haptics ?? false;
  const reply = messages.find((message) => message.status === "streaming");
  const isThinking =
    turn !== null &&
    !isDraftTurn(turn) &&
    turn.stage !== "addons" &&
    turn.stage !== "saving" &&
    (!reply || textOf(reply).length === 0);

  useEffect(() => {
    if (!isOn || !isThinking) return;
    const timer = setInterval(() => buzz(HEARTBEAT), 2200);
    return () => clearInterval(timer);
  }, [isOn, isThinking]);
}
