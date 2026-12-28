import { BANDS, type Bands } from "./bands";
import type { Ball, Face, Ring, Scene, StageLight } from "./stageLight";

type Spot = { x: number; y: number; size: number };
/** What the screen wants to see in this frame. */
export type Wish = {
  /** Who is out, and who is on the way back when nobody is. */
  who: string | null;
  /** Where people wait. Null for someone who has no place in the row, as in a story for two. */
  homeOf: (id: string) => Spot | null;
  centre: Spot;
  faceOf: (id: string) => Face | undefined;
  voice: Bands;
  own: Bands;
  speaks: boolean;
  narrates: boolean;
  thinks: boolean;
  listens: boolean;
  writes: boolean;
  floor: number;
};

type Actor = {
  id: string | null;
  hasFace: boolean;
  isOut: boolean;
  speed: { x: number; y: number; size: number };
  ball: Ball;
};

const HIDDEN: Spot = { x: 0, y: 0, size: 0 };
const newActor = (): Actor => ({
  id: null,
  hasFace: false,
  isOut: false,
  speed: { ...HIDDEN },
  ball: {
    ...HIDDEN,
    home: { ...HIDDEN, hold: 0 },
    pull: { x: 0, y: 0 },
    shown: 0,
    speaks: 0,
    thinks: 0,
  },
});

/** Moves smoothly towards a value, the same at any frame rate. */
const ease = (from: number, to: number, pace: number, passed: number) =>
  from + (to - from) * (1 - Math.exp(-passed * pace));

/** Moves everyone on the stage from frame to frame. The light only draws where they are. */
export function createStage(light: Pick<StageLight, "paint" | "face">, isCalm: boolean) {
  const actors: [Actor, Actor] = [newActor(), newActor()];
  const rings: [Ring, Ring, Ring] = [
    { x: 0, y: 0, age: 0, strength: 0 },
    { x: 0, y: 0, age: 0, strength: 0 },
    { x: 0, y: 0, age: 0, strength: 0 },
  ];
  const voice = new Float32Array(BANDS);
  const own = new Float32Array(BANDS);
  const mood = { narrates: 0, listens: 0, writes: 0 };
  let time = Math.random() * 100;
  let nextRing = 0;

  const follow = (shown: Bands, wanted: Bands, passed: number) => {
    for (let band = 0; band < BANDS; band += 1) {
      const before = shown[band] ?? 0;
      const to = wanted[band] ?? 0;
      shown[band] = ease(before, to, to > before ? 16 : 4.5, passed);
    }
  };

  const move = (actor: Actor, wish: Wish, passed: number) => {
    const { ball, speed } = actor;
    if (actor.id === null) {
      ball.shown = 0;
      return;
    }
    const waits = wish.homeOf(actor.id);
    const home = waits ?? { ...wish.centre, size: 0 };
    // The narrator takes the room, so whoever is out steps back a little.
    const back = wish.narrates ? 0.78 : wish.listens ? 0.9 : 1;
    const to = actor.isOut ? { ...wish.centre, size: wish.centre.size * back } : home;
    const [stiff, slow] = actor.isOut ? [70, 11.5] : [90, 15];
    // Small steps keep the spring steady when a frame takes long.
    const steps = Math.max(1, Math.ceil(passed / 0.008));
    const step = passed / steps;
    for (let count = 0; count < steps; count += 1) {
      for (const key of ["x", "y", "size"] as const) {
        speed[key] += ((to[key] - ball[key]) * stiff - speed[key] * slow) * step;
        ball[key] += speed[key] * step;
      }
    }
    if (isCalm) {
      ball.x = to.x;
      ball.y = to.y;
      ball.size = to.size;
    }
    ball.size = Math.max(0, ball.size);
    const far = Math.hypot(ball.x - home.x, ball.y - home.y);
    const reach = wish.centre.size * 1.9;
    ball.home = {
      x: home.x,
      y: home.y,
      size: home.size,
      hold: waits && !isCalm ? Math.max(0, 1 - far / reach) ** 0.7 * (far > 1 ? 1 : 0) : 0,
    };
    const pull = isCalm ? 0 : 0.42 / Math.max(300, wish.centre.size * 9);
    ball.pull = { x: speed.x * pull, y: speed.y * pull };
    ball.shown = ease(ball.shown, actor.isOut || waits ? 1 : 0, 9, passed);
    ball.speaks = ease(ball.speaks, actor.isOut && wish.speaks ? 1 : 0, 6, passed);
    ball.thinks = ease(ball.thinks, actor.isOut && wish.thinks ? 1 : 0, 3.5, passed);
    const isHome = far < 1.5 && Math.abs(ball.size - home.size) < 1.5;
    if (!actor.isOut && (isHome || ball.shown < 0.02)) actor.id = null;
  };

  return {
    /** Sends a ring of light out from a place. */
    ring(x: number, y: number, strength: number) {
      const ring = rings[nextRing % rings.length];
      nextRing += 1;
      if (ring) Object.assign(ring, { x, y, age: 0, strength: isCalm ? 0 : strength });
    },
    /** Whether someone is in a bubble, so their place in the row is empty. */
    isAway: (id: string) => actors.some((actor) => actor.id === id),
    frame(wish: Wish, passed: number, width: number, height: number) {
      for (const actor of actors) actor.isOut = actor.id !== null && actor.id === wish.who;
      if (wish.who && !actors.some(({ id }) => id === wish.who)) {
        const free =
          actors.find(({ id }) => id === null) ??
          (actors[0].ball.size < actors[1].ball.size ? actors[0] : actors[1]);
        const from = wish.homeOf(wish.who) ?? { ...wish.centre, size: 0 };
        Object.assign(free, newActor(), { id: wish.who, isOut: true });
        Object.assign(free.ball, from, { shown: wish.homeOf(wish.who) ? 1 : 0 });
      }
      actors.forEach((actor, slot) => {
        if (actor.id && !actor.hasFace) {
          const face = wish.faceOf(actor.id);
          if (face) {
            light.face(slot as 0 | 1, face);
            actor.hasFace = true;
          }
        }
        move(actor, wish, passed);
      });
      follow(voice, wish.voice, passed);
      follow(own, wish.own, passed);
      mood.narrates = ease(mood.narrates, wish.narrates ? 1 : 0, wish.narrates ? 1.9 : 1.3, passed);
      mood.listens = ease(mood.listens, wish.listens ? 1 : 0, 4.5, passed);
      mood.writes = ease(mood.writes, wish.writes ? 1 : 0, 4, passed);
      for (const ring of rings) {
        ring.age += passed * 520;
        ring.strength = ease(ring.strength, 0, 3.2, passed);
      }
      const loud = Math.max(voice[0] ?? 0, voice[1] ?? 0, own[0] ?? 0, own[1] ?? 0);
      time += passed * (isCalm ? 0.12 : 0.85 + loud * 0.9);
      const [first, second] = actors;
      const scene: Scene = {
        width,
        height,
        time,
        balls: [first.ball, second.ball],
        rings,
        voice,
        own,
        ...mood,
        floor: wish.floor,
      };
      light.paint(scene);
    },
  };
}
