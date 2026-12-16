import type { StoredMessage } from "@thelazyinn/core";
import { useEffect, useRef } from "react";
import { useSettings } from "../../lib/settings";
import { textOf } from "./actions";
import { isDraftTurn, type TurnInfo } from "./useStory";

export const canVibrate = (): boolean =>
  typeof navigator !== "undefined" &&
  typeof navigator.vibrate === "function" &&
  window.matchMedia("(hover: none)").matches;

function buzz(ms: number) {
  if (!canVibrate() || document.hidden) return;
  navigator.vibrate(ms);
}

export function useBuzz(): (ms: number) => void {
  const isOn = useSettings()?.haptics ?? false;
  return (ms) => {
    if (isOn) buzz(ms);
  };
}

const CHARS_PER_TICK = 18;
const MIN_GAP = 90;

/** A slow pulse while the AI thinks, then ticks that speed up and slow down with its writing. */
export function useReplyHaptics(messages: StoredMessage[], turn: TurnInfo | null): void {
  const isOn = useSettings()?.haptics ?? false;
  const reply = messages.find((message) => message.status === "streaming");
  const length = reply ? textOf(reply).length : 0;
  const isWorking =
    turn !== null && !isDraftTurn(turn) && turn.stage !== "addons" && turn.stage !== "saving";
  const isThinking = isWorking && length === 0;
  const replyId = reply?.id;
  const last = useRef({ id: replyId, length, at: 0, wasWorking: false });

  useEffect(() => {
    if (!isOn || !isThinking) return;
    const timer = setInterval(() => buzz(4), 1100);
    return () => clearInterval(timer);
  }, [isOn, isThinking]);

  useEffect(() => {
    const state = last.current;
    // Words that were already there, such as a reply being continued, aren't new writing.
    if (state.id !== replyId || !isOn) {
      state.id = replyId;
      state.length = length;
      return;
    }
    const grown = length - state.length;
    if (grown < 0) state.length = length;
    if (!isOn || grown < CHARS_PER_TICK) return;
    const now = performance.now();
    if (now - state.at < MIN_GAP) return;
    state.length = length;
    state.at = now;
    buzz(Math.min(14, 5 + Math.round(grown / 12)));
  }, [isOn, length, replyId]);

  useEffect(() => {
    if (isOn && last.current.wasWorking && !isWorking) buzz(16);
    last.current.wasWorking = isWorking;
  }, [isOn, isWorking]);
}
