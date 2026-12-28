import { X } from "lucide-react";
import { AnimatePresence, animate, useReducedMotion } from "motion/react";
import * as m from "motion/react-m";
import { type RefObject, useEffect, useRef } from "react";
import { useIsWide, useQuery } from "../../lib/engine";
import { usePlace } from "../../lib/nav";
import { useSettings } from "../../lib/settings";
import { endTour, nextPage, reachStep, showStep, TOUR, useTour, whereIs } from "../../lib/tour";
import { Button, cx, IconButton } from "../../ui/controls";
import { Glass } from "../../ui/glass";
import { fade, settle } from "../../ui/motion";
import { type Box, between, grown, placeCard } from "./placing";

const RING = 6;
/** How much larger the frame is when it first closes in on something. */
const FIRST = 32;

const findMark = (mark: string): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>(`[data-tour="${mark}"]`)].find(
    (element) => element.getClientRects().length > 0,
  );

/**
 * Moves the frame and the card to what a step points at, and keeps them there while the page
 * scrolls, loads and changes. It writes to the elements itself: a render for each picture of the
 * movement would be too slow.
 */
function useSpotlight(
  marks: readonly string[],
  ring: RefObject<HTMLDivElement | null>,
  card: RefObject<HTMLElement | null>,
  bottom: number,
) {
  const isReduced = useReducedMotion() === true;
  const shown = useRef<{ box: Box; at: { top: number; left: number } } | null>(null);
  useEffect(() => {
    let frame = 0;
    let mark: HTMLElement | undefined;
    let from = shown.current;
    let progress = 1;
    let glide: { stop: () => void } | undefined;
    const look = () => {
      frame = requestAnimationFrame(look);
      const frameElement = ring.current;
      const cardElement = card.current;
      if (!frameElement || !cardElement) return;
      const screen = { width: window.innerWidth, height: window.innerHeight, bottom };
      let next: HTMLElement | undefined;
      for (const name of marks) next ??= findMark(name);
      const rect = next?.getBoundingClientRect();
      if (!next || !rect) {
        // The page is still opening. The frame waits where it was.
        if (shown.current) return;
        const at = placeCard(null, cardElement.offsetHeight, screen);
        cardElement.style.transform = `translate(${at.left}px, ${at.top}px)`;
        frameElement.style.opacity = "0";
        return;
      }
      const target = grown(rect, RING);
      const at = placeCard(target, cardElement.offsetHeight, screen);
      if (next !== mark) {
        mark = next;
        frameElement.style.borderRadius = `calc(${getComputedStyle(next).borderTopLeftRadius} + ${RING}px)`;
        if (at.isCovering || rect.top < 72 || rect.bottom > screen.height) {
          next.scrollIntoView({ block: "center", behavior: isReduced ? "instant" : "smooth" });
        }
        glide?.stop();
        from = shown.current ?? { box: grown(target, FIRST), at };
        progress = isReduced ? 1 : 0;
        if (!isReduced) {
          glide = animate(0, 1, {
            ...settle,
            onUpdate: (value) => {
              progress = value;
            },
          });
        }
      }
      const box = from ? between(from.box, target, progress) : target;
      const place = from
        ? {
            top: from.at.top + (at.top - from.at.top) * progress,
            left: from.at.left + (at.left - from.at.left) * progress,
          }
        : at;
      shown.current = { box, at: place };
      frameElement.style.opacity = "1";
      frameElement.style.width = `${box.width}px`;
      frameElement.style.height = `${box.height}px`;
      frameElement.style.transform = `translate(${box.left}px, ${box.top}px)`;
      cardElement.style.transform = `translate(${place.left}px, ${place.top}px)`;
    };
    look();
    return () => {
      cancelAnimationFrame(frame);
      glide?.stop();
    };
  }, [marks, ring, card, bottom, isReduced]);
}

/**
 * The guided walkthrough. It points at the real controls and never blocks them, so someone can do
 * what it talks about while it waits. `hasBar` is true where the tab bar floats at the bottom.
 */
export function Tour({ hasBar }: { hasBar: boolean }) {
  const step = useTour();
  const place = usePlace();
  const isWide = useIsWide();
  const where = step === null ? null : whereIs(step, place, isWide);
  const isLast = step === TOUR.length - 1;
  useEffect(() => {
    if (step === null) return;
    if (where === "next") reachStep(nextPage(step));
    if (where === "in a story" && isLast) endTour();
  }, [step, where, isLast]);
  return (
    <AnimatePresence>
      {step !== null && (where === "here" || where === "next") && (
        <Spotlight key="spotlight" index={step} hasBar={hasBar} />
      )}
      {step !== null && where === "elsewhere" && (
        <WayBack key="back" index={step} hasBar={hasBar} />
      )}
    </AnimatePresence>
  );
}

function useIsDone(index: number): boolean {
  const settings = useSettings();
  const { data: connections } = useQuery("connections.list", undefined, ["connections"]);
  return (
    TOUR[index]?.isDone?.({
      hasConnection: (connections?.length ?? 0) > 0,
      hasModel: settings?.mainModel != null,
      hasHelper: settings?.helperModel != null,
      hasDecider: settings?.decisionModel != null,
    }) ?? true
  );
}

function Spotlight({ index, hasBar }: { index: number; hasBar: boolean }) {
  const step = TOUR[index] as (typeof TOUR)[number];
  const ring = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLElement>(null);
  const isDone = useIsDone(index);
  const isLast = index === TOUR.length - 1;
  useEffect(() => card.current?.focus({ preventScroll: true }), []);
  useSpotlight(step.marks, ring, card, hasBar ? 104 : 16);
  return (
    <m.div
      className="inn-tour pointer-events-none fixed inset-0 z-35 overflow-hidden"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={fade}
    >
      <div
        ref={ring}
        aria-hidden
        className="absolute top-0 left-0 opacity-0 ring-2 ring-primary shadow-[0_0_0_200vmax_var(--inn-scrim)]"
      />
      <section
        ref={card}
        aria-label={`Tour, step ${index + 1} of ${TOUR.length}`}
        aria-live="polite"
        tabIndex={-1}
        onKeyDown={(event) => event.key === "Escape" && endTour()}
        className="pointer-events-auto absolute top-0 left-0 outline-none w-[min(22rem,calc(100vw-1.5rem))]"
      >
        <Glass
          isPanel
          plain="border border-hairline bg-card shadow-[var(--shadow-float)]"
          className="rounded-panel p-4"
        >
          <m.div key={index} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={fade}>
            <div className="flex items-start gap-2">
              <h2 className="min-w-0 flex-1 text-base font-semibold tracking-tight">
                {step.title}
              </h2>
              <IconButton label="End the tour" size="xs" onClick={endTour}>
                <X />
              </IconButton>
            </div>
            <p className="mt-1 text-sm text-muted text-pretty">
              {isDone && step.doneText ? step.doneText : step.text}
            </p>
          </m.div>
          <div className="mt-3.5 flex items-center gap-2">
            <span className="flex-1 text-xs text-muted tabular-nums">
              {index + 1} of {TOUR.length}
            </span>
            {index > 0 && (
              <Button look="quiet" size="sm" onClick={() => showStep(index - 1)}>
                Back
              </Button>
            )}
            <Button
              look={isDone ? "primary" : "soft"}
              size="sm"
              onClick={() => (isLast ? endTour() : showStep(index + 1))}
            >
              {isLast ? "Done" : isDone ? "Next" : "Not now"}
            </Button>
          </div>
        </Glass>
      </section>
    </m.div>
  );
}

/** Stays while someone looks at another page in the middle of the tour. */
function WayBack({ index, hasBar }: { index: number; hasBar: boolean }) {
  return (
    <m.div
      className={cx(
        "pointer-events-none fixed inset-x-0 z-35 flex justify-center",
        hasBar ? "bottom-[calc(4.75rem+var(--inn-float-bottom))]" : "bottom-5",
      )}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 12 }}
      transition={settle}
    >
      <Glass
        isPanel
        plain="border border-hairline bg-card shadow-[var(--shadow-float)]"
        className="pointer-events-auto flex items-center gap-1 rounded-full p-1"
      >
        <Button look="quiet" size="sm" className="rounded-full" onClick={() => showStep(index)}>
          Back to the tour
        </Button>
        <IconButton label="End the tour" size="sm" className="rounded-full" onClick={endTour}>
          <X />
        </IconButton>
      </Glass>
    </m.div>
  );
}
