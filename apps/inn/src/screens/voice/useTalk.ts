import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ask, useEngineEvent } from "../../lib/engine";
import { useSettings } from "../../lib/settings";
import { useFeedback } from "../../ui/overlays";
import { useBuzz } from "../story/haptics";
import { createDictation } from "./dictationStore";
import { openMicrophone } from "./microphone";
import { player as reader } from "./player";
import { createPlayer } from "./playerStore";
import { createTalkSounds, TAPS } from "./talkSounds";
import { createTalk, type Moment, type Talking } from "./talkStore";

function createSession(
  chatId: string,
  live: {
    isHandsFree: boolean;
    showsNarrator: boolean;
    tell: (m: Moment) => void;
    showError: (problem: unknown) => void;
  },
) {
  const dictation = createDictation({
    open: openMicrophone,
    isHidden: () => document.visibilityState === "hidden",
    write: (id, sound, seconds) => ask("talk.write", { chatId: id, sound, seconds }),
  });
  const player = createPlayer({
    open: (options) => new AudioContext(options),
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
    onProblem: (problem) => live.showError(problem),
  });
  return { talk, player, dictation };
}
export type TalkSession = ReturnType<typeof createSession>;

/** One visit to voice mode: the conversation, with its sounds and taps. */
export function useTalk(
  chatId: string,
  onMoment: (moment: Moment) => void,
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
  const live = useRef({ isHandsFree: false, showsNarrator: false, tell, showError });
  live.current = Object.assign(live.current, {
    isHandsFree: settings?.talkSendsItself === true,
    showsNarrator: settings?.talkShowsNarrator === true,
    tell,
    showError,
  });
  const [session] = useState(() => createSession(chatId, live.current));
  const { talk, player } = session;
  const state = useSyncExternalStore(talk.subscribe, talk.state);

  useEngineEvent("turn", ({ chatId: id, speakerId, stage, isDraft }) => {
    if (id === chatId && speakerId && stage !== "ended" && !isDraft) talk.next(speakerId);
  });
  useEffect(() => {
    reader.stop();
    talk.enter();
    const onHide = () => {
      if (document.visibilityState === "hidden") {
        player.pause();
        // The microphone never stays on behind the person's back.
        const { phase } = talk.state();
        if (phase === "listening" || phase === "opening") talk.drop();
      } else player.resume();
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
      sounds.current?.close();
      sounds.current = undefined;
    };
  }, [talk, player]);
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
