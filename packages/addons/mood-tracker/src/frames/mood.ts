import { defineFrame, type FrameApi } from "@thelazyinn/sdk";
import {
  CENTER,
  corner,
  curves,
  direction,
  dragFrom,
  fitted,
  HEIGHT,
  MAP,
  onMap,
  outline,
  type Point,
  RADIUS,
  valueAt,
  WIDTH,
} from "./geometry.js";

type Stat = { name: string; value: number; change: number };
type Moment = Point & { word: string };
type Drawing = { chatId: string; key: string; name: string; stats: Stat[]; trail: Moment[] };

const SVG = "http://www.w3.org/2000/svg";
const MOVE_TIME = 600;
/** Arrow keys are saved once they rest. */
const KEYS_REST = 300;
const LABEL_SIZE = 11.5;

function make(tag: string, attributes: Record<string, string | number> = {}, text?: string) {
  const element = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  if (text !== undefined) element.textContent = text;
  return element;
}

function button(label: string, onPress: () => void): HTMLButtonElement {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = label;
  element.onclick = onPress;
  return element;
}

/** Comes from this addon's own main code, so its shape is known. */
const asDrawing = (data: unknown): Drawing | null =>
  typeof data === "object" && data !== null && "stats" in data ? (data as Drawing) : null;

export default defineFrame((frame: FrameApi) => {
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let drawing = asDrawing(frame.data);
  /** What is on the screen now, on its way to the values in `drawing`. */
  let shown = drawing?.stats.map((stat) => stat.value) ?? [];
  let held: number | null = null;
  /** Came in while a finger held a corner. */
  let missed: unknown;
  let moving = 0;
  let waiting: { index: number; timer: ReturnType<typeof setTimeout> } | null = null;
  const pen = document.createElement("canvas").getContext("2d");
  if (pen) pen.font = `500 ${LABEL_SIZE}px ui-sans-serif, system-ui, sans-serif`;
  const measure = (text: string) => pen?.measureText(text).width ?? 0;

  const paint = () => {
    for (const [name, color] of Object.entries(frame.theme)) {
      if (name !== "mode") document.documentElement.style.setProperty(`--${name}`, color);
    }
  };

  const tabs = document.createElement("nav");
  const show = (view: "stats" | "map") => {
    document.body.dataset.view = view;
    statsTab.setAttribute("aria-pressed", String(view === "stats"));
    mapTab.setAttribute("aria-pressed", String(view === "map"));
  };
  const statsTab = button("Stats", () => show("stats"));
  const mapTab = button("Mood map", () => show("map"));
  tabs.append(statsTab, mapTab);

  const box = `0 0 ${WIDTH} ${HEIGHT}`;
  const hexagon = make("svg", { viewBox: box, class: "stats" }) as SVGSVGElement;
  const map = make("svg", { viewBox: box, class: "map", role: "img" }) as SVGSVGElement;
  const panes = document.createElement("main");
  panes.append(hexagon, map);
  document.body.append(tabs, panes);

  const shape = make("polygon", { class: "shape" });
  let handles: SVGElement[] = [];
  let figures: SVGElement[] = [];

  const place = () => {
    const points = shown.map((value, i) => corner(i, shown.length, value));
    shape.setAttribute("points", outline(points));
    points.forEach((point, i) => {
      handles[i]?.setAttribute("transform", `translate(${point.x} ${point.y})`);
      handles[i]?.setAttribute("aria-valuenow", String(Math.round(shown[i] ?? 0)));
      const figure = figures[i];
      if (figure) figure.textContent = String(Math.round(shown[i] ?? 0));
    });
  };

  const move = () => {
    cancelAnimationFrame(moving);
    const from = [...shown];
    const to = drawing?.stats.map((stat) => stat.value) ?? [];
    if (still.matches || from.length !== to.length || from.every((value, i) => value === to[i])) {
      shown = to;
      place();
      return;
    }
    const start = performance.now();
    const step = (now: number) => {
      const part = Math.min(1, Math.max(0, (now - start) / MOVE_TIME));
      const eased = 1 - (1 - part) ** 4;
      shown = to.map((value, i) => (from[i] ?? value) + (value - (from[i] ?? value)) * eased);
      place();
      if (part < 1) moving = requestAnimationFrame(step);
    };
    moving = requestAnimationFrame(step);
  };

  const set = (index: number, value: number): boolean => {
    const stat = drawing?.stats[index];
    if (!stat || stat.value === value) return false;
    stat.value = value;
    stat.change = 0;
    shown[index] = value;
    place();
    return true;
  };
  const post = (index: number) => {
    const stat = drawing?.stats[index];
    if (!drawing || !stat) return;
    const { chatId, key } = drawing;
    frame.post({ chatId, key, stat: stat.name, value: stat.value });
  };
  const flush = () => {
    if (!waiting) return;
    clearTimeout(waiting.timer);
    const { index } = waiting;
    waiting = null;
    post(index);
    // A picture of the same person is older than what was just sent.
    const next = asDrawing(missed);
    missed = undefined;
    if (next && next.key !== drawing?.key) update(next);
  };

  const holdable = (handle: SVGElement, index: number, count: number) => {
    const at = (event: PointerEvent) => {
      const matrix = hexagon.getScreenCTM()?.inverse();
      if (!matrix) return shown[index] ?? 0;
      return valueAt(
        new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix),
        index,
        count,
      );
    };
    let follow = dragFrom({ x: 0, y: 0 }, 0);
    const meant = (event: PointerEvent) =>
      follow({ x: event.clientX, y: event.clientY }, at(event));
    handle.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      flush();
      cancelAnimationFrame(moving);
      shown = drawing?.stats.map((stat) => stat.value) ?? [];
      held = index;
      follow = dragFrom({ x: event.clientX, y: event.clientY }, at(event) - (shown[index] ?? 0));
      handle.setPointerCapture(event.pointerId);
      handle.classList.add("held");
    });
    handle.addEventListener("pointermove", (event) => {
      if (held !== index) return;
      const value = meant(event);
      if (value === undefined) return;
      shown[index] = value;
      place();
    });
    const letGo = (event: PointerEvent, isKept: boolean) => {
      if (held !== index) return;
      held = null;
      handle.classList.remove("held");
      const value = meant(event);
      if (isKept && value !== undefined && set(index, value)) post(index);
      if (missed !== undefined) update(missed);
      else move();
      missed = undefined;
    };
    handle.addEventListener("pointerup", (event) => letGo(event, true));
    handle.addEventListener("pointercancel", (event) => letGo(event, false));
    handle.addEventListener("keydown", (event) => {
      const step = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const now = drawing?.stats[index]?.value ?? 0;
      if (waiting && waiting.index !== index) flush();
      if (!set(index, Math.min(100, Math.max(0, now + step * (event.shiftKey ? 10 : 2))))) return;
      if (waiting) clearTimeout(waiting.timer);
      waiting = { index, timer: setTimeout(flush, KEYS_REST) };
    });
    handle.addEventListener("blur", flush);
  };

  const drawStats = (stats: Stat[]) => {
    const count = stats.length;
    const rings = [100, 66, 33].map((value) =>
      make("polygon", {
        class: "ring",
        points: outline(stats.map((_, i) => corner(i, count, value))),
      }),
    );
    const spokes = stats.map((_, i) => {
      const end = corner(i, count, 100);
      return make("line", { class: "ring", x1: CENTER.x, y1: CENTER.y, x2: end.x, y2: end.y });
    });
    figures = [];
    const labels = stats.map((stat, i) => {
      const to = direction(i, count);
      const side = Math.abs(to.x) < 0.1 ? "middle" : to.x > 0 ? "start" : "end";
      const x = CENTER.x + to.x * (RADIUS + 12);
      const y = CENTER.y + to.y * (RADIUS + (side === "middle" ? 15 : 12));
      const label = make("text", { class: "label", x, y, "text-anchor": side });
      const room = side === "middle" ? WIDTH / 2 : (side === "start" ? WIDTH - x : x) - 3;
      const { text, size } = fitted(stat.name, room, LABEL_SIZE, measure);
      label.append(make("tspan", { style: `font-size:${size}px` }, text));
      const second = side === "middle" ? make("tspan", { dx: 5 }) : make("tspan", { x, dy: 13 });
      second.setAttribute("class", "value");
      figures.push(second);
      label.append(second);
      if (stat.change !== 0) {
        const isUp = stat.change > 0;
        label.append(
          make(
            "tspan",
            { class: "change", dx: 4, "aria-label": isUp ? "rose" : "fell" },
            `${isUp ? "▲" : "▼"}${Math.abs(stat.change)}`,
          ),
        );
      }
      return label;
    });
    handles = stats.map((stat, i) => {
      const handle = make("g", {
        class: "handle",
        role: "slider",
        tabindex: 0,
        "aria-label": stat.name,
        "aria-valuemin": 0,
        "aria-valuemax": 100,
      });
      handle.append(
        make("circle", { class: "reach", r: 16 }),
        make("circle", { class: "dot", r: 4 }),
      );
      holdable(handle, i, count);
      return handle;
    });
    hexagon.replaceChildren(...rings, ...spokes, shape, ...labels, ...handles);
  };

  const drawMap = (name: string, trail: Moment[]) => {
    const { left, top, right, bottom } = MAP;
    const middle = { x: (left + right) / 2, y: (top + bottom) / 2 };
    const glow = make("defs");
    const corners = [
      ["angry", left, top],
      ["bright", right, top],
      ["low", left, bottom],
      ["easy", right, bottom],
    ] as const;
    for (const [id, cx, cy] of corners) {
      const gradient = make("radialGradient", {
        id,
        gradientUnits: "userSpaceOnUse",
        cx,
        cy,
        r: 190,
      });
      gradient.append(
        make("stop", { offset: 0, class: `${id} near` }),
        make("stop", { offset: 1, class: `${id} far` }),
      );
      glow.append(gradient);
    }
    const area = { x: left, y: top, width: right - left, height: bottom - top, rx: 14 };
    const points = trail.map(onMap);
    const now = trail.at(-1);
    const here = points.at(-1);
    const said = make("text", { class: "said" });
    const say = (moment: Moment, at: Point) => {
      said.textContent = moment.word;
      const isRight = at.x > middle.x + 40;
      said.setAttribute("x", String(at.x + (isRight ? -13 : 13)));
      said.setAttribute("y", String(at.y + 4));
      said.setAttribute("text-anchor", isRight ? "end" : "start");
    };
    const age = (i: number) => 0.18 + 0.6 * ((i + 1) / points.length);
    const past = points.slice(0, -1).map((point, i) => {
      const dot = make("g", { transform: `translate(${point.x} ${point.y})` });
      dot.append(
        make("circle", { class: "reach", r: 9 }),
        make("circle", { class: "past", r: 2.5, opacity: age(i) }),
      );
      dot.addEventListener("pointerenter", () => say(trail[i] as Moment, point));
      dot.addEventListener("pointerleave", () => now && here && say(now, here));
      return dot;
    });
    map.setAttribute("aria-label", now ? `${name} feels ${now.word}` : `${name}'s mood`);
    map.replaceChildren(
      glow,
      make("rect", { ...area, class: "ground" }),
      ...corners.map(([id]) => make("rect", { ...area, fill: `url(#${id})` })),
      make("line", { class: "axis", x1: left, x2: right, y1: middle.y, y2: middle.y }),
      make("line", { class: "axis", x1: middle.x, x2: middle.x, y1: top, y2: bottom }),
      make("text", { class: "end", x: middle.x, y: top + 14, "text-anchor": "middle" }, "Intense"),
      make("text", { class: "end", x: middle.x, y: bottom - 7, "text-anchor": "middle" }, "Calm"),
      make("text", { class: "end", x: left + 8, y: middle.y - 6 }, "Unpleasant"),
      make(
        "text",
        { class: "end", x: right - 8, y: middle.y - 6, "text-anchor": "end" },
        "Pleasant",
      ),
      ...curves(points).map((d, i) => make("path", { class: "trail", d, opacity: age(i) })),
      ...past,
    );
    if (now && here) {
      const at = { cx: here.x, cy: here.y };
      map.append(
        make("circle", { ...at, class: "halo", r: 13 }),
        make("circle", { ...at, class: "now", r: 5.5 }),
        said,
      );
      say(now, here);
    }
  };

  const update = (data: unknown) => {
    const next = asDrawing(data);
    if (!next) return;
    if (held !== null || waiting) {
      missed = data;
      return;
    }
    const isSamePerson = drawing?.key === next.key;
    const focused = handles.indexOf(document.activeElement as unknown as SVGElement);
    drawing = structuredClone(next);
    if (!isSamePerson || shown.length !== next.stats.length) {
      shown = next.stats.map((stat) => stat.value);
    }
    drawStats(drawing.stats);
    drawMap(drawing.name, drawing.trail);
    place();
    move();
    if (focused >= 0) handles[focused]?.focus();
  };

  paint();
  show("stats");
  update(frame.data);
  frame.onMessage(update);
  frame.on("theme.changed", paint);
});
