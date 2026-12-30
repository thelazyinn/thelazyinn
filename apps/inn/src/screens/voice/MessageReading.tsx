import type { CastMember, StoredMessage } from "@thelazyinn/core";
import { Pause, Play, X } from "lucide-react";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { toError } from "../../lib/engine";
import { describeError } from "../../lib/errors";
import { useSettings } from "../../lib/settings";
import { cx, IconButton } from "../../ui/controls";
import { Glass } from "../../ui/glass";
import { Portrait } from "../../ui/layout";
import { settle, Unfold } from "../../ui/motion";
import { useFeedback } from "../../ui/overlays";
import { glide } from "../../ui/timing";
import { type Bands, bandsOf } from "./bands";
import { onReadingProblem, player, readAloud, useReading } from "./player";
import type { Reading } from "./playerStore";
import { VoiceGlow, VoiceWave } from "./VoiceWave";

/** Whether the controls inside the message can be seen, so the small ones know when to appear. */
let isInSight = false;
const watchers = new Set<() => void>();
const tellInSight = (next: boolean) => {
  if (isInSight === next) return;
  isInSight = next;
  for (const watcher of watchers) watcher();
};
const useInSight = () =>
  useSyncExternalStore(
    (watcher) => {
      watchers.add(watcher);
      return () => {
        watchers.delete(watcher);
      };
    },
    () => isInSight,
  );

/** The voice and its controls, along the bottom of the message that is being read. */
export function MessageReading({
  messageId,
  hasBox,
}: {
  messageId: string;
  /** Whether the message has a box of its own that the glow can fill. */
  hasBox: boolean;
}) {
  const reading = useReading();
  const isInMessage = useSettings()?.readingControls !== "box";
  const isHere = isInMessage && reading?.id === messageId;
  // Keeps its last look while it folds away.
  const last = useRef<Reading["phase"]>("loading");
  if (isHere) last.current = reading.phase;
  const phase = isHere ? reading.phase : last.current;
  const glow = (
    <Glow
      phase={phase}
      isOn={isHere}
      className={
        hasBox
          ? undefined
          : "[mask-image:linear-gradient(to_right,transparent,#000_18%,#000_82%,transparent)]"
      }
    />
  );
  return (
    <>
      {hasBox && glow}
      <Unfold isOpen={isHere}>
        <div className={cx(!hasBox && "relative isolate")}>
          {!hasBox && glow}
          <Controls phase={phase} />
        </div>
      </Unfold>
    </>
  );
}

function Controls({ phase }: { phase: Reading["phase"] }) {
  const row = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const element = row.current;
    if (!element) return;
    tellInSight(true);
    const watch = new IntersectionObserver(([entry]) =>
      tellInSight(entry?.isIntersecting ?? false),
    );
    watch.observe(element);
    return () => {
      watch.disconnect();
      tellInSight(false);
    };
  }, []);
  return (
    <section
      ref={row}
      aria-label="Reading aloud"
      className="mt-2 flex items-center gap-2 border-t border-hairline pt-2 font-sans"
    >
      <PlayPause phase={phase} />
      <Wave phase={phase} className="h-8 w-0 flex-1" />
      <Elapsed />
      <IconButton label="Stop reading" size="sm" onClick={player.stop}>
        <X />
      </IconButton>
    </section>
  );
}

/**
 * Controls that float above the message box: always, or only small ones while the message being
 * read is out of sight.
 */
export function ReadingPill({
  messages,
  cast,
}: {
  messages: readonly StoredMessage[];
  cast: readonly CastMember[];
}) {
  const reading = useReading();
  const inSight = useInSight();
  const isBar = useSettings()?.readingControls === "box";
  const { showError, toast } = useFeedback();
  useEffect(
    () =>
      onReadingProblem((error, id) => {
        if (toError(error).code !== "SCRIPT_FAILED") return showError(error);
        toast(describeError(error).title, {
          action: { label: "Read it simply", onPress: () => readAloud(id, { isSimple: true }) },
          timeout: 12_000,
        });
      }),
    [showError, toast],
  );
  // The controls live in this story, so the voice ends with it.
  useEffect(() => () => player.stop(), []);
  const message = messages.find(({ id }) => id === reading?.id);
  const member = cast.find(({ id }) => id === message?.participantId);
  const showsBar = isBar && message !== undefined;
  // The button that goes to the latest message moves up to make room for the bar.
  useEffect(() => {
    if (!showsBar) return;
    const { style } = document.documentElement;
    style.setProperty("--reading-bar-h", "3rem");
    return () => {
      style.removeProperty("--reading-bar-h");
    };
  }, [showsBar]);
  const name = member?.name ?? "The story";
  const show = () =>
    document
      .querySelector(`[data-message-id="${CSS.escape(reading?.id ?? "")}"]`)
      ?.scrollIntoView({ behavior: glide(), block: "end" });
  return (
    <>
      <span role="status" className="sr-only">
        {!reading || !message
          ? ""
          : reading.phase === "loading"
            ? "Getting the voice ready"
            : reading.phase === "paused"
              ? "Paused"
              : `Reading ${name}`}
      </span>
      <AnimatePresence>
        {reading && message && (isBar || !inSight) && (
          <m.section
            aria-label="Reading aloud"
            initial={{ opacity: 0, y: 8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            transition={settle}
            // Floats, because a box that grows and shrinks would move the story behind it.
            className={cx(
              "absolute bottom-full left-0 isolate mb-2 rounded-full font-sans",
              isBar ? "right-0 origin-bottom" : "origin-bottom-left",
            )}
          >
            <Glow phase={reading.phase} />
            <Glass
              plain="border border-line-soft bg-card shadow-[var(--shadow-composer)]"
              className="inn-round flex items-center gap-1 rounded-full p-1"
            >
              <button
                type="button"
                onClick={show}
                aria-label="Go to the message being read"
                title="Go to the message being read"
                className={cx("flex items-center gap-1 rounded-full", isBar && "min-w-0 flex-1")}
              >
                <Portrait
                  name={name}
                  hash={member?.avatarHash}
                  className="aspect-square! w-7 rounded-full!"
                  letterClassName="text-tiny"
                />
                {isBar && (
                  <span className="max-w-24 truncate pl-1 text-xs font-medium">{name}</span>
                )}
                <Wave
                  phase={reading.phase}
                  className={isBar ? "h-8 w-0 flex-1" : "h-7 w-11 md:w-20"}
                />
              </button>
              {isBar && <Elapsed />}
              <PlayPause phase={reading.phase} isSmall />
              <IconButton label="Stop reading" size="xs" onClick={player.stop}>
                <X />
              </IconButton>
            </Glass>
          </m.section>
        )}
      </AnimatePresence>
    </>
  );
}

const modeOf = (phase: Reading["phase"]) =>
  phase === "playing" ? "live" : phase === "paused" ? "still" : "waiting";

function useVoice() {
  const pitches = useRef(new Uint8Array(128));
  return useCallback((out: Bands) => {
    player.pitches(pitches.current);
    bandsOf(pitches.current, out);
  }, []);
}

function Wave({ phase, className }: { phase: Reading["phase"]; className: string }) {
  return <VoiceWave mode={modeOf(phase)} read={useVoice()} className={className} />;
}

function Glow(props: { phase: Reading["phase"]; isOn?: boolean; className?: string }) {
  const { phase, ...rest } = props;
  return <VoiceGlow mode={modeOf(phase)} read={useVoice()} {...rest} />;
}

function PlayPause({ phase, isSmall }: { phase: Reading["phase"]; isSmall?: boolean }) {
  const isPaused = phase === "paused";
  return (
    <IconButton
      label={isPaused ? "Go on reading" : "Pause"}
      size={isSmall ? "xs" : "sm"}
      className="bg-primary/14 text-primary hover:bg-primary/22 hover:text-primary"
      onClick={isPaused ? player.resume : player.pause}
    >
      {isPaused ? <Play className="fill-current" /> : <Pause className="fill-current" />}
    </IconButton>
  );
}

function Elapsed() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds(Math.floor(player.seconds())), 250);
    return () => clearInterval(timer);
  }, []);
  return (
    <span className="shrink-0 text-xs text-muted tabular-nums" aria-hidden>
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </span>
  );
}
