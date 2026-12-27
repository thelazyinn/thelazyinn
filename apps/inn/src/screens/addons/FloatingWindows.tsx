import type { OpenWindowInfo } from "@thelazyinn/core";
import { PanelLeft, PanelRight } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ask } from "../../lib/engine";
import { cx, IconButton } from "../../ui/controls";
import { WindowHeader } from "./WindowFrame";
import {
  type Beside,
  fitRect,
  placeBeside,
  type Rect,
  type Side,
  type Spot,
  sideForNew,
  sideUnder,
} from "./windowLogic";
import { useWindowSlot } from "./windowSlots";

const SPOTS = "addon-window-spots";
const SMALLEST = { width: 240, height: 160 };

/** Which windows stand beside the story, on this device. `null` is one the person placed freely. */
function readSpots(): Record<string, Saved | null> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(SPOTS) ?? "{}");
    return typeof saved === "object" && saved !== null ? (saved as Record<string, Saved>) : {};
  } catch {
    return {};
  }
}

const sizeOf = (win: OpenWindowInfo) => ({
  width: win.rect?.width ?? win.width ?? 320,
  height: win.rect?.height ?? win.height ?? 380,
});

const spotKey = (win: OpenWindowInfo) => `${win.addonId}/${win.id}`;
/** Sizes and free places belong to one story. */
const rectKey = (win: OpenWindowInfo) => `${win.chatId ?? ""}/${spotKey(win)}`;

/** The story's area and how wide its text is, as they change. */
function useStage() {
  const stage = useWindowSlot("stage");
  const column = useWindowSlot("column");
  const [area, setArea] = useState<{ stage: Rect; column: number } | null>(null);
  useLayoutEffect(() => {
    if (!stage || !column) return setArea(null);
    const measure = () => {
      const { x, y, width, height } = stage.getBoundingClientRect();
      setArea({ stage: { x, y, width, height }, column: column.offsetWidth });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    observer.observe(column);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [stage, column]);
  return { element: stage, area };
}

type Grab = {
  key: string;
  pointerId: number;
  kind: "move" | "resize";
  from: { x: number; y: number };
  rect: Rect;
  /** The corner that is pulled, for a window whose other edge stands against the side. */
  isLeftCorner: boolean;
  now: Rect;
};

type Saved = Spot & { isSized?: boolean };

/** Floating windows on anything bigger than a phone: beside the story, or wherever they're put. */
export function FloatingWindows({
  windows,
  app,
  onClose,
  children,
}: {
  windows: readonly OpenWindowInfo[];
  app: { width: number; height: number };
  onClose: (win: OpenWindowInfo) => void;
  children: (win: OpenWindowInfo) => ReactNode;
}) {
  const { element, area } = useStage();
  const [spots, setSpots] = useState(readSpots);
  const [rects, setRects] = useState<Record<string, Rect>>({});
  const [held, setGrab] = useState<Grab | null>(null);
  // The addon can close a window, or the story can change, while it is being dragged.
  const isGone = held !== null && !windows.some((win) => rectKey(win) === held.key);
  const grab = isGone ? null : held;
  useEffect(() => {
    if (isGone) setGrab(null);
  }, [isGone]);

  const beside = useMemo(() => {
    const list: Beside[] = [];
    if (!area) return list;
    windows.forEach((win, index) => {
      const key = spotKey(win);
      const size = rects[rectKey(win)] ?? sizeOf(win);
      const spot = spots[key];
      // One that was placed by hand before windows stood beside the story stays where it was.
      if (spot === null || (spot === undefined && win.rect)) return;
      list.push({
        key,
        width: size.width,
        height: size.height,
        ...(spot ?? { side: sideForNew(area.stage, size.height, list), y: 10_000 + index }),
      });
    });
    return list;
  }, [windows, area, spots, rects]);
  const placed = useMemo(
    () => (area ? placeBeside(area.stage, area.column, beside) : null),
    [area, beside],
  );

  const left = placed?.room.left ?? 0;
  const right = placed?.room.right ?? 0;
  useLayoutEffect(() => {
    if (!element) return;
    element.style.setProperty("--room-left", `${left}px`);
    element.style.setProperty("--room-right", `${right}px`);
    return () => {
      element.style.removeProperty("--room-left");
      element.style.removeProperty("--room-right");
    };
  }, [element, left, right]);

  const rectOf = (win: OpenWindowInfo, index: number): Rect => {
    const key = spotKey(win);
    if (grab?.key === rectKey(win)) return grab.now;
    const own = placed?.rects.get(key);
    if (own) return own;
    const size = sizeOf(win);
    return fitRect(
      rects[rectKey(win)] ?? {
        ...size,
        x: win.rect?.x ?? app.width - size.width - 32 - index * 24,
        y: win.rect?.y ?? 72 + index * 24,
      },
      app,
    );
  };

  const put = (win: OpenWindowInfo, spot: Saved | null, rect: Rect) => {
    // With no story open there is nothing to stand beside, so that says nothing about the side.
    if (area) {
      const next = { ...readSpots(), [spotKey(win)]: spot };
      localStorage.setItem(SPOTS, JSON.stringify(next));
      setSpots(next);
    }
    setRects((before) => ({ ...before, [rectKey(win)]: rect }));
    void ask("addons.saveWindowRect", { addonId: win.addonId, id: win.id, rect }).catch((error) =>
      console.error("Couldn't save where a window is", error),
    );
  };

  const target =
    grab?.kind === "move" && area ? sideUnder(grab.now, area.stage, area.column) : null;

  const begin = (
    event: React.PointerEvent,
    win: OpenWindowInfo,
    kind: Grab["kind"],
    rect: Rect,
  ) => {
    if (grab || event.button !== 0 || (event.target as Element).closest("button")) return;
    // Keeps hearing the pointer while it is over an addon's own frame.
    event.currentTarget.setPointerCapture(event.pointerId);
    setGrab({
      key: rectKey(win),
      pointerId: event.pointerId,
      kind,
      from: { x: event.clientX, y: event.clientY },
      rect,
      isLeftCorner: beside.find((one) => one.key === spotKey(win))?.side === "right",
      now: rect,
    });
  };
  const move = (event: React.PointerEvent) => {
    if (grab?.pointerId !== event.pointerId) return;
    const dx = event.clientX - grab.from.x;
    const dy = event.clientY - grab.from.y;
    const { rect } = grab;
    if (grab.kind === "move") {
      return setGrab({ ...grab, now: fitRect({ ...rect, x: rect.x + dx, y: rect.y + dy }, app) });
    }
    const width = Math.max(SMALLEST.width, rect.width + (grab.isLeftCorner ? -dx : dx));
    const height = Math.max(SMALLEST.height, rect.height + dy);
    const x = grab.isLeftCorner ? rect.x + rect.width - width : rect.x;
    setGrab({ ...grab, now: fitRect({ x, y: rect.y, width, height }, app) });
  };
  const end = (event: React.PointerEvent, win: OpenWindowInfo) => {
    if (grab?.pointerId !== event.pointerId) return;
    setGrab(null);
    const { now, rect, kind } = grab;
    const key = spotKey(win);
    if (now === rect) return;
    const spot = beside.find((one) => one.key === key);
    if (kind === "resize") {
      return put(win, spot ? { side: spot.side, y: spot.y, isSized: true } : null, now);
    }
    // Where it stands beside the story has its own width, so the window keeps the one it had.
    const { width, height } = rects[rectKey(win)] ?? sizeOf(win);
    put(win, target && { ...spots[key], side: target, y: now.y }, { ...now, width, height });
  };

  return (
    <>
      {target && area && <SnapHint stage={area.stage} side={target} width={grab?.now.width ?? 0} />}
      {windows.map((win, index) => {
        const key = spotKey(win);
        const rect = rectOf(win, index);
        const side = beside.find((one) => one.key === key)?.side;
        const isHeld = grab?.key === rectKey(win);
        const { width, height } = rects[rectKey(win)] ?? sizeOf(win);
        const other: Side = side === "right" ? "left" : "right";
        return (
          <section
            key={win.key}
            role="dialog"
            aria-label={`${win.title}, from ${win.addonName}`}
            style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
            className={cx(
              "inn-addon-window fixed flex flex-col overflow-hidden rounded-card border border-line bg-card",
              side && !isHeld
                ? "z-30 shadow-[var(--shadow-card)]"
                : "z-40 shadow-[var(--shadow-float)]",
            )}
          >
            <WindowHeader
              win={win}
              onClose={() => onClose(win)}
              onPointerDown={(event) => begin(event, win, "move", rect)}
              onPointerMove={move}
              onPointerUp={(event) => end(event, win)}
              onPointerCancel={(event) => {
                if (grab?.pointerId === event.pointerId) setGrab(null);
              }}
              className={cx("touch-none select-none", isHeld ? "cursor-grabbing" : "cursor-grab")}
            >
              {area && (
                <IconButton
                  label={side ? `Move to the ${other}` : "Put beside the story"}
                  size="sm"
                  onClick={() =>
                    put(win, { ...spots[key], side: other, y: rect.y }, { ...rect, width, height })
                  }
                >
                  {other === "left" ? <PanelLeft /> : <PanelRight />}
                </IconButton>
              )}
            </WindowHeader>
            {children(win)}
            <div
              aria-hidden
              onPointerDown={(event) => begin(event, win, "resize", rect)}
              onPointerMove={move}
              onPointerUp={(event) => end(event, win)}
              onPointerCancel={(event) => {
                if (grab?.pointerId === event.pointerId) setGrab(null);
              }}
              className={cx(
                "absolute bottom-0 size-4 touch-none",
                side === "right" ? "left-0 cursor-nesw-resize" : "right-0 cursor-nwse-resize",
              )}
            />
          </section>
        );
      })}
    </>
  );
}

/** Shows that letting go here puts the window beside the story. */
function SnapHint({ stage, side, width }: { stage: Rect; side: Side; width: number }) {
  const [isShown, setShown] = useState(false);
  const wide = useRef(Math.max(240, Math.min(440, width))).current;
  useEffect(() => setShown(true), []);
  return (
    <div
      aria-hidden
      style={{
        top: stage.y + 16,
        height: stage.height - 32,
        width: wide,
        left: side === "left" ? stage.x + 16 : stage.x + stage.width - 16 - wide,
      }}
      className={cx(
        "fixed z-30 rounded-card border border-dashed border-primary/60 bg-primary/8 transition-opacity duration-150",
        isShown ? "opacity-100" : "opacity-0",
      )}
    />
  );
}
