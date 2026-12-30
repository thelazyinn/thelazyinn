import { features } from "../data/features";
import type { Pose, Room, RoomSpec, Thing, ThingSpec } from "./inn";
import { play, setRain } from "./sound";

/** What is in each room and what it does when somebody touches it. The pictures are in `art/draw.mjs`. */

const wave = (time: number, seconds: number) => Math.sin((time / seconds) * Math.PI * 2);
const breathe = (time: number): Partial<Pose> => ({ sy: 1 + 0.018 * wave(time, 4) });
const nod =
  (late = 0) =>
  (time: number): Partial<Pose> => ({ turn: 3 * wave(time + late, 2.6) });
const sway = (time: number): Partial<Pose> => ({ turn: 2.4 * wave(time, 5) });
const pick = <T>(list: readonly [T, ...T[]], turn: number): T =>
  list[turn % list.length] ?? list[0];

/** The cat is in every room, and has a word for each. */
const cat = (
  x: number,
  y: number,
  lines: readonly [string, ...string[]],
  size = 1.1,
  flip = false,
): ThingSpec => {
  let turn = 0;
  return {
    id: "cat",
    z: 0.42,
    // The picture is drawn at the corner of the room, so its start is simply where it lies.
    start: { x, y, size, flip },
    label: "The cat",
    idle: breathe,
    press: async (room, thing) => {
      room.wear(thing, "catUp");
      room.say(thing, pick(lines, turn));
      turn += 1;
      await room.hop(thing, 1);
      await room.wait(2200);
      if (!room.notes.has("awake")) room.wear(thing, "cat");
    },
  };
};
const talk =
  (...lines: [string, ...string[]]) =>
  async (room: Room, thing: Thing) => {
    const turn = [...room.notes].filter((note) => note.startsWith(thing.spec.id)).length;
    room.notes.add(`${thing.spec.id} ${turn}`);
    room.say(thing, pick(lines, turn));
    await room.hop(thing);
  };

const WAYS = {
  Sea: "The ferry leaves at six. We could still make it.",
  Wood: "Stay on the path. The wolves know your name.",
  Peak: "Somebody lit the lamp up there. Nobody lives up there.",
} as const;
const choose = (way: keyof typeof WAYS) => async (room: Room, thing: Thing) => {
  room.inn.way = way;
  room.get("sea").used = true;
  room.wear(room.get("view"), `view${way}`);
  room.notes.add(way);
  room.say(thing, WAYS[way]);
  const tried = (Object.keys(WAYS) as (keyof typeof WAYS)[]).filter((one) =>
    room.notes.has(one),
  ).length;
  room.tell(
    tried === 3
      ? "Three replies tried, and all three are kept."
      : `Reply ${tried} of 3. Look at the picture on the wall.`,
  );
  void room
    .to(room.get("view"), { turn: 7 }, 90)
    .then(() => room.to(room.get("view"), { turn: 0 }, 700, "spring"));
  await room.to(thing, { turn: -9 }, 160);
  await room.to(thing, { turn: 6 }, 160);
  await room.to(thing, { turn: 0 }, 500, "spring");
};

const chatter = async (room: Room, lines: readonly (readonly [string, string])[]) => {
  for (const [who, line] of lines) {
    const thing = room.get(who);
    room.say(thing, line);
    await room.hop(thing, 1);
    await room.wait(1200 + line.length * 70);
  }
};

const seat = async (room: Room, thing: Thing) => {
  play("put");
  room.notes.add(`seat ${thing.spec.id}`);
  const both = room.notes.has("seat pepper") && room.notes.has("seat bread");
  await chatter(
    room,
    both
      ? [
          ["teapot", "Finally. Who’s telling the story?"],
          ["bread", "I am. It has a dragon."],
          ["pepper", "It always has a dragon."],
          ["jam", "Shh. Let our guest go next."],
        ]
      : [
          [thing.spec.id, "Is this seat taken?"],
          ["teapot", "It is now."],
        ],
  );
};

const post = async (room: Room, thing: Thing) => {
  void room
    .to(room.get("lid"), { turn: -24, y: -26 }, 160)
    .then(() => room.to(room.get("lid"), { turn: 0, y: 0 }, 500, "spring"));
  await room.to(thing, { y: 70, sy: 0.3 }, 220, "in");
  room.show(thing, false);
  play("put");
  room.notes.add(`in ${thing.spec.id}`);
  const all = room.notes.has("in letterA") && room.notes.has("in letterB");
  if (all) room.notes.add("full");
};

const paintIn = (tint: string) => async (room: Room, thing: Thing) => {
  room.get("painting").tint = tint;
  room.get("potDusk").used = true;
  await room.hop(thing, 1);
};
const finishPainting = async (room: Room) => {
  if (room.notes.has("painted")) return;
  room.notes.add("painted");
  const painting = room.get("painting");
  const [x, y, w, h] = painting.box;
  for (let row = 0; row < 6; row += 1) {
    for (let column = 0; column < 6; column += 1)
      room.dab(painting, x + ((column + 0.5) * w) / 6, y + ((row + 0.5) * h) / 6, 40);
    await room.wait(70);
  }
  room.tell("The way you picked in the hallway. Your choices come with you.");
  await room.hop(room.get("easel"), 1);
};

export const ROOMS: RoomSpec[] = [
  {
    name: "door",
    focus: 780,
    signs: [664, 950, 640],
    tags: [
      { on: "knocker", text: "Anyone home?" },
      { on: "cat", text: "Someone’s getting wet" },
      { on: "umbrella", text: "Left out in the rain" },
    ],
    rain: { on: true },
    things: [
      { id: "leaf", z: 0.02, hinged: true },
      {
        id: "knocker",
        z: 0.02,
        hinged: true,
        hangs: true,
        label: "Knock on the door",
        press: async (room, thing) => {
          play("knock");
          for (const turn of [22, 0, 22, 0, 26, 0]) await room.to(thing, { turn }, 85, "line");
          room.show(room.get("window"), true);
          room.say(thing, "It’s open! Keep scrolling.");
          room.wear(room.get("moon"), "moonUp");
          await room.wait(2600);
          room.wear(room.get("moon"), "moon");
        },
      },
      {
        id: "window",
        z: 0.01,
        label: "The window",
        press: async (room, thing) => {
          thing.fade = thing.fade > 0.5 ? 0.001 : 1;
          room.inn.wake();
        },
      },
      {
        id: "moon",
        z: 0.12,
        hangs: true,
        label: "The moon, asleep on its strings",
        idle: sway,
        drag: { swings: true },
        press: async (room, thing) => {
          room.wear(thing, "moonUp");
          room.say(thing, "Five more minutes.");
          await room.wait(2400);
          room.wear(thing, "moon");
        },
      },
      {
        id: "lantern",
        z: 0.12,
        hangs: true,
        label: "The lantern",
        idle: sway,
        press: talk("This way in.", "Mind the step."),
      },
      { id: "flowers", z: 0.13 },
      { id: "bush", z: 0.3 },
      cat(500, 756, ["I’m not wet.", "This is fine."]),
      {
        id: "umbrella",
        z: 0.44,
        label: "Pick up the umbrella and hold it over the cat",
        drag: {
          goal: [584, 700],
          near: 170,
          place: async (room, thing) => {
            Object.assign(thing, { x: 0, y: 0, sx: 0.3 });
            room.wear(thing, "umbrellaUp");
            await room.to(thing, { sx: 1 }, 420, "spring");
            const pet = room.get("cat");
            room.notes.add("awake");
            room.wear(pet, "catUp");
            room.say(pet, "This changes nothing between us.");
          },
        },
      },
      { id: "hedge", z: 0.5 },
    ],
  },
  {
    name: "hallway",
    focus: 1215,
    tags: [
      { on: "coat", text: "Someone dropped this" },
      { on: "sea", text: "Which way?" },
    ],
    things: [
      { id: "view", art: "viewSea", z: 0.02, hangs: true },
      { id: "table", z: 0.14 },
      {
        id: "vase",
        z: 0.15,
        start: { size: 0.82 },
        label: "The flowers",
        press: talk("We were here first."),
      },
      {
        id: "phone",
        z: 0.16,
        label: "The telephone",
        press: talk("Wrong story. Sorry.", "It’s for you. It’s always for you."),
      },
      { id: "stand", z: 0.2 },
      { id: "umbrellas", z: 0.22 },
      { id: "post", z: 0.28 },
      { id: "sea", z: 0.29, label: "The sign to the sea", press: choose("Sea") },
      { id: "wood", z: 0.29, label: "The sign to the woods", press: choose("Wood") },
      { id: "peak", z: 0.29, label: "The sign to the mountain", press: choose("Peak") },
      { id: "boots", z: 0.42, label: "The boots", press: talk("We’ve been to all three.") },
      cat(1420, 790, ["It’s left.", "I said left."], 0.95, true),
      {
        id: "coat",
        z: 0.43,
        label: "Pick up the coat and hang it on the stand",
        drag: {
          lying: "coatDown",
          near: 150,
          place: async (room, thing) => {
            room.say(thing, "Much better. Thank you.");
            for (const turn of [12, -9, 6, -3, 0]) await room.to(thing, { turn }, 240);
          },
        },
      },
    ],
  },
  {
    name: "common",
    focus: 1200,
    tags: [
      { on: "log", text: "The fire’s getting low" },
      { on: "kettle", text: "I know a song" },
      { on: "curtains", text: "Smells like rain" },
    ],
    rain: { box: [950, 240, 122, 142], on: false },
    things: [
      {
        id: "curtains",
        z: 0.02,
        label: "The window: rain on or off",
        press: async (room, thing) => {
          room.raining = !room.raining;
          setRain(room.raining);
          room.say(thing, room.raining ? "Rain, coming right up." : "And it stops.");
        },
      },
      { id: "hearth", z: 0.12 },
      {
        id: "clock",
        z: 0.13,
        label: "The clock",
        idle: nod(),
        press: async (room, thing) => {
          play("chime");
          room.say(thing, "Late o’clock.");
          await room.hop(thing, 4);
        },
      },
      {
        id: "fire",
        art: "flameA",
        z: 0.125,
        idle: (time) => ({ sy: 1 + 0.06 * wave(time, 0.7), sx: 1 - 0.04 * wave(time, 0.9) }),
        label: "The fire",
        press: async (room, thing) => {
          play("fire");
          await room.to(thing, { sy: 1.2 }, 160);
          await room.to(thing, { sy: 1 }, 500, "spring");
        },
        start: { size: 0.7 },
      },
      { id: "logs", z: 0.127 },
      { id: "table", z: 0.14 },
      {
        id: "cupA",
        z: 0.18,
        label: "The red teacup",
        idle: nod(),
        press: talk("They came back. Again.", "I never gossip. Anyway,"),
      },
      {
        id: "cupB",
        z: 0.18,
        label: "The white teacup",
        idle: nod(1.1),
        press: talk("No! Who told you?", "Go on."),
      },
      { id: "basket", z: 0.3 },
      { id: "stove", z: 0.3 },
      { id: "steam", z: 0.31, hidden: true, idle: (time) => ({ sx: 1 + 0.12 * wave(time, 0.8) }) },
      {
        id: "kettle",
        z: 0.32,
        label: "The kettle",
        idle: breathe,
        press: async (room, thing) => {
          if (room.notes.has("singing")) return;
          room.notes.add("singing");
          play("sing");
          room.wear(thing, "kettleSing");
          const steam = room.get("steam");
          steam.sy = 0.1;
          steam.fade = 1;
          room.show(steam);
          void room.to(steam, { sy: 1 }, 700);
          for (const [i, id] of ["noteA", "noteB", "noteC"].entries()) {
            const note = room.get(id);
            Object.assign(note, { y: 130, fade: 1, turn: -14 });
            room.show(note);
            void room.to(note, { y: -60 - i * 50, turn: 16, fade: 0 }, 1700 + i * 300, "line");
          }
          for (let i = 0; i < 5; i += 1) {
            await room.to(room.get("lid"), { y: -24, turn: i % 2 ? 14 : -14 }, 150);
            await room.to(room.get("lid"), { y: 0, turn: 0 }, 150, "in");
          }
          room.wear(thing, "kettle");
          await room.to(steam, { fade: 0 }, 500);
          room.show(steam, false);
          room.notes.delete("singing");
        },
      },
      { id: "lid", z: 0.33 },
      { id: "noteA", z: 0.34, hidden: true },
      { id: "noteB", z: 0.34, hidden: true, start: { x: -40 } },
      { id: "noteC", art: "noteA", z: 0.34, hidden: true, start: { x: 90, size: 0.8 } },
      cat(660, 800, ["Turn it down.", "Now the rain."]),
      {
        id: "log",
        z: 0.44,
        start: { x: -210, y: 128, turn: -6 },
        label: "Pick up the log and put it on the fire",
        drag: {
          near: 150,
          place: async (room) => {
            const fire = room.get("fire");
            play("fire");
            await room.to(fire, { sx: 1.7, sy: 1.95 }, 260);
            await room.to(fire, { sx: 1.35, sy: 1.45 }, 700, "spring");
            room.say(fire, "Much better.");
          },
        },
      },
    ],
  },
  {
    name: "library",
    focus: 1200,
    top: 78,
    tags: [
      { on: "tome", text: "I fell off" },
      { on: "book", text: "Psst. I remember you" },
      { on: "pin", text: "Worth keeping?", after: "opened" },
    ],
    things: [
      { id: "shelf", z: 0.14 },
      {
        id: "candle",
        z: 0.15,
        label: "The candle",
        idle: (time) => ({ sy: 1 + 0.02 * wave(time, 0.8) }),
        press: talk("I’ve read everything on this shelf."),
      },
      { id: "case", z: 0.14 },
      { id: "lectern", z: 0.3 },
      { id: "pop", z: 0.305, hidden: true },
      {
        id: "book",
        z: 0.31,
        label: "Open the story’s memory",
        idle: breathe,
        press: async (room, thing) => {
          const pop = room.get("pop");
          room.say(
            thing,
            pop.shown
              ? "Chapter one: “Is there a room free?”"
              : "You arrived soaked. I wrote it down.",
          );
          if (!pop.shown) {
            pop.sy = 0.02;
            room.show(pop);
            await room.to(pop, { sy: 1 }, 800, "spring");
            room.notes.add("opened");
          } else {
            await room.hop(thing, 1);
          }
        },
      },
      {
        id: "stack",
        z: 0.4,
        label: "A pile of books",
        press: talk("Lorebooks. We only speak up when you mention us."),
      },
      cat(1412, 806, ["Shh.", "I’m in chapter four."], 0.95),
      {
        id: "tome",
        z: 0.43,
        label: "Pick up the fallen book and put it back on the shelf",
        drag: {
          lying: "tomeDown",
          near: 140,
          place: async (room) => {
            play("put");
            room.say(room.get("tome"), "Home at last.");
          },
        },
      },
      {
        id: "pin",
        z: 0.44,
        start: { x: 70, y: 252, turn: 70 },
        label: "Pick up the pin and pin the page",
        drag: {
          near: 120,
          place: async (room) => {
            play("lock");
            room.notes.add("pinned");
            room.say(room.get("book"), "Pinned. I won’t let that one go.");
            room.tell("A pinned memory stays until you unpin it.");
          },
        },
      },
    ],
  },
  {
    name: "supper",
    focus: 1220,
    tags: [
      { on: "pepper", text: "Nobody saved me a seat" },
      { on: "bread", text: "Me neither" },
    ],
    things: [
      { id: "lamp", z: 0.1, hangs: true, idle: sway },
      { id: "stool", z: 0.14 },
      { id: "table", z: 0.2 },
      {
        id: "teapot",
        z: 0.22,
        label: "The teapot",
        idle: nod(),
        press: talk("Sit anywhere, dear.", "More tea. Always more tea."),
      },
      {
        id: "jam",
        z: 0.22,
        label: "The jam jar",
        idle: nod(0.9),
        press: talk("Did you hear about the bread?", "I’ll tell you when they’ve gone."),
      },
      { id: "candles", z: 0.22, idle: (time) => ({ sy: 1 + 0.025 * wave(time, 0.7) }) },
      cat(330, 604, ["This is my chair.", "I don’t do groups."], 1),
      {
        id: "pepper",
        z: 0.43,
        start: { x: -230, y: 256, turn: -5 },
        label: "Seat the pepper mill at the table",
        press: talk("Down here!"),
        drag: { near: 150, place: seat },
      },
      {
        id: "bread",
        z: 0.44,
        start: { x: -110, y: 262, turn: 3 },
        label: "Seat the loaf of bread at the table",
        press: talk("A little help?"),
        drag: { near: 150, place: seat },
      },
    ],
  },
  {
    name: "studio",
    focus: 1240,
    tags: [
      { on: "brush", text: "Still wet" },
      { on: "potDusk", text: "A different light?", after: "painted" },
    ],
    things: [
      {
        id: "canvases",
        z: 0.14,
        label: "Finished paintings",
        press: talk("We were moments once."),
      },
      { id: "easel", z: 0.24 },
      { id: "painting", art: "paintSea", z: 0.245, canvas: true },
      { id: "stool", z: 0.3 },
      { id: "potDay", z: 0.31, label: "Paint it in daylight", press: paintIn("") },
      {
        id: "potDusk",
        z: 0.31,
        label: "Paint it at dusk",
        press: paintIn("rgba(214, 84, 44, 0.34)"),
      },
      {
        id: "potNight",
        z: 0.31,
        label: "Paint it at night",
        press: paintIn("rgba(24, 38, 92, 0.52)"),
      },
      cat(560, 806, ["Get my good side.", "Both are good."]),
      {
        id: "brush",
        z: 0.44,
        start: { x: 60, y: -10, turn: 14 },
        label: "Paint the canvas",
        drag: {
          move: (room, thing) => {
            const painting = room.get("painting");
            painting.art = `paint${room.inn.way}`;
            if (!thing.held) {
              void finishPainting(room);
              return;
            }
            const [x, y, w] = thing.box;
            const covered = room.dab(painting, x + w / 2 + thing.x, y + thing.y + 24, 34);
            if (covered > 0.62) void finishPainting(room);
          },
        },
      },
    ],
  },
  {
    name: "bedroom",
    focus: 1210,
    tags: [
      { on: "letterA", text: "Private!" },
      { on: "lamp", text: "Too bright?" },
      { on: "key", text: "Now it needs locking", after: "full" },
    ],
    things: [
      { id: "bed", z: 0.14 },
      { id: "nightstand", z: 0.18 },
      {
        id: "lamp",
        z: 0.19,
        label: "The bedside lamp",
        press: async (room, thing) => {
          room.dark = room.dark ? 0 : 1;
          room.wear(thing, room.dark ? "lampOff" : "lamp");
          room.say(thing, room.dark ? "Good night." : "Oh. Hello again.");
        },
      },
      { id: "chest", z: 0.26 },
      { id: "lid", art: "chestLid", z: 0.27, start: { y: -8, turn: -5 } },
      { id: "lock", z: 0.28, start: { turn: 12 } },
      cat(300, 566, ["You can have the edge.", "The letters? I read them all."], 1),
      { id: "slippers", z: 0.4, label: "The slippers", press: talk("Left.", "Right.") },
      {
        id: "letterA",
        z: 0.43,
        start: { x: -90, y: 212, turn: -9 },
        label: "Put the first letter in the chest",
        drag: { near: 150, place: post },
      },
      {
        id: "letterB",
        z: 0.43,
        start: { x: 150, y: 226, turn: 7 },
        label: "Put the second letter in the chest",
        drag: { near: 150, place: post },
      },
      {
        id: "key",
        z: 0.44,
        start: { x: 326, y: 138, turn: -4 },
        label: "Lock the chest with the key",
        drag: {
          near: 120,
          place: async (room, thing) => {
            for (const turn of [0, 45, 90]) await room.to(thing, { turn }, 120);
            play("lock");
            void room.to(room.get("lid"), { y: 0, turn: 0 }, 300, "spring");
            void room.to(room.get("lock"), { turn: 0 }, 300, "spring");
            await room.wait(250);
            room.say(room.get("lock"), "Locked. The key stays with you.");
            room.tell("A sync password works the same way: without it, the files can’t be read.");
            await room.to(thing, { x: 326, y: 0, turn: -4 }, 700);
            await room.to(thing, { y: 138 }, 260, "in");
          },
        },
      },
    ],
  },
  {
    name: "morning",
    focus: 1225,
    signs: [830, 836, 850],
    tags: [
      { on: "book-looks", text: "It’s all written down" },
      { on: "cap", text: "Someone overslept" },
      { on: "bell", text: "Ring for service" },
      { on: "drapeR", text: "What time is it?" },
    ],
    things: [
      { id: "sun", z: 0.02, start: { y: 110 } },
      { id: "hills", z: 0.03 },
      { id: "sash", z: 0.04 },
      { id: "drapeL", z: 0.05 },
      {
        id: "drapeR",
        z: 0.05,
        label: "Open the curtains",
        press: async (room) => {
          const open = room.notes.has("open");
          if (open) room.notes.delete("open");
          else room.notes.add("open");
          const width = open ? 1 : 0.32;
          void room.to(room.get("drapeL"), { sx: width, x: open ? 0 : -50 }, 420);
          void room.to(room.get("drapeR"), { sx: width, x: open ? 0 : 50 }, 420);
          await room.to(room.get("sun"), { y: open ? 110 : 0 }, 900, "spring");
        },
      },
      { id: "bookcase", z: 0.06 },
      ...features.map(
        ({ id, label }): ThingSpec => ({
          id: `book-${id}`,
          z: 0.061,
          title: label,
          label: `Open the book about: ${label}`,
          press: (room, thing) => {
            room.get("book-looks").used = true;
            play("pick");
            return room.inn.read(thing);
          },
        }),
      ),
      {
        id: "tray",
        z: 0.14,
        label: "Breakfast",
        press: talk("Eggs. The story can wait five minutes."),
      },
      {
        id: "moon",
        z: 0.2,
        label: "The innkeeper",
        idle: breathe,
        press: async (room, thing) => {
          room.say(thing, room.notes.has("up") ? "Take any room." : "Zzz.");
          await room.hop(thing, 1);
        },
      },
      { id: "desk", z: 0.26 },
      {
        id: "ledger",
        z: 0.27,
        label: "The guest book",
        press: talk("One line is left on this page. It’s yours."),
      },
      {
        id: "bell",
        z: 0.27,
        label: "Ring the bell",
        press: async (room, thing) => {
          play("bell");
          await room.hop(thing, 2);
          if (!room.notes.has("up"))
            room.say(room.get("moon"), "Mmf. Can’t hear you under this nightcap.");
        },
      },
      cat(560, 800, ["You’re leaving? Fine.", "Bring fish."]),
      { id: "hung", art: "capHung", z: 0.3, hidden: true, hangs: true },
      {
        id: "cap",
        z: 0.44,
        label: "Take off the innkeeper’s nightcap and hang it up",
        drag: {
          goal: [1496, 333],
          near: 170,
          place: async (room, thing) => {
            const moon = room.get("moon");
            room.show(thing, false);
            room.show(room.get("hung"));
            room.notes.add("up");
            room.get("drapeR").used = true;
            room.wear(moon, "moonUp");
            if (!room.notes.has("open"))
              void room.get("drapeR").spec.press?.(room, room.get("drapeR"));
            await room.hop(moon, 2);
            room.say(moon, "Morning already? Take any room.");
          },
        },
      },
    ],
  },
];
