import atlas from "./art/atlas.json";
import { handwriting } from "./foley";
import { ROOMS } from "./rooms";
import { enterRoom, play, setAway, stopWriting, wakeSound, write } from "./sound";

/**
 * Walks through the paper rooms. Everything is a finished picture, drawn on one canvas and only when
 * something has changed: every frame while you walk or drag, a few times a second while a room is
 * just being itself, and not at all when nobody is looking.
 */

/** Characters move twelve times a second, like stop-motion puppets. */
const STEP = 1000 / 12;
/** A resting room is redrawn this often, and stops when nobody has touched the page for a while. */
const REST = 1000 / 6;
const PATIENCE = 45_000;
/** The part of each room's scroll that stays put before the walk to the next door begins. */
const STAY = 0.42;
const CENTER = [800, 560] as const;
/** The doorway with its paper edge. Rooms further in only show through here. */
const DOORWAY = [672, 336, 256, 442] as const;

export type Pose = { x: number; y: number; turn: number; sx: number; sy: number; fade: number };
type Spot = { x?: number; y?: number; turn?: number };
export type ThingSpec = {
  id: string;
  /** The picture it wears. Defaults to its id. */
  art?: string;
  /** How far it stands from the back wall: 0 is on the wall, 0.5 is close to you. */
  z: number;
  /** Where it starts, away from where it was drawn. */
  start?: Spot & { size?: number; flip?: boolean };
  /** Hangs from its top instead of standing on its foot. */
  hangs?: boolean;
  /** Shown on a small sign when a mouse or a keyboard is on it. Its button is no larger than itself. */
  title?: string;
  /** Swings open with the front door. */
  hinged?: boolean;
  /** Not there until something shows it. */
  hidden?: boolean;
  idle?: (time: number) => Partial<Pose>;
  /** What a press does, and its name for a screen reader. */
  label?: string;
  press?: (room: Room, thing: Thing) => void | Promise<void>;
  drag?: {
    /** The picture while it lies around, before it is picked up. */
    lying?: string;
    /** Where its middle should end up. Defaults to where it was drawn. */
    goal?: readonly [number, number];
    /** Counts as put away when dropped this close to that. */
    near?: number;
    place?: (room: Room, thing: Thing) => void | Promise<void>;
    /** For a tool that works while it moves, and goes back when let go. */
    move?: (room: Room, thing: Thing) => void;
    /** For something on a string: it swings and settles. */
    swings?: boolean;
  };
  /** Starts empty and shows its picture where it has been painted. */
  canvas?: boolean;
};
export type RoomSpec = {
  name: string;
  /** The middle of what matters here, for screens too narrow to show the whole room. */
  focus: number;
  /** Where its tallest furniture ends, for fitting it under the words on a narrow screen. */
  top?: number;
  things: ThingSpec[];
  /** Where the signs hang on the door frame: across, for going back and going in, and down. */
  signs?: readonly [number, number, number];
  /** Paper tags beside things worth touching. Each goes once its thing is used, and may wait for a note. */
  tags: { on: string; text: string; after?: string }[];
  rain?: { box?: readonly [number, number, number, number]; on: boolean };
};

type Sprite = { box: number[]; at: number[] };
const SHEETS = atlas.sheets as unknown as Record<string, Record<string, Sprite>>;
const PAINTS = atlas.rooms;
const FILES = import.meta.glob<string>("./art/*.webp", {
  eager: true,
  query: "?url",
  import: "default",
});
const clamp = (n: number, low = 0, high = 1) => Math.max(low, Math.min(high, n));
const smooth = (n: number) => n * n * (3 - 2 * n);
const EASE = {
  out: (t: number) => 1 - (1 - t) ** 3,
  in: (t: number) => t * t,
  spring: (t: number) => 1 - (1 - t) ** 3 * Math.cos(t * 7),
  line: (t: number) => t,
};
const calm = matchMedia("(prefers-reduced-motion: reduce)");
/** The same phones as in landing.css. */
const sideways = matchMedia("(min-aspect-ratio: 95 / 100) and (max-height: 31rem)");

export class Thing {
  x = 0;
  y = 0;
  turn = 0;
  sx = 1;
  sy = 1;
  fade = 1;
  /** How far it has unfolded from the page. */
  pop = 0;
  art: string;
  size: number;
  shown: boolean;
  placed = false;
  /** Touched at least once, so its tag has done its job. */
  used = false;
  dropped = 0;
  held = false;
  button: HTMLButtonElement | undefined;
  readonly home: { x: number; y: number; turn: number };
  /** For a painting: where the brush has been, and the light it is painted in. */
  mask: CanvasRenderingContext2D | undefined;
  tint = "";
  dabs = new Set<string>();

  constructor(
    readonly spec: ThingSpec,
    readonly room: Room,
  ) {
    this.art = spec.drag?.lying ?? spec.art ?? spec.id;
    this.size = spec.start?.size ?? 1;
    this.shown = !spec.hidden;
    this.home = { x: spec.start?.x ?? 0, y: spec.start?.y ?? 0, turn: spec.start?.turn ?? 0 };
    Object.assign(this, this.home);
  }
  get sprite(): Sprite {
    const found = SHEETS[this.room.spec.name]?.[this.art] ?? SHEETS.shared?.[this.art];
    if (!found) throw new Error(`No picture called ${this.art}`);
    return found;
  }
  /** The box as drawn, without the room left for the shadow. */
  get box(): [number, number, number, number] {
    const [x = 0, y = 0, w = 0, h = 0] = this.sprite.box;
    return [x + 26, y + 26, w - 52, h - 52];
  }
  /** Where its middle is in the room now. */
  get middle(): [number, number] {
    const [x, y, w, h] = this.box;
    return [x + w / 2 + this.x, y + h / 2 + this.y];
  }
}

type Tween = {
  thing: Thing;
  from: Pose;
  to: Partial<Pose>;
  begin: number;
  ms: number;
  ease: (t: number) => number;
  done: () => void;
};

export class Room {
  readonly things: Thing[];
  readonly words: HTMLElement;
  readonly hint: HTMLElement | null;
  readonly holds: HTMLElement;
  wall: ImageBitmap | undefined;
  sheet: ImageBitmap | undefined;
  loading = false;
  misses = 0;
  open = false;
  dark = 0;
  /** What a narrow screen looks at now, and where that is heading. */
  look: number;
  lookNext: number;
  /** Where its words end on the screen. */
  foot = 0;
  private scraped = 0;
  raining: boolean;
  /** Anything a room wants to remember. */
  readonly notes = new Set<string>();
  /** The tag that is out now, and when the next change is due. */
  turn = -1;
  hinting = false;
  hintDue = Number.POSITIVE_INFINITY;
  readonly tags: { on: Thing; after: string | undefined; element: HTMLElement }[];

  constructor(
    readonly spec: RoomSpec,
    readonly index: number,
    readonly inn: Inn,
  ) {
    this.words = document.querySelector<HTMLElement>(`[data-room="${spec.name}"]`) as HTMLElement;
    this.hint = this.words.querySelector("[data-hint]");
    this.raining = spec.rain?.on ?? false;
    this.look = spec.focus;
    this.lookNext = spec.focus;
    this.holds = document.createElement("div");
    this.holds.className = "holds";
    this.things = spec.things.map((one) => new Thing(one, this));
    this.tags = spec.tags.map(({ on, text, after }) => {
      const element = document.createElement("span");
      element.className = "tag";
      // The buttons already say what they do to a screen reader.
      element.setAttribute("aria-hidden", "true");
      const chip = document.createElement("span");
      chip.textContent = text;
      element.append(chip);
      return { on: this.get(on), after, element };
    });
  }
  get(id: string): Thing {
    const found = this.things.find((thing) => thing.spec.id === id);
    if (!found) throw new Error(`Nothing called ${id} in ${this.spec.name}`);
    return found;
  }
  /** Moves a thing, in steps. */
  to(thing: Thing, to: Partial<Pose>, ms = 300, ease: keyof typeof EASE = "out"): Promise<void> {
    const { x, y, turn, sx, sy, fade } = thing;
    if (calm.matches) {
      Object.assign(thing, to);
      this.inn.wake();
      return Promise.resolve();
    }
    return new Promise((done) => {
      this.inn.tween({
        thing,
        from: { x, y, turn, sx, sy, fade },
        to,
        begin: performance.now(),
        ms,
        ease: EASE[ease],
        done,
      });
    });
  }
  async hop(thing: Thing, times = 2): Promise<void> {
    if (thing.held) return;
    const y = thing.y;
    for (let i = 0; i < times; i += 1) {
      await this.to(thing, { y: y - 14, sy: 1.04 }, STEP * 2);
      await this.to(thing, { y, sy: 0.95 }, STEP * 2, "in");
    }
    await this.to(thing, { y, sy: 1 }, STEP);
  }
  wear(thing: Thing, art: string): void {
    thing.art = art;
    this.inn.wake();
  }
  show(thing: Thing, shown = true): void {
    thing.shown = shown;
    thing.pop = 1;
    this.inn.wake();
  }
  wait(ms: number): Promise<void> {
    return new Promise((done) => setTimeout(done, ms));
  }
  say(thing: Thing, text: string): void {
    this.inn.say(thing, text);
  }
  tell(text: string): void {
    if (!this.hint) return;
    this.hint.textContent = text;
    this.hint.classList.add("told");
  }
  /** Paints a round dab at a spot in the room, and says how much of the canvas is covered. */
  dab(thing: Thing, x: number, y: number, radius: number): number {
    const [bx, by, w, h] = thing.box;
    if (!thing.mask) {
      const canvas = document.createElement("canvas");
      canvas.width = w * 1.5;
      canvas.height = h * 1.5;
      thing.mask = canvas.getContext("2d") ?? undefined;
    }
    const mask = thing.mask;
    if (!mask) return 1;
    for (let i = 0; i < 7; i += 1) {
      const angle = i * 2.4;
      mask.beginPath();
      mask.ellipse(
        (x - bx + Math.cos(angle) * radius * 0.45) * 1.5,
        (y - by + Math.sin(angle) * radius * 0.35) * 1.5,
        radius * 1.05,
        radius * (0.6 + (i % 3) * 0.14),
        0.5,
        0,
        7,
      );
      mask.fill();
    }
    for (let c = 0; c < 8; c += 1)
      for (let r = 0; r < 8; r += 1)
        if (Math.hypot(bx + ((c + 0.5) * w) / 8 - x, by + ((r + 0.5) * h) / 8 - y) < radius * 1.1)
          thing.dabs.add(`${c},${r}`);
    if (performance.now() - this.scraped > 130) {
      this.scraped = performance.now();
      play("brush");
    }
    this.inn.wake();
    return thing.dabs.size / 64;
  }
}

export class Inn {
  /** The way picked in the hallway. The studio paints it later. */
  way: "Sea" | "Wood" | "Peak" = "Sea";
  readonly rooms: Room[];
  private readonly ctx: CanvasRenderingContext2D;
  private readonly bubble: HTMLElement;
  private readonly written: HTMLElement;
  private readonly unwritten: HTMLElement;
  /** The whole line at once, for screen readers. */
  private readonly spoken: HTMLElement;
  private line: { text: string; letters: number[]; begin: number; shown: number } | undefined;
  private readonly links: HTMLAnchorElement[];
  private readonly forth: HTMLElement;
  private readonly back: HTMLElement;
  private readonly sill: HTMLElement;
  private readonly mat: HTMLElement;
  private readonly aside: HTMLElement;
  private readonly plaque: HTMLElement;
  private titled: Thing | undefined;
  /** Opens a book from the shelf. Set by the page, which has the words. */
  onRead: ((id: string) => void) | undefined;
  private lent: Thing | undefined;
  private readonly scratch = document.createElement("canvas");
  private tweens: Tween[] = [];
  private kind: "wide" | "tall" = "wide";
  private width = 0;
  private height = 0;
  private density = 1;
  private unit = 1;
  private left = 0;
  /** How far in the words' sheet of paper reaches on a phone held sideways. */
  private gutter = 0;
  private top = 0;
  /** How far the walk has got, in rooms, and where the scroll wants it to be. */
  private at = 0;
  private want = 0;
  private current = -1;
  private last = 0;
  private stepped = 0;
  private touched = performance.now();
  private frame = 0;
  private timer = 0;
  private visible = true;
  private speaking: Thing | undefined;
  private hush = 0;
  private hand:
    | {
        thing: Thing;
        pointer: number;
        dx: number;
        dy: number;
        px: number;
        moved: number;
        speed: number;
      }
    | undefined;

  constructor(
    private readonly book: HTMLElement,
    private readonly stage: HTMLElement,
  ) {
    const canvas = stage.querySelector("canvas") as HTMLCanvasElement;
    this.ctx = canvas.getContext("2d", { alpha: false }) as CanvasRenderingContext2D;
    this.bubble = stage.querySelector("[data-bubble]") as HTMLElement;
    [this.written, this.unwritten] = [...this.bubble.children] as [HTMLElement, HTMLElement];
    this.spoken = stage.querySelector("[data-spoken]") as HTMLElement;
    this.forth = stage.querySelector("[data-forth]") as HTMLElement;
    this.back = stage.querySelector("[data-back]") as HTMLElement;
    this.sill = stage.querySelector(".sill") as HTMLElement;
    this.mat = stage.querySelector("[data-mat]") as HTMLElement;
    this.aside = stage.querySelector("[data-aside]") as HTMLElement;
    this.plaque = stage.querySelector("[data-plaque]") as HTMLElement;
    this.aside.addEventListener("click", () =>
      this.toShelf(this.shelf.lookNext === this.shelf.spec.focus),
    );
    this.forth.addEventListener("click", () => this.go(this.current + 1));
    this.back.addEventListener("click", () => this.go(this.current - 1));
    this.links = [...stage.querySelectorAll<HTMLAnchorElement>("[data-rooms] a")];
    this.rooms = ROOMS.map((spec, index) => new Room(spec, index, this));
    for (const room of this.rooms) {
      for (const thing of room.things)
        if (thing.spec.press || thing.spec.drag) this.addButton(room, thing);
      for (const tag of room.tags) room.holds.append(tag.element);
      room.words.after(room.holds);
      const come = (event: FocusEvent) => {
        if (room.index !== this.current && (event.target as HTMLElement).matches(":focus-visible"))
          this.go(room.index);
      };
      room.words.addEventListener("focusin", come);
      room.holds.addEventListener("focusin", come);
    }
    const touch = () => {
      this.touched = performance.now();
      if (this.visible) this.wake();
    };
    addEventListener("scroll", () => this.follow(), { passive: true });
    addEventListener("pointermove", touch, { passive: true });
    addEventListener("pointerdown", touch, { passive: true });
    addEventListener("keydown", touch);
    // First in line, so even the very first touch can be heard.
    for (const kind of ["pointerup", "click"])
      stage.addEventListener(kind, wakeSound, { capture: true });
    document.addEventListener("visibilitychange", () => {
      setAway(document.hidden || !this.visible);
      touch();
    });
    calm.addEventListener("change", touch);
    const sizes = new ResizeObserver(() => this.measure());
    sizes.observe(stage);
    for (const room of this.rooms) sizes.observe(room.words);
    new IntersectionObserver(([entry]) => {
      this.visible = entry?.isIntersecting ?? true;
      setAway(document.hidden || !this.visible);
      if (this.visible) this.wake();
    }).observe(stage);
    this.measure();
    this.at = this.want;
  }

  private get shelf(): Room {
    return this.rooms[this.rooms.length - 1] as Room;
  }
  /** Turns a narrow screen to the bookshelf, or back to the desk. */
  toShelf(on = true): void {
    this.shelf.lookNext = on ? 766 : this.shelf.spec.focus;
    this.aside.textContent = on ? "Front desk" : "All features";
    this.wake();
  }
  /** Starts in a room, without walking there. */
  begin(index: number): void {
    this.go(index, true);
    this.follow();
    this.at = this.want;
    this.shelf.look = this.shelf.lookNext;
  }
  async read(thing: Thing): Promise<void> {
    this.lent = thing;
    this.titled = undefined;
    await thing.room.to(thing, { y: -22, turn: -9 }, 240, "spring");
    this.onRead?.(thing.spec.id.replace("book-", ""));
  }
  /** Puts the book back where it came from. */
  shelve(): void {
    const book = this.lent;
    this.lent = undefined;
    if (book) void book.room.to(book, { y: 0, turn: 0 }, 320, "spring");
  }

  go(index: number, now = false): void {
    const length = (this.book.offsetHeight - this.stage.offsetHeight) / (this.rooms.length - 1);
    scrollTo({
      top: this.book.offsetTop + length * (index + (index < this.rooms.length - 1 ? 0.08 : 0)),
      behavior: now || calm.matches ? "instant" : "smooth",
    });
  }

  wake(): void {
    if (this.frame) return;
    clearTimeout(this.timer);
    this.timer = 0;
    this.frame = requestAnimationFrame((now) => this.tick(now));
  }

  tween(next: Tween): void {
    this.tweens = this.tweens.filter((one) => {
      if (one.thing !== next.thing) return true;
      one.done();
      return false;
    });
    this.tweens.push(next);
    this.wake();
  }

  say(thing: Thing, text: string): void {
    // Somebody may still have a line to say when you have already left their room.
    if (thing.room.index !== this.current) return;
    this.speaking = thing;
    this.spoken.textContent = text;
    this.unwritten.textContent = text;
    this.written.textContent = "";
    this.bubble.hidden = false;
    clearTimeout(this.hush);
    let length = 0;
    if (calm.matches) {
      this.written.textContent = text;
      this.unwritten.textContent = "";
      this.line = undefined;
    } else {
      const plan = handwriting(text);
      length = plan.length * 1000;
      this.line = {
        text,
        letters: plan.letters,
        begin: performance.now() + write(plan.strokes) * 1000,
        shown: 0,
      };
    }
    this.hush = window.setTimeout(() => this.quiet(), length + 1600 + text.length * 35);
    this.wake();
  }

  private quiet(): void {
    stopWriting();
    clearTimeout(this.hush);
    this.line = undefined;
    this.speaking = undefined;
    this.bubble.hidden = true;
  }

  /** Puts down the letters the pencil has reached. The rest already take up their space, unseen. */
  private writeOn(now: number): void {
    const { line } = this;
    if (!line) return;
    const time = (now - line.begin) / 1000;
    let { shown } = line;
    while (shown < line.text.length && (line.letters[shown] ?? 0) <= time) shown += 1;
    if (shown !== line.shown) {
      line.shown = shown;
      this.written.textContent = line.text.slice(0, shown);
      this.unwritten.textContent = line.text.slice(shown);
    }
    if (shown === line.text.length) this.line = undefined;
  }

  private measure(): void {
    const { clientWidth, clientHeight } = this.stage;
    if (!clientWidth || !clientHeight) return;
    const resized = clientWidth !== this.width || clientHeight !== this.height;
    this.width = clientWidth;
    this.height = clientHeight;
    // The rooms keep their size and place when the browser bar comes and goes.
    const shown = this.sill.offsetTop || clientHeight;
    const tall = clientWidth / shown < 0.95;
    const kind = tall ? "tall" : "wide";
    if (kind !== this.kind) {
      this.kind = kind;
      for (const room of this.rooms) {
        room.wall?.close();
        room.wall = undefined;
      }
      this.gather();
    }
    // Four megapixels is as sharp as paper needs to be, and keeps big screens cool.
    this.density = Math.min(
      devicePixelRatio,
      2,
      Math.sqrt(4_200_000 / (clientWidth * clientHeight)),
    );
    const { canvas } = this.ctx;
    // Setting a canvas's size wipes it, even to the same size.
    if (resized) {
      canvas.width = Math.round(clientWidth * this.density);
      canvas.height = Math.round(clientHeight * this.density);
    }
    // On a narrow screen the furniture shrinks a little when the words and signs above it need the room.
    const top = document.querySelector("header");
    const header = top ? top.offsetTop + top.offsetHeight : 0;
    let fit = 0.64;
    for (const room of this.rooms) {
      // A note takes the paragraph's place, so it must not make the room jump.
      if (!tall) room.foot = header;
      else if (!room.words.querySelector(".told") || resized)
        room.foot = room.words.offsetTop + room.words.offsetHeight;
      const free = (shown - room.foot - 60) / (900 - (room.spec.top ?? 130));
      if (tall && room.index > 0) fit = Math.min(fit, (free * 900) / shown);
    }
    this.unit = tall
      ? Math.max((shown * fit) / 900, clientWidth / 1150)
      : Math.max(clientWidth / 1600, shown / 900);
    this.left = (clientWidth - 1600 * this.unit) / 2;
    const words = this.rooms[0]?.words;
    this.gutter = words && sideways.matches ? words.offsetLeft + words.offsetWidth : 0;
    this.top = shown - 900 * this.unit;
    this.follow();
  }

  private follow(): void {
    this.touched = performance.now();
    const length = this.book.offsetHeight - this.stage.offsetHeight;
    this.want = clamp((scrollY - this.book.offsetTop) / length) * (this.rooms.length - 1);
    this.wake();
  }

  /** Has the rooms around you ready, and lets go of the rest. */
  private gather(): void {
    for (const room of this.rooms) {
      const away = room.index - this.current;
      if (away >= -1 && away <= 2) void this.load(room);
      else if (!room.loading) {
        // Pictures of far rooms go back to the browser's cache, so memory stays small.
        room.wall?.close();
        room.sheet?.close();
        room.wall = undefined;
        room.sheet = undefined;
      }
    }
  }

  private async load(room: Room): Promise<void> {
    if (room.loading || (room.wall && room.sheet)) return;
    room.loading = true;
    const get = async (name: string): Promise<ImageBitmap> => {
      const url = FILES[`./art/${name}.webp`];
      if (!url) throw new Error(`No file for ${name}`);
      const reply = await fetch(url);
      if (!reply.ok) throw new Error(`${name} did not load (${reply.status})`);
      return createImageBitmap(await reply.blob());
    };
    const kind = this.kind;
    try {
      this.shared ??= await get("shared");
      const [wall, sheet] = await Promise.all([
        get(`${room.spec.name}-${kind}`),
        room.sheet ?? get(room.spec.name),
      ]);
      room.sheet = sheet;
      room.wall = wall;
      room.misses = 0;
    } catch (error) {
      // The words stay readable on the room's plain colour until a later try works.
      console.error("A room could not be drawn", error);
      room.misses += 1;
      if (room.misses < 6) window.setTimeout(() => this.gather(), 500 * 2 ** room.misses);
    }
    room.loading = false;
    if (kind !== this.kind) {
      // The phone was turned while this was on its way.
      room.wall?.close();
      room.wall = undefined;
      this.gather();
    }
    this.wake();
  }
  private shared: ImageBitmap | undefined;

  private tick(now: number): void {
    this.frame = 0;
    const gap = Math.min(now - this.last, 60);
    this.last = now;

    let walking = false;
    if (calm.matches) {
      this.at = Math.round(this.want);
    } else {
      const left = this.want - this.at;
      walking = Math.abs(left) > 0.0006;
      this.at = walking ? this.at + left * (1 - Math.exp(-gap / 70)) : this.want;
    }

    const here = Math.min(this.rooms.length - 1, Math.floor(this.at));
    const into = this.at - here;
    const near = into > 0.75 ? here + 1 : here;
    if (near !== this.current) this.enter(near);
    const looking = this.rooms[this.current];
    if (looking && Math.abs(looking.lookNext - looking.look) > 0.5) {
      const share = calm.matches ? 1 : 1 - Math.exp(-gap / 130);
      looking.look += (looking.lookNext - looking.look) * share;
      walking = true;
    }
    // Only once you are inside, so you see the room get up, and not while rushing past.
    if (this.at > this.current - 0.05 && Math.abs(this.want - this.at) < 0.7)
      this.unfold(this.rooms[this.current], now);

    const step = Math.floor(now / STEP);
    if (step !== this.stepped) {
      this.stepped = step;
      this.move(now);
    }
    this.writeOn(now);
    this.draw(now, here, into);

    if (walking || this.hand || this.line || this.tweens.length > 0) this.wake();
    else if (this.visible && !calm.matches && now - this.touched < PATIENCE && !document.hidden)
      this.timer = window.setTimeout(() => this.wake(), REST);
  }

  private enter(index: number): void {
    const left = this.rooms[this.current];
    left?.holds.classList.remove("here");
    left?.words.classList.remove("here");
    this.current = index;
    enterRoom(this.rooms[index]?.spec.name ?? "door");
    const room = this.rooms[index];
    room?.holds.classList.add("here");
    room?.words.classList.add("here");
    this.stage.dispatchEvent(new CustomEvent("room", { detail: room?.spec.name }));
    for (const [i, link] of this.links.entries()) {
      if (i === index) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    }
    this.gather();
    // A sign with nowhere to lead goes away, and hands a keyboard over to the other one.
    const { activeElement } = document;
    this.forth.hidden = index === this.rooms.length - 1;
    this.forth.classList.toggle("brick", index === 1);
    this.back.hidden = index === 0;
    if (this.forth.hidden && activeElement === this.forth) this.back.focus({ preventScroll: true });
    if (this.back.hidden && activeElement === this.back) this.forth.focus({ preventScroll: true });
    if (left) left.hinting = false;
    if (room?.open) room.hintDue = performance.now() + 1200;
  }

  /** The furniture stands up from the page, once, when you first step in. */
  private unfold(room: Room | undefined, now: number): void {
    if (!room || room.open) return;
    if (!room.sheet && !calm.matches) return;
    room.open = true;
    room.hintDue = now + 1100 + room.things.length * 70;
    for (const [i, thing] of room.things.entries()) {
      if (calm.matches) thing.pop = 1;
      else this.pops.set(thing, now + 120 + i * 70);
    }
  }
  private readonly pops = new Map<Thing, number>();

  private move(now: number): void {
    for (const [thing, begin] of this.pops) {
      const t = clamp((now - begin) / 620);
      thing.pop = t > 0 ? EASE.spring(t) : 0;
      if (t === 1) this.pops.delete(thing);
    }
    const done: Tween[] = [];
    for (const one of this.tweens) {
      const t = clamp((now - one.begin) / one.ms);
      for (const [key, value] of Object.entries(one.to) as [keyof Pose, number][])
        one.thing[key] = one.from[key] + (value - one.from[key]) * one.ease(t);
      if (t === 1) done.push(one);
    }
    this.tweens = this.tweens.filter((one) => !done.includes(one));
    for (const one of done) one.done();
    if (this.hand) {
      const { thing, speed } = this.hand;
      // Held things trail behind the hand and are never quite still, like a puppet between two photos.
      thing.turn = clamp(speed * 0.9, -26, 26) + (this.stepped % 2 ? 1.6 : -1.6);
      this.hand.speed *= 0.6;
    }
  }

  private draw(now: number, here: number, into: number): void {
    const { ctx, density } = this;
    const walk = smooth(clamp((into - STAY) / (1 - STAY)));
    const pan = this.pan(here, into);
    ctx.setTransform(density, 0, 0, density, 0, 0);

    // From the room you stand in to the ones behind it, work out what each doorway leaves visible.
    const views: { room: Room; q: number; clip: number[] }[] = [];
    let clip = [0, 0, this.width, this.height];
    for (let i = here; i < Math.min(this.rooms.length, here + 3); i += 1) {
      const room = this.rooms[i];
      if (!room || clip[2] === undefined || clip[2] < 1) break;
      const q = here + walk - i;
      views.push({ room, q, clip });
      const scale = 1 / (1 - Math.min(q, 0.9999));
      const x =
        this.left + CENTER[0] * this.unit + (DOORWAY[0] - CENTER[0]) * this.unit * scale + pan;
      const y = this.top + CENTER[1] * this.unit + (DOORWAY[1] - CENTER[1]) * this.unit * scale;
      const [cx = 0, cy = 0, cw = 0, ch = 0] = clip;
      const x0 = Math.max(cx, x);
      const y0 = Math.max(cy, y);
      clip = [
        x0,
        y0,
        Math.min(cx + cw, x + DOORWAY[2] * this.unit * scale) - x0,
        Math.min(cy + ch, y + DOORWAY[3] * this.unit * scale) - y0,
      ];
      if ((clip[3] ?? 0) < 1) break;
    }
    for (const {
      room,
      q,
      clip: [x = 0, y = 0, w = 0, h = 0],
    } of views.reverse()) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
      this.drawRoom(room, q, pan, now, into, [x, y, w, h]);
      ctx.restore();
    }
    for (const room of this.rooms) {
      const q = here + walk - room.index;
      const shown = calm.matches
        ? Number(room.index === here)
        : clamp(1 - Math.abs(q) * (q > 0 ? 4 : 5));
      room.words.style.opacity = shown.toFixed(3);
      room.words.style.transform =
        shown > 0 && q ? `scale(${(1 + clamp(q, -0.3, 0.3) * 0.5).toFixed(4)})` : "";
    }
    this.placeButtons(pan, here + walk - this.current, into, now);
  }

  /** Where a narrow screen looks in a room, without looking past the end of its walls. */
  private facing(room: Room): number {
    const [x = 0, , w = 0] = atlas.views.tall;
    const half = this.width / 2 / this.unit;
    return clamp(room.look, x + half, x + w - half);
  }

  /** On a narrow screen the view slides over to what matters, then back to the door. */
  private pan(here: number, into: number): number {
    const room = this.rooms[here];
    if (this.kind === "wide" || !room) return 0;
    const lastRoom = here === this.rooms.length - 1;
    const share = lastRoom
      ? 1
      : smooth(clamp(into / 0.08 + (here === 0 ? 1 : 0))) *
        smooth(clamp((STAY + 0.02 - into) / 0.12));
    return -(this.facing(room) - 800) * this.unit * share;
  }

  private project(z: number, q: number, pan: number): void {
    const scale = ((1 - z) / Math.max(1 - z - q, 0.02)) * this.unit;
    const { density } = this;
    this.ctx.setTransform(
      scale * density,
      0,
      0,
      scale * density,
      (this.left + CENTER[0] * this.unit + pan - CENTER[0] * scale) * density,
      (this.top + CENTER[1] * this.unit - CENTER[1] * scale) * density,
    );
  }

  private drawRoom(
    room: Room,
    q: number,
    pan: number,
    now: number,
    into: number,
    [x, y, w, h]: [number, number, number, number],
  ): void {
    const { ctx, density } = this;
    const paint = PAINTS[room.index];
    ctx.setTransform(density, 0, 0, density, 0, 0);
    if (!room.wall) {
      ctx.fillStyle = paint?.paint ?? "#2b4263";
      ctx.fillRect(x, y, w, h);
    } else {
      if (q > -2 && !this.rooms[room.index + 1]?.wall) {
        ctx.fillStyle = PAINTS[room.index + 1]?.paint ?? "#33241c";
        ctx.fillRect(x, y, w, h);
      }
      ctx.globalAlpha = clamp((1 - q) / 0.14);
      this.project(0, q, pan);
      const [vx = 0, vy = 0, vw = 0, vh = 0] = atlas.views[this.kind];
      ctx.drawImage(room.wall, vx, vy, vw, vh);
    }
    const alive = room.index === this.current;
    const time = alive ? Math.floor(now / STEP) / 12 : 0;
    if (room.raining && room.spec.rain?.box) this.drawRain(room.spec.rain.box, time, 16);
    if (room.sheet) {
      for (const thing of room.things) {
        const depth = 1 - thing.spec.z - q;
        if (!thing.shown || thing.pop < 0.03 || depth < 0.06) continue;
        this.project(thing.spec.z, q, pan);
        this.drawThing(room, thing, clamp(depth / 0.16), time, into);
      }
    }
    if (room.raining && !room.spec.rain?.box && q < 0.5) {
      this.project(0.4, Math.min(q, 0.3), pan);
      ctx.globalAlpha = clamp(1 - q * 3) * 0.75;
      this.drawRain([-100, -760, 1800, 2160], time, 78);
    }
    ctx.globalAlpha = 1;
    // Rooms further in are dimmer, and so is one with its lamp off.
    const shade = Math.max(clamp(-q, 0, 1.6) * 0.16, 0);
    ctx.setTransform(density, 0, 0, density, 0, 0);
    if (room.dark > 0) {
      ctx.fillStyle = `rgba(14, 18, 48, ${0.52 * room.dark})`;
      ctx.fillRect(x, y, w, h);
    }
    if (shade > 0.01) {
      ctx.fillStyle = `rgba(26, 15, 22, ${shade})`;
      ctx.fillRect(x, y, w, h);
    }
  }

  private ajar(into: number): number {
    return calm.matches ? 0 : smooth(clamp((into - STAY + 0.2) / 0.3));
  }

  private drawThing(room: Room, thing: Thing, fade: number, time: number, into: number): void {
    const { ctx } = this;
    const { spec, sprite } = thing;
    const image = SHEETS[room.spec.name]?.[thing.art] ? room.sheet : this.shared;
    if (!image) return;
    const idle =
      room.index === this.current && !thing.held && !calm.matches ? spec.idle?.(time) : undefined;
    const [bx, by, bw, bh] = thing.box;
    const px = bx + bw / 2;
    const py = spec.hangs || thing.held ? by : by + bh;
    ctx.globalAlpha = fade * thing.fade * (idle?.fade ?? 1);
    if (spec.hinged) {
      // The front door turns on its hinge as you walk up to it, with everything on it.
      const [hx, hy, , hh] = room.get("leaf").box;
      const angle = this.ajar(into) * 1.85;
      ctx.translate(hx, hy + hh);
      ctx.transform(Math.cos(angle), Math.sin(angle) * 0.2, 0, 1, 0, 0);
      ctx.translate(-hx, -hy - hh);
    }
    ctx.translate(px + thing.x + (idle?.x ?? 0), py + thing.y + (idle?.y ?? 0));
    ctx.rotate(((thing.turn + (idle?.turn ?? 0)) * Math.PI) / 180);
    const flip = spec.start?.flip ? -1 : 1;
    ctx.scale(
      thing.sx * thing.size * flip * (idle?.sx ?? 1),
      thing.sy * thing.size * thing.pop * (idle?.sy ?? 1),
    );
    const [ax = 0, ay = 0, aw = 0, ah = 0] = sprite.at;
    const [x = 0, y = 0, w = 0, h = 0] = sprite.box;
    if (spec.canvas) {
      if (!thing.mask) return;
      const { scratch } = this;
      const paint = scratch.getContext("2d");
      if (!paint) return;
      const { width, height } = thing.mask.canvas;
      scratch.width = width;
      scratch.height = height;
      paint.drawImage(thing.mask.canvas, 0, 0);
      paint.globalCompositeOperation = "source-in";
      paint.drawImage(image, ax + 52, ay + 52, aw - 104, ah - 104, 0, 0, width, height);
      if (thing.tint) {
        paint.globalCompositeOperation = "source-atop";
        paint.fillStyle = thing.tint;
        paint.fillRect(0, 0, width, height);
      }
      ctx.drawImage(scratch, bx - px, by - py, bw, bh);
      return;
    }
    ctx.drawImage(image, ax, ay, aw, ah, x - px, y - py, w, h);
  }

  private drawRain(
    [x, y, w, h]: readonly [number, number, number, number],
    time: number,
    drops: number,
  ): void {
    const { ctx } = this;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.beginPath();
    for (let i = 0; i < drops; i += 1) {
      const lane = x + ((i * 0.618) % 1) * 1.1 * w;
      for (let j = 0; j < Math.ceil(h / 240); j += 1) {
        const fall = ((((i * 0.371) % 1) + time * 2.6) % 1) * 240 + j * 240 - 40;
        ctx.moveTo(lane - fall * 0.1, y + fall);
        ctx.lineTo(lane - fall * 0.1 - 3, y + fall + 26);
      }
    }
    ctx.strokeStyle = "#a9c4dc";
    ctx.lineWidth = 3.5;
    ctx.lineCap = "round";
    ctx.stroke();
    ctx.restore();
  }

  private addButton(room: Room, thing: Thing): void {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-label", thing.spec.label ?? thing.spec.id);
    if (thing.spec.drag) button.classList.add("drag");
    thing.button = button;
    room.holds.append(button);
    if (thing.spec.title) {
      const point = (on: boolean) => {
        if (!on && this.titled !== thing) return;
        this.titled = on ? thing : undefined;
        if (this.lent !== thing) void room.to(thing, { y: on ? -9 : 0 }, 120);
        this.wake();
      };
      button.addEventListener("pointerenter", (event) => point(event.pointerType === "mouse"));
      button.addEventListener("pointerleave", () => point(false));
      button.addEventListener("focus", () => point(button.matches(":focus-visible")));
      button.addEventListener("blur", () => point(false));
    }
    button.addEventListener("pointerdown", (event) => this.grab(event, thing));
    button.addEventListener("pointermove", (event) => this.pull(event));
    button.addEventListener("pointerup", (event) => void this.drop(event));
    button.addEventListener("pointercancel", (event) => void this.drop(event));
    button.addEventListener("click", (event) => {
      // Keys and screen readers can't drag, so for them a press puts the thing where it belongs.
      const { drag, press } = thing.spec;
      const byKey = event.detail === 0;
      if (byKey && drag?.place && !thing.placed) void this.settle(thing);
      else if (byKey && drag?.move) drag.move(room, thing);
      else if (byKey || !drag || (thing.placed && performance.now() - thing.dropped > 400))
        void press?.(room, thing);
      if (!drag || byKey) thing.used = true;
    });
  }

  private grab(event: PointerEvent, thing: Thing): void {
    const { drag } = thing.spec;
    if (!drag || thing.placed || this.hand || event.button !== 0) return;
    event.preventDefault();
    thing.button?.setPointerCapture(event.pointerId);
    this.tweens = this.tweens.filter((one) => one.thing !== thing);
    const [x, y] = this.spot(event);
    if (!drag.swings) {
      thing.art = thing.spec.art ?? thing.spec.id;
      const [bx, by, bw] = thing.box;
      if (drag.lying) {
        thing.x = x - bx - bw / 2;
        thing.y = y - by - 16;
      }
    }
    play("pick");
    thing.held = !drag.swings;
    thing.used = !drag.place;
    thing.button?.classList.add("held");
    this.hand = {
      thing,
      pointer: event.pointerId,
      dx: thing.x - x,
      dy: thing.y - y,
      px: event.clientX,
      moved: 0,
      speed: 0,
    };
    this.wake();
  }

  private pull(event: PointerEvent): void {
    const { hand } = this;
    if (!hand || hand.pointer !== event.pointerId) return;
    const { thing } = hand;
    const [x, y] = this.spot(event);
    const shift = event.clientX - hand.px;
    hand.px = event.clientX;
    hand.moved += Math.hypot(shift, event.movementY);
    if (thing.spec.drag?.swings) {
      hand.speed = clamp(-(x + hand.dx) / 4, -34, 34) / 0.9;
    } else {
      hand.speed = hand.speed * 0.5 + shift;
      thing.x = x + hand.dx;
      thing.y = y + hand.dy;
      thing.spec.drag?.move?.(thing.room, thing);
    }
    this.wake();
  }

  private async drop(event: PointerEvent): Promise<void> {
    const { hand } = this;
    if (!hand || hand.pointer !== event.pointerId) return;
    this.hand = undefined;
    const { thing, moved } = hand;
    const { room, home, spec } = thing;
    thing.held = false;
    thing.button?.classList.remove("held");
    if (spec.drag?.swings) {
      const { turn } = thing;
      for (const swing of [-0.7, 0.5, -0.3, 0.16, 0])
        await room.to(thing, { turn: turn * swing }, STEP * 4, "out");
      if (moved < 6) void spec.press?.(room, thing);
      return;
    }
    if (spec.drag?.move) {
      await room.to(thing, home, 420, "spring");
      return;
    }
    const [gx, gy] = this.goal(thing);
    if (Math.hypot(thing.x - gx, thing.y - gy) < (spec.drag?.near ?? 130)) {
      thing.dropped = performance.now();
      await this.settle(thing);
      return;
    }
    // Missed: it falls to the floor where it was let go.
    const lying = spec.drag?.lying;
    const [middle] = thing.middle;
    const [low, high] = [-this.left / this.unit + 60, (this.width - this.left) / this.unit - 60];
    const shift = this.kind === "tall" ? this.facing(room) - 800 : 0;
    const x = clamp(middle, low + shift, high + shift);
    if (lying) {
      const box = SHEETS[room.spec.name]?.[lying]?.box ?? [0, 0, 0, 0];
      const floor = (box[1] ?? 0) + (box[3] ?? 0) / 2 - thing.box[1] - thing.box[3] / 2;
      await room.to(thing, { y: Math.max(thing.y, floor - 60), turn: 14 }, 260, "in");
      thing.art = lying;
      Object.assign(thing, { x: x - (box[0] ?? 0) - (box[2] ?? 0) / 2, y: 0, turn: 0 });
    } else {
      const [bx, , bw] = thing.box;
      await room.to(thing, { x: x - bx - bw / 2, y: home.y, turn: home.turn }, 320, "in");
    }
    play("put");
    await room.to(thing, { sy: 0.86 }, STEP);
    await room.to(thing, { sy: 1 }, 260, "spring");
    if (moved < 6) void spec.press?.(room, thing);
  }

  private async settle(thing: Thing): Promise<void> {
    if (thing.placed) return;
    thing.placed = true;
    thing.used = true;
    thing.art = thing.spec.art ?? thing.spec.id;
    thing.button?.classList.add("placed");
    const [x, y] = this.goal(thing);
    await thing.room.to(thing, { x, y, turn: 0 }, 420, "spring");
    if (!thing.spec.press) {
      if (thing.button && document.activeElement === thing.button) {
        // Its button is about to go, so a keyboard moves on to the next thing here.
        const buttons = [...thing.room.holds.querySelectorAll("button")].filter(
          (one) => !one.hidden,
        );
        const at = buttons.indexOf(thing.button);
        (buttons[at + 1] ?? buttons[at - 1])?.focus({ preventScroll: true });
      }
      thing.button?.remove();
      thing.button = undefined;
    }
    await thing.spec.drag?.place?.(thing.room, thing);
  }

  /** How far from where it was drawn a thing belongs. */
  private goal(thing: Thing): [number, number] {
    const goal = thing.spec.drag?.goal;
    if (!goal) return [0, 0];
    const [x, y, w, h] = thing.box;
    return [goal[0] - x - w / 2, goal[1] - y - h / 2];
  }

  /** A pointer's place in the room. */
  private spot(event: PointerEvent): [number, number] {
    const box = this.stage.getBoundingClientRect();
    const here = Math.min(this.rooms.length - 1, Math.floor(this.at));
    const pan = this.pan(here, this.at - here);
    return [
      (event.clientX - box.left - this.left - pan) / this.unit,
      (event.clientY - box.top - this.top) / this.unit,
    ];
  }

  /** Where a spot in the room is on the screen, how large things there look, and how solid they are. */
  private seen(x: number, y: number, z: number, q: number, pan: number) {
    const depth = 1 - z - q;
    const scale = (1 - z) / Math.max(depth, 0.02);
    return {
      x: this.left + pan + (CENTER[0] + (x - CENTER[0]) * scale) * this.unit,
      y: this.top + (CENTER[1] + (y - CENTER[1]) * scale) * this.unit,
      scale,
      solid: clamp((depth - 0.2) / 0.3) * clamp(1 + q * 6),
    };
  }

  /** Pins a piece of paper to a spot in the room, by its foot, so it moves and grows with the room. */
  private pin(
    element: HTMLElement,
    spot: readonly [number, number, number],
    q: number,
    pan: number,
    foot = 0,
    still = false,
    start = this.gutter,
  ): void {
    // A phone's signs keep their place under the words, which grow a little as you leave.
    const { x, y, scale } = this.seen(...spot, still ? 0 : q, pan);
    const { solid } = this.seen(...spot, q, pan);
    const under = still ? foot * (1 + clamp(q) * 0.5) : foot;
    // How far it has to shift to stay on the screen when nobody is walking.
    const rest = this.seen(...spot, 0, pan);
    const half = element.offsetWidth / 2 + 8;
    const edge = this.width - half - (this.kind === "wide" ? 40 : 0);
    const dx = (clamp(rest.x, start + half, edge) - rest.x) * scale;
    const dy = (Math.max(rest.y, under + element.offsetHeight + 8) - rest.y) * scale;
    element.style.transform = `translate(${(x + dx).toFixed(1)}px, ${(y + dy).toFixed(1)}px) translate(-50%, -100%) scale(${scale.toFixed(3)})`;
    // Gone early in a walk, before it grows over the words or out of proportion.
    const clear = Math.min(solid, clamp(1 - q * 3.5));
    element.style.opacity = clear.toFixed(2);
    element.style.visibility = clear < 0.05 ? "hidden" : "";
  }

  /** One tag at a time comes out, waits to be noticed, and makes room for the next. */
  private showTags(room: Room, now: number): void {
    const ready = ({ on, after }: Room["tags"][number]) =>
      !on.used &&
      !on.held &&
      this.speaking !== on &&
      (!after || room.notes.has(after)) &&
      (this.kind === "wide" ||
        Math.abs(on.middle[0] - this.facing(room)) * this.unit < this.width / 2);
    if (calm.matches) {
      // No coming and going: one tag stays out until its thing is used.
      const last = room.tags[room.turn];
      const out = last && ready(last) ? last : room.tags.find(ready);
      if (out) room.turn = room.tags.indexOf(out);
      for (const tag of room.tags) tag.element.classList.toggle("up", room.open && tag === out);
      return;
    }
    const current = room.tags[room.turn];
    if (room.hinting && (now > room.hintDue || !current || !ready(current))) {
      room.hinting = false;
      room.hintDue = now + 900;
      current?.element.classList.remove("up");
    }
    if (room.hinting || now < room.hintDue || this.line) return;
    for (let i = 1; i <= room.tags.length; i += 1) {
      const next = (room.turn + i) % room.tags.length;
      const tag = room.tags[next];
      if (!tag || !ready(tag)) continue;
      room.turn = next;
      room.hinting = true;
      room.hintDue = now + 5200;
      for (const one of room.tags) one.element.classList.toggle("up", one === tag);
      return;
    }
  }

  private placeButtons(pan: number, q: number, into: number, now: number): void {
    const room = this.rooms[this.current];
    if (!room) return;
    for (const thing of room.things) {
      const { button } = thing;
      if (!button) continue;
      const [x, y, w, h] = thing.box;
      const spot = this.seen(x + w / 2 + thing.x, y + h + thing.y, thing.spec.z, q, pan);
      const least = thing.spec.title ? 0 : 44;
      const width = Math.max(w * thing.size * this.unit * spot.scale, least);
      const height = Math.max(h * thing.size * this.unit * spot.scale, least);
      const left = spot.x - width / 2;
      const key = `${left | 0},${spot.y | 0},${width | 0},${height | 0},${thing.shown}`;
      if (button.dataset.key === key) continue;
      button.dataset.key = key;
      button.hidden = !thing.shown;
      button.style.cssText = `left:${left | 0}px;top:${(spot.y - height) | 0}px;width:${width | 0}px;height:${height | 0}px`;
    }
    const above = (thing: Thing): [number, number, number] => {
      const [, y, , h] = thing.box;
      return [thing.middle[0], y + h - h * thing.size + thing.y - 8, thing.spec.z];
    };
    this.showTags(room, now);
    const [back, forth, down] = room.spec.signs ?? [664, 936, 486];
    const tall = this.kind === "tall";
    // A phone looks past the door, so inside, the signs hang at the two edges of what it shows.
    const inside = tall && this.current > 0;
    // On a small door the sign is large, so it hangs beside the frame and leaves the knocker free.
    const beside = tall ? Math.max(forth, 905 + this.forth.offsetWidth / 2 / this.unit) : forth;
    const edge = (this.width / 2 / this.unit) * 0.98;
    const middle = CENTER[0] - pan / this.unit;
    if (!this.forth.hidden)
      this.pin(
        this.forth,
        inside ? [middle + edge, 18, 0] : [beside, down, 0],
        q,
        pan,
        room.foot,
        inside,
      );
    if (!this.back.hidden)
      this.pin(
        this.back,
        inside ? [middle - edge, 18, 0] : [back, down, 0],
        q,
        pan,
        room.foot,
        inside,
      );
    // Held sideways there is little height, so a tag level with "Go in" starts to the right of it.
    const beyond = (tag: HTMLElement, spot: readonly [number, number, number]): number => {
      if (!this.gutter || this.forth.hidden) return this.gutter;
      const at = this.seen(...spot, 0, pan);
      const sign = this.seen(beside, down, 0, 0, pan);
      const y = Math.max(at.y, room.foot + tag.offsetHeight + 8);
      const level = y > sign.y - this.forth.offsetHeight && y - tag.offsetHeight < sign.y;
      const right = sign.x + this.forth.offsetWidth / 2;
      return level && at.x + tag.offsetWidth / 2 > sign.x && at.x - tag.offsetWidth / 2 < right
        ? right
        : this.gutter;
    };
    for (const { on, element } of room.tags) {
      this.pin(element, above(on), q, pan, room.foot, false, beyond(element, above(on)));
      if (on.spec.hinged && this.ajar(into) > 0.05) element.style.visibility = "hidden";
    }
    this.aside.hidden = !tall || room !== this.shelf;
    if (!this.aside.hidden) this.pin(this.aside, [middle + edge, 18, 0], q, pan, room.foot, true);
    this.plaque.classList.toggle("up", this.titled?.room === room);
    if (this.titled) {
      const name = this.plaque.firstElementChild;
      if (name && name.textContent !== this.titled.spec.title)
        name.textContent = this.titled.spec.title ?? "";
      this.pin(this.plaque, above(this.titled), q, pan, room.foot);
    }
    if (this.current === 0) this.pin(this.mat, [800, 868, 0.3], q, pan);
    this.mat.classList.toggle("up", this.current === 0 && room.open && this.pops.size === 0);

    const { speaking, bubble } = this;
    if (!speaking) return;
    if (speaking.room !== room) {
      this.quiet();
      return;
    }
    this.pin(bubble, above(speaking), q, pan, 60);
  }
}
