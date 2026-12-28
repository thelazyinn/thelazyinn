import { type RefObject, useLayoutEffect, useRef } from "react";
import { isHandheld } from "../../lib/sizes";

type Point = { x: number; y: number };
type Flight = {
  /** Where the words are on the screen now. */
  at: Point;
  message?: HTMLElement;
  /** How far the message is drawn from its own place. */
  moved: Point;
  startedAt?: number;
  shownAt: number;
  giveUp: number;
  onLanded: () => void;
};

const TIME = 400;
/** A message that shows up later than this just appears. */
const TOO_LATE = 1200;
const NONE: Point = { x: 0, y: 0 };

let flight: Flight | null = null;

const wordsAt = (element: HTMLElement): Point => {
  const { left, top } = element.getBoundingClientRect();
  const { paddingLeft, paddingTop } = getComputedStyle(element);
  return { x: left + Number.parseFloat(paddingLeft), y: top + Number.parseFloat(paddingTop) };
};

/** What is left of the way. Sideways goes first and then up, which bends the path like a throw. */
const left = (part: number): Point => ({ x: (1 - part) ** 5, y: (1 - part) ** 3 });

function end() {
  if (!flight) return;
  const { message, giveUp, onLanded } = flight;
  flight = null;
  clearTimeout(giveUp);
  message?.style.removeProperty("translate");
  onLanded();
}

/** Call it while the words are still in the text box. `onLanded` runs once, also if nothing flew. */
export function takeOff(box: HTMLElement | null, onLanded: () => void) {
  end();
  const isStill = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!box || !isHandheld() || isStill) return onLanded();
  flight = {
    at: wordsAt(box),
    moved: NONE,
    shownAt: 0,
    giveUp: window.setTimeout(end, TOO_LATE),
    onLanded,
  };
}

/**
 * The place is looked up again in every frame, because the list scrolls and grows during the
 * flight. The words go on from where they are, so a place that moves only bends the path.
 */
function fly(now: number) {
  if (!flight?.message || flight.startedAt === undefined) return;
  const { message, at, moved, startedAt, shownAt } = flight;
  const part = Math.min(1, (now - startedAt) / TIME);
  if (part === 1) return end();
  if (message.isConnected) {
    const drawn = wordsAt(message);
    const place = { x: drawn.x - moved.x, y: drawn.y - moved.y };
    const before = left(shownAt);
    const after = left(part);
    const next = {
      x: ((at.x - place.x) * after.x) / before.x,
      y: ((at.y - place.y) * after.y) / before.y,
    };
    message.style.translate = `${next.x}px ${next.y}px`;
    flight.moved = next;
    flight.at = { x: place.x + next.x, y: place.y + next.y };
    flight.shownAt = part;
  }
  requestAnimationFrame(fly);
}

function land(message: HTMLElement) {
  if (!flight || flight.message === message) return;
  const isFirst = flight.message === undefined;
  flight.message?.style.removeProperty("translate");
  flight.message = message;
  flight.moved = NONE;
  const drawn = wordsAt(message);
  // The saved message takes over in the same frame, before it is painted in its own place.
  flight.moved = { x: flight.at.x - drawn.x, y: flight.at.y - drawn.y };
  message.style.translate = `${flight.moved.x}px ${flight.moved.y}px`;
  if (!isFirst) return;
  clearTimeout(flight.giveUp);
  flight.startedAt = performance.now();
  requestAnimationFrame(fly);
}

/** Moves a message that was just sent from the text box to its place in the story. */
export function useSendFlight(
  list: RefObject<HTMLElement | null>,
  isSending: boolean,
  lastUserId: string | undefined,
) {
  const known = useRef(lastUserId);
  useLayoutEffect(() => {
    const isNew = known.current !== lastUserId;
    known.current = lastUserId;
    if (!isSending && (!isNew || !lastUserId)) return;
    const saved = `[data-message-id="${CSS.escape(lastUserId ?? "")}"]`;
    const find = (what: string) => list.current?.querySelector<HTMLElement>(what);
    // Only a bubble has a box that moves. In the other styles the words move by themselves.
    const message = isSending
      ? find("[data-sending]")
      : (find(`${saved} [data-hold]`) ?? find(`${saved} [data-words]`));
    if (message) land(message);
  }, [list, isSending, lastUserId]);
}
