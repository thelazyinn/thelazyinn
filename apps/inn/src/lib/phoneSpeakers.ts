import type { Speaker } from "./speaker";

/** The phone took the sound away and doesn't give it back. */
export class SoundLostError extends Error {
  override readonly name = "SoundLostError";
  constructor() {
    super("The phone stopped the sound");
  }
}

const LOOK_EVERY = 250;
/** Headphones can take a second to wake up. */
const STUCK_AFTER = 1_500;
const TRIES = 2;
/** WebKit answers `suspend` only later while something else has the sound. */
const PATIENCE = 300;

type Element = Pick<HTMLAudioElement, "play" | "pause" | "paused" | "srcObject">;
type Deps = {
  newContext: (options?: AudioContextOptions) => AudioContext;
  newElement: () => Element;
  isHidden: () => boolean;
  /** Safari starts a sound for the first time only in a tap. The app may do it whenever it likes. */
  needsTap: boolean;
};
type Open = {
  context: AudioContext;
  element: Element;
  isWanted: boolean;
  /** Where its clock stood, and since when. */
  clock: number;
  since: number;
  tries: number;
  onLost: (error: SoundLostError) => void;
};

/**
 * Everything that sounds on an iPhone, in the app and in the browser.
 *
 * WebKit shows any running context that leads to its own destination in the Dynamic Island and on
 * the lock screen. One that leads to a media stream isn't shown, and the silent switch doesn't mute
 * the element that plays it.
 *
 * Contexts of one rate share one output of the phone. When iOS stops it, they still say they run,
 * and `resume` does nothing. Only their clocks tell, and only stopping all of them starts it again.
 */
export function createPhoneSpeakers({ newContext, newElement, isHidden, needsTap }: Deps) {
  const all = new Set<Open>();
  let timer: ReturnType<typeof setInterval> | undefined;
  let refreshing: Promise<void> | undefined;

  const watchAgain = (one: Open) => {
    one.clock = one.context.currentTime;
    one.since = performance.now();
  };
  // A refusal isn't lost: the clock or the element stands still, and `look` sees it.
  const start = (one: Open) => {
    if (isHidden() || refreshing) return;
    void one.context.resume().catch(() => undefined);
    void one.element.play().catch(() => undefined);
  };
  const halt = (one: Open): Promise<unknown> => {
    one.element.pause();
    return Promise.race([
      one.context.suspend().catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, PATIENCE)),
    ]);
  };

  /** Stops every output at once and starts those that are needed. What was planned plays on. */
  const refresh = (): Promise<void> => {
    refreshing ??= Promise.all([...all].map(halt)).then(() => {
      refreshing = undefined;
      for (const one of all) {
        if (!one.isWanted) continue;
        watchAgain(one);
        start(one);
      }
    });
    return refreshing;
  };

  const forget = (one: Open) => {
    all.delete(one);
    one.element.pause();
    one.element.srcObject = null;
    void one.context.close().catch(() => undefined);
    watch();
  };

  const look = () => {
    if (isHidden() || refreshing) return;
    let isStuck = false;
    for (const one of all) {
      if (!one.isWanted) continue;
      // Starting everything again wouldn't help, and would interrupt the others.
      if (needsTap && one.context.state === "suspended") {
        watchAgain(one);
      } else if (one.context.currentTime !== one.clock && !one.element.paused) {
        watchAgain(one);
        one.tries = 0;
      } else if (performance.now() - one.since > STUCK_AFTER) {
        if (one.tries >= TRIES) {
          if (needsTap && one.element.paused) continue;
          forget(one);
          one.onLost(new SoundLostError());
          continue;
        }
        one.tries += 1;
        isStuck = true;
      }
    }
    if (isStuck) void refresh();
  };

  const watch = () => {
    const isNeeded = [...all].some(({ isWanted }) => isWanted);
    if (isNeeded) timer ??= setInterval(look, LOOK_EVERY);
    else {
      clearInterval(timer);
      timer = undefined;
    }
  };

  return {
    open(options: AudioContextOptions | undefined, onLost: Open["onLost"]): Speaker {
      const context = newContext(options);
      const out = context.createMediaStreamDestination();
      const element = newElement();
      element.srcObject = out.stream;
      const one: Open = {
        context,
        element,
        isWanted: false,
        clock: 0,
        since: 0,
        tries: 0,
        onLost,
      };
      all.add(one);
      const rest = () => {
        if (!all.has(one)) return;
        one.isWanted = false;
        void halt(one);
        watch();
      };
      return {
        context,
        out,
        wake() {
          if (!all.has(one)) return;
          if (!one.isWanted) {
            one.isWanted = true;
            one.tries = 0;
            watchAgain(one);
          }
          start(one);
          watch();
        },
        rest,
        idle: rest,
        close() {
          if (all.has(one)) forget(one);
        },
      };
    },
    refresh,
    /** Starts what the browser held back until now. */
    tapped() {
      for (const one of all) {
        if (!one.isWanted) continue;
        if (one.context.state === "running" && !one.element.paused) continue;
        one.tries = 0;
        watchAgain(one);
        start(one);
      }
    },
    /** Nothing sounds while the person is away, and all of it starts afresh when they are back. */
    visibilityChanged() {
      if (isHidden()) {
        for (const one of all) void halt(one);
        return;
      }
      for (const one of all) one.tries = 0;
      void refresh();
    },
  };
}
