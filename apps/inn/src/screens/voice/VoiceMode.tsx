import type { CastMember, PictureSize, StoredMessage } from "@thelazyinn/core";
import { ArrowUp, Mic, RotateCcw, Settings2, Square, X } from "lucide-react";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ask, pictureUrl, usePicture, useQuery } from "../../lib/engine";
import { describeError } from "../../lib/errors";
import { href } from "../../lib/nav";
import { useSettings } from "../../lib/settings";
import { cx, IconButton } from "../../ui/controls";
import { Avatar } from "../../ui/layout";
import { beatFor } from "../story/beats";
import { useBuzz } from "../story/haptics";
import type { StoryMeta } from "../story/useStory";
import { BANDS, type Bands, bandsOf } from "./bands";
import { microphoneWords } from "./dictation";
import { faceOf } from "./faces";
import { readColour } from "./lightWave";
import { holdNewest } from "./newest";
import { createPace, moveAnimations } from "./pace";
import { createSharpness } from "./sharpness";
import { createStage, type Wish } from "./stage";
import { type Face, stageLight } from "./stageLight";
import { LogButton, TalkLog } from "./TalkLog";
import { TalkSheet } from "./TalkSettings";
import { type Moment, type Talking, whoIsOut } from "./talkStore";
import { hasSounds, useSoundscape } from "./useSoundscape";
import { type TalkSession, useCalmScreen, useStayAwake, useTalk } from "./useTalk";

type Props = {
  chatId: string;
  meta: StoryMeta;
  messages: readonly StoredMessage[];
  onClose: () => void;
};

/** Talking with the people of a story, on a screen of its own. */
export function VoiceMode(props: Props) {
  const settings = useSettings();
  if (!settings) return null;
  const canSpeak = (settings.talkSpeechModel ?? settings.speechModel) !== null;
  const canHear = (settings.talkDictationModel ?? settings.dictationModel) !== null;
  return createPortal(
    canSpeak && canHear ? (
      <Room {...props} />
    ) : (
      <NotReady canSpeak={canSpeak} onClose={props.onClose} />
    ),
    document.body,
  );
}

const ROOM =
  "inn-stage fixed inset-0 z-30 flex flex-col overflow-hidden bg-bg font-sans text-text select-none";
const TOP =
  "inn-drag relative z-10 flex items-start justify-between gap-2 pt-[max(var(--inn-safe-top),var(--inn-mac-controls-top))] pr-[var(--inn-win-controls-right)]";

function useQuietRest() {
  useEffect(() => {
    const root = document.getElementById("root");
    root?.setAttribute("inert", "");
    return () => root?.removeAttribute("inert");
  }, []);
}

function NotReady({ canSpeak, onClose }: { canSpeak: boolean; onClose: () => void }) {
  useQuietRest();
  return (
    <div
      role="dialog"
      aria-modal
      aria-label="Voice mode"
      className={ROOM}
      onKeyDown={(event) => event.key === "Escape" && onClose()}
    >
      <div className={TOP}>
        <IconButton label="Leave voice mode" className="m-3 rounded-full!" onClick={onClose}>
          <X />
        </IconButton>
      </div>
      <div className="m-auto flex max-w-sm flex-col items-center gap-4 p-6 text-center">
        <p className="font-reading text-2xl leading-snug text-balance">
          {canSpeak ? "Nobody can hear you yet" : "Nobody here has a voice yet"}
        </p>
        <p className="text-sm text-muted text-pretty">
          Voice mode needs a model that speaks and one that writes down what you say.
        </p>
        <a
          // biome-ignore lint/a11y/noAutofocus: the only thing to do here
          autoFocus
          className="rounded-full bg-text px-5 py-2.5 text-sm font-semibold text-bg"
          href={href("settings", "models")}
        >
          Choose them in Settings
        </a>
      </div>
    </div>
  );
}

function Room({ chatId, meta, messages, onClose }: Props) {
  const people = useMemo(
    () => meta.cast.filter((one) => one.kind === "ai" && !one.hasLeft && !one.isMuted),
    [meta.cast],
  );
  const onMoment = useRef<(moment: Moment) => void>(() => {});
  const { session, state } = useTalk(
    chatId,
    useCallback((moment) => onMoment.current(moment), []),
    messages,
  );
  const { talk, scape, scene } = session;
  useSoundscape(scape, scene, chatId, meta.own, state.phase);
  const [isSettings, setSettings] = useState(false);
  const [isLog, setLog] = useState(false);
  const logButton = useRef<HTMLButtonElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const centre = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLParagraphElement>(null);
  useQuietRest();
  useStayAwake();
  useCalmScreen();
  useEffect(() => {
    button.current?.focus({ preventScroll: true });
  }, []);
  const settings = useSettings();
  const hasBackdrop = settings?.talkBackdrop === true;
  const { data: backdrop } = useQuery("talk.backdrop", hasBackdrop ? { chatId } : null, [
    "pictures",
  ]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: turned on during a conversation, the backdrop is made at once
  useEffect(() => {
    // Finds everyone a voice while the person thinks of what to say.
    ask("talk.open", { chatId, size: shapeOfScreen() }).catch((error: unknown) =>
      console.warn("No voices yet", error),
    );
  }, [chatId, hasBackdrop]);

  const isMicOn = state.phase === "opening" || state.phase === "listening";
  const canDrop = !["idle", "failed"].includes(state.phase);
  const picture = useNewPicture(messages);
  const problem = state.phase === "failed" ? wordsFor(state.problem) : undefined;
  const speaker = people.find(({ id }) => id === whoIsOut(state));
  const { shown } = state;
  // Read again while the person speaks or thinks, but no longer what is heard.
  const isPast = state.phase !== "idle" && shown?.id !== state.line?.id;
  const only = people.length === 1 ? people[0] : undefined;

  return (
    <m.div
      role="dialog"
      aria-modal
      aria-label="Voice mode"
      className={ROOM}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.45 }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || isSettings) return;
        if (isLog) {
          setLog(false);
          logButton.current?.focus({ preventScroll: true });
        } else if (isMicOn) talk.drop();
        else onClose();
      }}
    >
      {isLog && <div className="absolute inset-0 z-[9]" onPointerDown={() => setLog(false)} />}
      {backdrop ? (
        <SceneBehind hash={backdrop.hash} />
      ) : (
        <Backdrop hash={picture ?? (speaker ?? only)?.avatarHash} isPicture={picture !== null} />
      )}
      <Stage
        session={session}
        state={state}
        people={people}
        onMoment={onMoment}
        parts={{ centre, row, button, words }}
      />

      <div className={TOP}>
        <IconButton label="Leave voice mode" className="m-3 rounded-full!" onClick={onClose}>
          <X />
        </IconButton>
        <div
          ref={row}
          role="img"
          aria-label={`Here with you: ${people.map(({ name }) => name).join(", ")}`}
          className={cx("flex justify-center pt-4", only && "invisible")}
        >
          {people.map((person, index) => (
            <span
              key={person.id}
              data-person={person.id}
              className="inn-waits -mx-1 rounded-full"
              style={{ animationDelay: `${index * -1.7}s` }}
            >
              <Avatar
                name={person.name}
                hash={person.avatarHash}
                className="size-12 border-0! ring-2 ring-bg"
              />
            </span>
          ))}
        </div>
        <IconButton
          label="Voice mode settings"
          className="m-3 rounded-full!"
          onClick={() => {
            if (isMicOn) talk.drop();
            setSettings(true);
          }}
        >
          <Settings2 />
        </IconButton>
      </div>

      <div className="relative z-10 flex min-h-0 flex-1 flex-col items-center px-6 short:flex-row short:gap-10 short:px-16">
        <div className="flex shrink-0 flex-col items-center">
          <div
            ref={centre}
            className="mt-[clamp(1rem,5vh,4rem)] size-[clamp(8.5rem,25vh,15rem)] shrink-0 short:mt-0"
          />
          <div className="mt-[clamp(0.5rem,2vh,1.25rem)] h-5 text-sm font-medium">
            <AnimatePresence mode="wait">
              {!only && shown?.participantId && speaker?.id === shown.participantId && (
                <m.span
                  key={speaker.id}
                  className="inn-speaker block"
                  initial={{ opacity: 0, filter: "blur(6px)" }}
                  animate={{ opacity: 1, filter: "blur(0px)" }}
                  exit={{ opacity: 0, filter: "blur(6px)" }}
                >
                  {speaker.name}
                </m.span>
              )}
            </AnimatePresence>
          </div>
        </div>
        <div className="mt-[clamp(0.5rem,2vh,1.25rem)] flex min-h-0 w-full max-w-3xl flex-1 flex-col short:mt-0 short:max-h-full short:self-stretch short:pt-2">
          <AnimatePresence mode="popLayout">
            {shown && !problem && (
              <Spoken
                key={shown.id}
                line={shown}
                isPast={isPast}
                isOver={shown.id !== state.line?.id}
                holder={words}
              />
            )}
            {problem && (
              <m.div
                key="problem"
                role="alert"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="mx-auto flex max-w-sm flex-col items-center gap-3 text-center"
              >
                <p className="font-reading text-xl leading-snug text-balance">{problem.title}</p>
                <p className="text-sm text-muted text-pretty">{problem.help}</p>
                <button
                  type="button"
                  className="mt-1 inline-flex items-center gap-2 rounded-full bg-text/10 px-4 py-2 text-sm font-semibold transition-colors hover:bg-text/16"
                  onClick={() => talk.retry()}
                >
                  <RotateCcw className="size-4" aria-hidden />
                  Try again
                </button>
              </m.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      <div className="relative z-10 flex shrink-0 flex-col items-center px-6 pb-[max(1.25rem,var(--inn-safe-bottom))]">
        <AnimatePresence mode="popLayout">
          {state.said && !state.line && !problem && <Said key="said" text={state.said} />}
        </AnimatePresence>
        <div className="relative mt-6 grid w-full short:mt-1 max-w-xs grid-cols-[1fr_auto_1fr] items-center">
          <TalkLog isOpen={isLog} meta={meta} messages={messages} />
          <AnimatePresence>
            {canDrop && (
              <m.span
                className="justify-self-center"
                initial={{ opacity: 0, scale: 0.4, x: 40 }}
                animate={{ opacity: 1, scale: 1, x: 0 }}
                exit={{ opacity: 0, scale: 0.4, x: 40 }}
                transition={{ type: "spring", duration: 0.5, bounce: 0.3 }}
              >
                <IconButton
                  label={isMicOn || state.phase === "writing" ? "Discard what you said" : "Stop"}
                  className="size-11! rounded-full! bg-black/30 text-text/85! ring-1 ring-white/12 backdrop-blur-md hover:bg-black/45"
                  onClick={() => talk.drop()}
                >
                  {isMicOn || state.phase === "writing" ? (
                    <X />
                  ) : (
                    <Square className="size-3.5! fill-current" />
                  )}
                </IconButton>
              </m.span>
            )}
          </AnimatePresence>
          <TalkButton
            ref={button}
            phase={state.phase}
            onPress={() => {
              scape.unlock(settings !== undefined && hasSounds(settings, meta.own));
              talk.press();
            }}
          />
          <LogButton ref={logButton} isOpen={isLog} onToggle={() => setLog(!isLog)} />
        </div>
        <Hint state={state} name={(people.find(({ id }) => id === state.nextId) ?? only)?.name} />
      </div>
      <TalkSheet
        chatId={chatId}
        meta={meta}
        isOpen={isSettings}
        onClose={() => setSettings(false)}
      />
    </m.div>
  );
}

const wordsFor = (error: unknown): { title: string; help: string } => {
  const microphone = microphoneWords(error);
  return microphone
    ? { title: "The microphone didn't open", help: microphone }
    : describeError(error);
};

/** The newest picture that came into the story since voice mode was opened. */
function useNewPicture(messages: readonly StoredMessage[]): string | null {
  const picturesIn = (list: readonly StoredMessage[]) =>
    list.flatMap(({ parts }) =>
      parts.flatMap((part) => (part.type === "image" ? [part.hash] : [])),
    );
  const [before] = useState(() => new Set(picturesIn(messages)));
  return picturesIn(messages).findLast((hash) => !before.has(hash)) ?? null;
}

const shapeOfScreen = (): PictureSize => {
  const ratio = innerWidth / Math.max(1, innerHeight);
  return ratio > 1.15 ? "landscape" : ratio < 0.87 ? "portrait" : "square";
};

/** Where the story is, barely there. A new place melts into the old one once it can be drawn. */
function SceneBehind({ hash }: { hash: string }) {
  const url = usePicture(hash);
  const [ready, setReady] = useState<string>();
  useEffect(() => {
    if (!url) return;
    let isWanted = true;
    const image = new Image();
    image.src = url;
    image.decode().then(
      () => isWanted && setReady(url),
      (error: unknown) => console.warn("The backdrop can't be shown", error),
    );
    return () => {
      isWanted = false;
    };
  }, [url]);
  return (
    <div aria-hidden className="inn-scene pointer-events-none absolute inset-0 overflow-hidden">
      <AnimatePresence>
        {ready && (
          <m.div
            key={ready}
            className="absolute inset-0"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 4, ease: "easeInOut" }}
          >
            <div className="inn-scene-drift size-full">
              <img src={ready} alt="" className="inn-scene-picture size-full object-cover" />
            </div>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** What is far behind the stage: a picture of the story, or only the colours of who is there. */
function Backdrop({ hash, isPicture }: { hash: string | null | undefined; isPicture: boolean }) {
  const url = usePicture(hash);
  return (
    <AnimatePresence>
      {url && (
        <m.img
          key={url}
          src={url}
          alt=""
          initial={{ opacity: 0, scale: 1.12 }}
          animate={{ opacity: isPicture ? 0.5 : 0.2, scale: 1.02 }}
          exit={{ opacity: 0 }}
          transition={{ opacity: { duration: 1.8 }, scale: { duration: 14, ease: "easeOut" } }}
          className={cx(
            "inn-stage-far pointer-events-none absolute inset-0 size-full object-cover",
            !isPicture && "blur-[70px] saturate-150",
          )}
        />
      )}
    </AnimatePresence>
  );
}

function TalkButton({
  ref,
  phase,
  onPress,
}: {
  ref: RefObject<HTMLButtonElement | null>;
  phase: Talking["phase"];
  onPress: () => void;
}) {
  const isMicOn = phase === "listening";
  const isWaiting = phase === "opening" || phase === "writing";
  const label = isMicOn
    ? "Send"
    : phase === "thinking" || phase === "speaking"
      ? "Cut in and talk"
      : "Talk";
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      aria-disabled={isWaiting}
      data-phase={phase}
      onClick={() => !isWaiting && onPress()}
      className="inn-talk relative col-start-2 inline-flex size-[4.75rem] items-center short:size-14 justify-center rounded-full"
    >
      <span aria-hidden className="inn-talk-glass absolute inset-0 rounded-full" />
      <AnimatePresence initial={false}>
        <m.span
          key={isMicOn ? "send" : "mic"}
          initial={{ opacity: 0, scale: 0.3, rotate: isMicOn ? 60 : -60, filter: "blur(6px)" }}
          animate={{ opacity: 1, scale: 1, rotate: 0, filter: "blur(0px)" }}
          exit={{ opacity: 0, scale: 0.3, rotate: isMicOn ? 60 : -60, filter: "blur(6px)" }}
          transition={{ type: "spring", duration: 0.45, bounce: 0.25 }}
          className="absolute"
        >
          {isMicOn ? (
            <ArrowUp className="size-7" strokeWidth={2.25} />
          ) : (
            <Mic className="size-7" strokeWidth={1.9} />
          )}
        </m.span>
      </AnimatePresence>
    </button>
  );
}

function Hint({ state, name }: { state: Talking; name: string | undefined }) {
  const isHandsFree = useSettings()?.talkSendsItself === true;
  const { phase, isEmpty } = state;
  const text = {
    idle: isEmpty ? "I didn't catch any words. Tap to try again" : "Tap to talk",
    opening: "Opening the microphone…",
    listening: isHandsFree ? "Just stop talking to send" : "Tap to send",
    writing: "Writing it down…",
    thinking: name ? `${name} is thinking…` : "Someone is about to speak…",
    speaking: "Tap to cut in",
    failed: "Tap to talk",
  }[phase];
  return (
    <div
      aria-live="polite"
      className="relative mt-3 h-5 w-full short:mt-1.5 text-center text-label text-muted"
    >
      <AnimatePresence initial={false}>
        <m.span
          key={text}
          className="absolute inset-x-0"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0, transition: { duration: 0.25, delay: 0.1 } }}
          exit={{ opacity: 0, y: -6, transition: { duration: 0.12 } }}
        >
          {text}
        </m.span>
      </AnimatePresence>
    </div>
  );
}

const sizeFor = (letters: number) =>
  letters < 60
    ? "text-[clamp(1.75rem,1.1rem+2.9vw,3rem)] leading-[1.24]"
    : letters < 150
      ? "text-[clamp(1.45rem,1rem+1.9vw,2.3rem)] leading-[1.32]"
      : "text-[clamp(1.2rem,0.95rem+1.1vw,1.7rem)] leading-[1.42]";

/** The words of whoever speaks. Each comes out of the blur when it is heard. */
function Spoken({
  line: { id, participantId, words },
  isPast,
  isOver,
  holder,
}: {
  line: NonNullable<Talking["shown"]>;
  isPast: boolean;
  /** Words that weren't heard by now never will be. */
  isOver: boolean;
  holder: RefObject<HTMLParagraphElement | null>;
}) {
  const hold = useMemo(() => holdNewest(holder), [holder]);
  return (
    <m.div
      exit={{ opacity: 0, y: -26, filter: "blur(10px)" }}
      transition={{ duration: 0.5, ease: "easeIn" }}
      data-past={isPast || undefined}
      data-over={isOver || undefined}
      data-narrator={participantId === null || undefined}
      className={cx(
        "inn-spoken-room min-h-0 flex-1",
        isPast ? "overflow-y-auto overscroll-contain" : "overflow-hidden",
      )}
    >
      <p
        ref={hold}
        data-line={id}
        className={cx(
          "inn-spoken text-center font-reading font-medium tracking-[-0.012em] text-balance",
          sizeFor(words.at(-1)?.end ?? 0),
        )}
      >
        {words.map(({ text, isApart, end }) => (
          <span key={end}>
            {isApart && " "}
            <span data-word>{text}</span>
          </span>
        ))}
      </p>
    </m.div>
  );
}

/** What the person said, floating above the microphone until the answer comes. */
function Said({ text }: { text: string }) {
  const words = text.split(/\s+/);
  return (
    <m.p
      exit={{ opacity: 0, y: -36, filter: "blur(8px)" }}
      transition={{ duration: 0.6, ease: "easeIn" }}
      className="line-clamp-4 max-w-xl short:line-clamp-1 text-center text-[clamp(1rem,0.9rem+0.45vw,1.2rem)] leading-relaxed text-text/75 text-balance"
    >
      {words.map((word, index) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: words are only ever added at the end
          key={index}
          className="inn-said"
          style={{ animationDelay: `${Math.min(index, 24) * 28}ms` }}
        >
          {word}{" "}
        </span>
      ))}
    </m.p>
  );
}

type Parts = {
  centre: RefObject<HTMLDivElement | null>;
  row: RefObject<HTMLDivElement | null>;
  button: RefObject<HTMLButtonElement | null>;
  words: RefObject<HTMLParagraphElement | null>;
};

const spotOf = (element: Element | null | undefined) => {
  if (!element) return null;
  const { left, top, width, height } = element.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2, size: width / 2 };
};
/** More dots than this can't be seen in soft light, and warm the phone up. */
const MOST_PIXELS = 1_500_000;

function useFaces(people: readonly CastMember[], theme: RefObject<Theme>) {
  const faces = useRef(new Map<string, Face>());
  useEffect(() => {
    let isWanted = true;
    for (const { id, name, avatarHash } of people) {
      if (faces.current.has(id)) continue;
      const load = async () => {
        const url = avatarHash ? await pictureUrl(avatarHash).catch(() => undefined) : undefined;
        const face = await faceOf({ name, url }, theme.current);
        if (isWanted) faces.current.set(id, face);
      };
      void load();
    }
    return () => {
      isWanted = false;
    };
  }, [people, theme]);
  return faces;
}
type Theme = readonly [readonly [number, number, number], readonly [number, number, number]];

function readTheme(): Theme {
  const dot = document.createElement("canvas");
  dot.width = 1;
  dot.height = 1;
  const reader = dot.getContext("2d", { willReadFrequently: true });
  const style = getComputedStyle(document.documentElement);
  const colour = (name: string) => readColour(style.getPropertyValue(name).trim(), reader);
  return [colour("--inn-primary"), colour("--inn-dialogue")];
}

/** Everything that is made of light, and what keeps it in step with the voices. */
function Stage({
  session,
  state,
  people,
  onMoment,
  parts,
}: {
  session: TalkSession;
  state: Talking;
  people: readonly CastMember[];
  onMoment: RefObject<(moment: Moment) => void>;
  parts: Parts;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [isPlain, setPlain] = useState(false);
  const theme = useRef<Theme>(null as unknown as Theme);
  theme.current ??= readTheme();
  const faces = useFaces(people, theme);
  const vibration = useSettings()?.vibration;
  const buzz = useBuzz();
  const now = useRef({ people, parts, vibration, buzz });
  now.current = { people, parts, vibration, buzz };

  useEffect(() => {
    const element = canvas.current;
    const room = element?.parentElement;
    if (!element || !room) return;
    const light = isPlain ? null : stageLight(element);
    if (!light && !isPlain) {
      setPlain(true);
      return;
    }
    const { talk, player, dictation } = session;
    const isCalm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const stage = createStage(light ?? { paint() {}, face() {} }, isCalm);
    light?.theme(...theme.current);
    const onLost = () => setPlain(true);
    element.addEventListener("webglcontextlost", onLost);

    let width = 0;
    let height = 0;
    const pace = createPace();
    const sharpness = createSharpness();
    let sharp = 1;
    let isFitting = true;
    const fit = () => {
      isFitting = false;
      width = room.clientWidth;
      height = room.clientHeight;
      const most = Math.sqrt(MOST_PIXELS / Math.max(1, width * height));
      light?.resize(width, height, Math.min(devicePixelRatio, 2, most) * sharp);
    };
    // A canvas goes blank when its size changes, so that waits until it is drawn on right after.
    const watch = new ResizeObserver(() => {
      isFitting = true;
    });
    watch.observe(room);

    const pitches = new Uint8Array(256);
    const voice: Bands = new Float32Array(BANDS);
    const own: Bands = new Float32Array(BANDS);
    let centre: Wish["centre"] = { x: 0, y: 0, size: 0 };
    let button = { x: 0, y: 0, size: 0 };
    const homes = new Map<string, Wish["centre"]>();
    let measuredAt = Number.NEGATIVE_INFINITY;
    let shown = { line: "", at: -1, step: 0, quietUntil: 0 };
    let loudness = "";
    let tint = "";
    let last = performance.now();
    let frame = 0;

    onMoment.current = (moment) => {
      if (moment === "open" || moment === "send" || moment === "cut") {
        stage.ring(button.x, button.y, moment === "cut" ? 0.75 : 0.5);
      }
      if (moment === "speaker") stage.ring(centre.x, centre.y, 0.45);
    };

    const showWords = (line: string, at: number, isSpoken: boolean) => {
      const { parts: refs, vibration: taps, buzz: tap } = now.current;
      if (shown.line !== line) shown = { ...shown, line, at: -1 };
      if (at <= shown.at) return;
      const holder = refs.words.current;
      const list = holder?.querySelectorAll<HTMLElement>("[data-word]");
      if (holder?.dataset.line !== line || !list?.length) return;
      let added = "";
      for (let index = shown.at + 1; index <= at; index += 1) {
        list[index]?.classList.add("is-heard");
        added += `${list[index]?.textContent ?? ""} `;
      }
      list[shown.at]?.classList.remove("is-now");
      list[at]?.classList.add("is-now");
      shown.at = at;
      // A long answer moves up, so the word that is heard stays in sight.
      const area = holder.parentElement;
      const current = list[at];
      if (area && current && holder.offsetHeight > area.clientHeight) {
        const down = current.offsetTop - holder.offsetTop - area.clientHeight * 0.55;
        holder.style.translate = `0 ${-Math.max(0, down)}px`;
      }
      if (taps !== "organic" || !isSpoken) return;
      const beat = beatFor(added, shown.step);
      if (beat && performance.now() >= shown.quietUntil) {
        tap(beat.pattern);
        shown.quietUntil = performance.now() + beat.rest;
        shown.step += 1;
      }
    };

    const draw = (at: number) => {
      frame = requestAnimationFrame(draw);
      if (!pace.isDue(at)) return;
      const passed = Math.min(0.06, Math.max(0.001, (at - last) / 1000));
      const wanted = sharpness.next((at - last) / 1000);
      last = at;
      if (isFitting || wanted !== sharp) {
        sharp = wanted;
        fit();
      }
      const { people: everyone, parts: refs } = now.current;
      if (at - measuredAt > 200) {
        measuredAt = at;
        centre = spotOf(refs.centre.current) ?? centre;
        button = spotOf(refs.button.current) ?? button;
        homes.clear();
        if (everyone.length > 1) {
          for (const { id } of everyone) {
            const home = spotOf(refs.row.current?.querySelector(`[data-person="${id}"]`));
            if (home) homes.set(id, home);
          }
        }
      }

      const heard = talk.tick();
      const state = talk.state();
      const { phase, line } = state;
      if (phase === "idle" && shown.at >= 0) {
        now.current.parts.words.current?.querySelector(".is-now")?.classList.remove("is-now");
      }
      if (heard && line) showWords(line.id, heard.at, line.participantId !== null);
      if (shown.at >= 0 && line?.id !== shown.line) {
        // From the top, to be read in peace.
        const old = now.current.parts.words.current;
        if (old?.dataset.line === shown.line) old.style.translate = "";
      }
      const isWaiting = phase === "speaking" && player.state()?.phase !== "playing";
      const isNarrator = phase === "speaking" && !isWaiting && line?.participantId === null;
      const only = everyone.length === 1 ? (everyone[0]?.id ?? null) : null;
      const who = only ?? whoIsOut(state);
      const speaks = phase === "speaking" && !isWaiting && !isNarrator;
      if (phase === "speaking") {
        player.pitches(pitches);
        bandsOf(pitches, voice);
      } else voice.fill(0);
      if (phase === "listening") {
        dictation.pitches(pitches);
        bandsOf(pitches, own);
      } else own.fill(0);

      const colours = who ? faces.current.get(who)?.colours : undefined;
      if (colours) {
        const [red, green, blue] = colours[0].map((part) => Math.round(part * 255));
        const next = `rgb(${red} ${green} ${blue})`;
        if (next !== tint) room.style.setProperty("--voice-tint", next);
        tint = next;
      }
      const loud = Math.max(own[0] ?? 0, own[1] ?? 0).toFixed(3);
      if (loud !== loudness) refs.button.current?.style.setProperty("--loud", loud);
      loudness = loud;
      // Every element in the room takes this over, so it is only set where a plain face needs it.
      if (!light) {
        room.style.setProperty("--voice", Math.max(voice[0] ?? 0, voice[1] ?? 0).toFixed(3));
      }

      stage.frame(
        {
          who,
          homeOf: (id) => homes.get(id) ?? null,
          centre: { ...centre, size: centre.size * 0.86 },
          faceOf: (id) => faces.current.get(id),
          voice,
          own,
          speaks,
          narrates: isNarrator,
          thinks:
            (phase === "thinking" && who !== null && who === (only ?? state.nextId)) || isWaiting,
          listens: phase === "listening",
          writes: phase === "writing" || phase === "opening",
          floor: button.y,
        },
        passed,
        width,
        height,
      );
      for (const id of homes.keys()) {
        const seat = refs.row.current?.querySelector<HTMLElement>(`[data-person="${id}"]`);
        if (seat) seat.style.opacity = stage.isAway(id) ? "0" : "1";
      }
      moveAnimations(room, passed * 1000, pace.isFast());
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      watch.disconnect();
      element.removeEventListener("webglcontextlost", onLost);
      onMoment.current = () => {};
      light?.end();
    };
  }, [session, isPlain, faces, onMoment]);

  const out = people.length === 1 ? people[0] : people.find(({ id }) => id === whoIsOut(state));
  return (
    <>
      <canvas
        key={isPlain ? "plain" : "light"}
        ref={canvas}
        aria-hidden
        className={cx("pointer-events-none absolute inset-0 size-full", isPlain && "invisible")}
      />
      {isPlain && out && (
        <PlainFace person={out} centre={parts.centre} isThinking={state.phase === "thinking"} />
      )}
    </>
  );
}

/** The speaker, where the graphics chip can't draw a bubble. */
function PlainFace({
  person,
  centre,
  isThinking,
}: {
  person: CastMember;
  centre: RefObject<HTMLDivElement | null>;
  isThinking: boolean;
}) {
  const [spot, setSpot] = useState<ReturnType<typeof spotOf>>(null);
  useEffect(() => {
    const measure = () => setSpot(spotOf(centre.current));
    measure();
    addEventListener("resize", measure);
    return () => removeEventListener("resize", measure);
  }, [centre]);
  if (!spot) return null;
  return (
    <span
      className={cx("inn-plain-face absolute", isThinking && "motion-safe:animate-pulse")}
      style={{
        left: spot.x - spot.size,
        top: spot.y - spot.size,
        width: spot.size * 2,
        height: spot.size * 2,
      }}
    >
      <Avatar name={person.name} hash={person.avatarHash} className="size-full text-5xl" />
    </span>
  );
}
