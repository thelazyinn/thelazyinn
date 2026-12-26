import { ArrowUp, RotateCcw, Square, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { describeError } from "../../lib/errors";
import { Button, cx, IconButton } from "../../ui/controls";
import { type Bands, bandsOf } from "./bands";
import { dictation } from "./dictation";
import type { Dictating } from "./dictationStore";
import { VoiceGlow, VoiceWave } from "./VoiceWave";

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

type Props = {
  dictating: Dictating;
  /** Everything the message holds so far. */
  text: string;
  canSend: boolean;
  onStop: () => void;
  onSend: () => void;
  onRetry: () => void;
  onKeep: () => void;
  onDiscard: () => void;
};

/** Takes the place of the message box while the person speaks. */
export function DictationPanel(props: Props) {
  const { dictating, text, canSend, onStop, onSend, onRetry, onKeep, onDiscard } = props;
  const { phase } = dictating;
  const isListening = phase === "listening";
  const problem = phase === "failed" ? describeError(dictating.problem) : undefined;
  const words = useRef<HTMLDivElement>(null);
  const stop = useRef<HTMLButtonElement>(null);
  const pitches = useRef(new Uint8Array(256));
  const read = useCallback((out: Bands) => {
    dictation.pitches(pitches.current);
    bandsOf(pitches.current, out);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: follows the words as they come
  useLayoutEffect(() => {
    if (words.current) words.current.scrollTop = words.current.scrollHeight;
  }, [text]);
  useEffect(() => {
    if (isListening) stop.current?.focus();
  }, [isListening]);

  return (
    <section
      aria-label="Dictation"
      className="flex flex-col gap-1.5 rounded-[inherit] px-1.5 pt-2.5 pb-1.5"
    >
      <VoiceGlow isOn={!problem} mode={isListening ? "live" : "waiting"} read={read} />
      <div
        ref={words}
        aria-live="polite"
        className="max-h-36 min-h-6 overflow-y-auto overscroll-contain px-2.5 font-reading text-[length:var(--inn-input-size)] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]"
      >
        {text || (
          <span className="text-muted/70">
            {phase === "starting" ? "Opening the microphone…" : "Go on, I'm listening…"}
          </span>
        )}
      </div>
      {problem && (
        <p role="alert" className="px-2.5 py-1 font-sans text-label leading-snug text-danger">
          {problem.title}. {problem.help} What you said is still here.
        </p>
      )}
      <div className="flex items-center gap-2 font-sans">
        <IconButton
          label="Discard what you said"
          size="sm"
          className="rounded-full!"
          onClick={onDiscard}
        >
          <X />
        </IconButton>
        <Status phase={phase} />
        {problem ? (
          <span className="flex-1" />
        ) : (
          <VoiceWave
            mode={isListening ? "live" : "waiting"}
            read={read}
            className="h-8 w-0 flex-1"
          />
        )}
        {problem ? (
          <>
            <Button size="sm" className="rounded-full!" onClick={onKeep}>
              Keep the words
            </Button>
            <Button look="primary" size="sm" className="rounded-full!" onClick={onRetry}>
              <RotateCcw aria-hidden />
              Try again
            </Button>
          </>
        ) : (
          <>
            <Button
              ref={stop}
              look="tint"
              size="sm"
              className="rounded-full!"
              disabled={!isListening}
              title="Put the words in the message box"
              onClick={onStop}
            >
              <Square className="size-3! fill-current" aria-hidden />
              Stop
            </Button>
            <Button
              look="primary"
              size="sm"
              className="rounded-full!"
              disabled={!isListening || !canSend}
              title="Send the words straight away"
              onClick={onSend}
            >
              <ArrowUp aria-hidden />
              Send
            </Button>
          </>
        )}
      </div>
    </section>
  );
}

function Status({ phase }: { phase: Dictating["phase"] }) {
  const [seconds, setSeconds] = useState(0);
  const isListening = phase === "listening";
  useEffect(() => {
    if (!isListening) return;
    const from = performance.now();
    const timer = setInterval(() => setSeconds((performance.now() - from) / 1000), 250);
    return () => clearInterval(timer);
  }, [isListening]);
  return (
    <span className="flex shrink-0 items-center gap-2 text-xs font-medium text-muted tabular-nums">
      <i
        aria-hidden
        className={cx(
          "size-1.5 rounded-full bg-primary transition-opacity",
          isListening ? "motion-safe:animate-pulse" : "opacity-0",
        )}
      />
      {phase === "writing" ? "Writing it down…" : isListening ? clock(seconds) : ""}
    </span>
  );
}
