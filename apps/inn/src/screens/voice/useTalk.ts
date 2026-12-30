import type { StoredMessage, TalkCue } from "@thelazyinn/core";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ask, platform, useEngineEvent } from "../../lib/engine";
import { useSettings } from "../../lib/settings";
import { openSpeaker } from "../../lib/speaker";
import { useFeedback } from "../../ui/overlays";
import { useBuzz } from "../story/haptics";
import { createDictation } from "./dictationStore";
import { createHeldScene } from "./heldScene";
import { openMicrophone } from "./microphone";
import { FRAME_RATE } from "./pace";
import { player as reader } from "./player";
import { createPlayer } from "./playerStore";
import { createScape } from "./scapePlayer";
import { createTalkSounds, TAPS } from "./talkSounds";
import { createTalk, type Moment, type Talking } from "./talkStore";
import { useCues } from "./useSoundscape";

function createSession(
  chatId: string,
  live: {
    isHandsFree: boolean;
    showsNarrator: boolean;
    tell: (m: Moment) => void;
    playCue: (cue: TalkCue) => void;
    showError: (problem: unknown) => void;
  },
  known: readonly string[],
) {
  const dictation = createDictation({
    open: openMicrophone,
    isHidden: () => document.visibilityState === "hidden",
    write: (id, sound, seconds) => ask("talk.write", { chatId: id, sound, seconds }),
  });
  const scene = createHeldScene(known);
  const player = createPlayer({
    open: openSpeaker,
    onError: (error) => talk.failed(error),
  });
  const talk = createTalk({
    chatId,
    dictation,
    player,
    say: (text) => ask("talk.say", { chatId, text }),
    cut: (heard) => ask("talk.cut", { chatId, ...heard }),
    isHandsFree: () => live.isHandsFree,
    showsNarrator: () => live.showsNarrator,
    onMoment: (moment) => live.tell(moment),
    onCue: (cue) => live.playCue(cue),
    onAnswer: (stage) => scene[stage](),
    onReplyHeard: (messageId) => scene.heard(messageId),
    onProblem: (problem) => live.showError(problem),
  });
  const scape = createScape({
    open: openSpeaker,
    load: (id) => ask("sounds.file", { id }),
  });
  return { talk, player, dictation, scape, scene };
}
export type TalkSession = ReturnType<typeof createSession>;

/** One visit to voice mode: the conversation, with its sounds and taps. */
export function useTalk(
  chatId: string,
  onMoment: (moment: Moment) => void,
  messages: readonly StoredMessage[],
): { session: TalkSession; state: Talking } {
  const settings = useSettings();
  const buzz = useBuzz();
  const { showError } = useFeedback();
  const sounds = useRef<ReturnType<typeof createTalkSounds>>(undefined);
  const tell = (moment: Moment) => {
    buzz(TAPS[moment]);
    if (settings?.talkSounds) {
      sounds.current ??= createTalkSounds();
      sounds.current.play(moment);
    }
    onMoment(moment);
  };
  const live = useRef({
    isHandsFree: false,
    showsNarrator: false,
    tell,
    playCue: (_: TalkCue) => {},
    showError,
  });
  live.current = Object.assign(live.current, {
    isHandsFree: settings?.talkSendsItself === true,
    showsNarrator: settings?.talkShowsNarrator === true,
    tell,
    showError,
  });
  const [session] = useState(() =>
    createSession(
      chatId,
      live.current,
      messages.flatMap((one) => (one.status === "streaming" ? [] : [one.id])),
    ),
  );
  const { talk, player, scape } = session;
  live.current.playCue = useCues(
    scape,
    useCallback(() => talk.state().phase === "speaking" || talk.state().phase === "idle", [talk]),
  );
  const state = useSyncExternalStore(talk.subscribe, talk.state);

  useEngineEvent("turn", ({ chatId: id, speakerId, stage, isDraft }) => {
    if (id === chatId && speakerId && stage !== "ended" && !isDraft) talk.next(speakerId);
  });
  useEffect(() => {
    reader.stop();
    talk.enter();
    scape.enter();
    const onHide = () => {
      if (document.visibilityState === "hidden") {
        player.pause();
        scape.pause();
        // The microphone never stays on behind the person's back.
        const { phase } = talk.state();
        if (phase === "listening" || phase === "opening") talk.drop();
      } else {
        player.resume();
        scape.resume();
      }
    };
    document.addEventListener("visibilitychange", onHide);
    // An answer that is ready while the app is hidden waits for the person to come back.
    const release = player.subscribe(() => {
      if (document.visibilityState === "hidden") player.pause();
    });
    return () => {
      release();
      document.removeEventListener("visibilitychange", onHide);
      talk.close();
      scape.close();
      sounds.current?.close();
      sounds.current = undefined;
    };
  }, [talk, player, scape]);
  return { session, state };
}

/** Keeps the screen on, since nobody touches it during a conversation. */
export function useStayAwake() {
  useEffect(() => {
    let lock: WakeLockSentinel | undefined;
    let isOver = false;
    const hold = () => {
      if (document.visibilityState !== "visible") return;
      navigator.wakeLock?.request("screen").then(
        (next) => {
          if (isOver) void next.release();
          else lock = next;
        },
        () => undefined,
      );
    };
    hold();
    document.addEventListener("visibilitychange", hold);
    return () => {
      isOver = true;
      document.removeEventListener("visibilitychange", hold);
      void lock?.release();
    };
  }, []);
}

/** A slower screen for a long talk. On a phone every frame of the whole screen costs battery. */
export function useCalmScreen() {
  useEffect(() => {
    const limit = (rate: number | null) =>
      platform.limitFrameRate?.(rate).catch((error: unknown) => {
        console.warn("The screen's frame rate can't be changed", error);
      });
    void limit(FRAME_RATE);
    return () => void limit(null);
  }, []);
}
