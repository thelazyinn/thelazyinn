// Every room of the landing page, drawn as SVG. `bake.mjs` turns this into the pictures the page loads.
// Units: a room is 1600 by 900, and its floor starts at y 760.

export const C = {
  cream: "#fbf1dc",
  ink: "#33241c",
  amber: "#f2a93b",
  brick: "#c9502f",
  leaf: "#4f8a63",
  pine: "#2c5f50",
  teal: "#2f7a76",
  pink: "#eea79a",
  blue: "#4a78a3",
  night: "#2b4263",
  wood: "#b06f40",
  dark: "#7a4830",
  plum: "#7f3752",
  sand: "#e8c48c",
  fur: "#5a4a52",
  steel: "#a9a4a0",
  glow: "#ffd98a",
};
const f = (k) => `fill="${C[k] ?? k}"`;
const move = (x, y, s, inner, flip = 1) =>
  `<g transform="translate(${x} ${y}) scale(${s * flip} ${s})">${inner}</g>`;
const turn = (deg, x, y, inner) => `<g transform="rotate(${deg} ${x} ${y})">${inner}</g>`;

export const DOORS = {
  gable: "M690 760V480L800 372 910 480V760Z",
  arch: "M690 760V490a110 110 0 0 1 220 0V760Z",
  round: "M714 760A128 170 0 1 1 886 760Z",
  square: "M690 760V384H910V760Z",
};

const face = (x, y, s = 1, mouth = "smile", ink = "ink") => {
  const mouths = {
    smile: '<path d="M-7 13q7 7 14 0"/>',
    open: `<ellipse class="n" ${f(ink)} cx="0" cy="17" rx="8" ry="10"/>`,
    small: '<circle cx="0" cy="17" r="4"/>',
    flat: '<path d="M-6 16h12"/>',
  };
  return move(
    x,
    y,
    s,
    `<g class="t" stroke="${C[ink]}"><path d="M-15-4v7M15-4v7"/>${mouths[mouth]}</g>`,
  );
};
const flower = (x, y, k, r = 15) =>
  `<circle ${f(k)} cx="${x}" cy="${y}" r="${r}"/><circle class="n" ${f("amber")} cx="${x}" cy="${y}" r="${r / 3}"/>`;
const plant = (x, y, pot) =>
  `<path stroke="${C.leaf}" stroke-width="7" d="M${x} ${y - 44}c0-30-24-28-26-56M${x} ${y - 44}c0-40 26-30 28-66M${x} ${y - 44}v-46"/><path ${f(pot)} d="M${x - 26} ${y - 46}h52l-8 46h-36Z"/>`;
const frame = (x, y, w, h, inner, k = "dark") =>
  `<path ${f(k)} d="M${x} ${y}h${w}v${h}h${-w}Z"/><path ${f("cream")} d="M${x + 12} ${y + 12}h${w - 24}v${h - 24}h${24 - w}Z"/>${inner}`;
const books = (x, y, list) => {
  let out = "";
  let at = x;
  for (const [h, w, k] of list) {
    out += `<path ${f(k)} d="M${at} ${y - h}h${w}v${h}h${-w}Z"/>`;
    if (h > 80)
      out += `<path class="t" d="M${at + 5} ${y - h + 14}h${w - 10}M${at + 5} ${y - h + 24}h${w - 10}"/>`;
    at += w;
  }
  return out;
};
const boards = (k) =>
  `<g class="t f" stroke="${C[k]}"><path d="M-80 812H1680M-80 880H1680M-80 970H1680M-80 1090H1680M-80 1240H1680"/><path d="M180 762l-30 50M470 762l-14 50M1130 762l14 50M1420 762l30 50M320 812l-34 68M560 812l-20 68M1060 812l14 68M1290 812l34 68M120 880l-60 90M1360 880l46 90"/></g>`;
const runner = (k, line) =>
  `<path ${f(k)} d="M668 764H932L1010 900 1250 1580H350L590 900Z"/><path class="t" stroke="${C[line]}" d="M700 782H900M668 832H932M640 890H960"/>`;
const skirting = (k, line = true) =>
  `<path ${f(k)} d="M-90 640H1700V770H-90Z"/><path d="M-90 660H1700"/>${line ? `<path class="t f" d="${Array.from({ length: 15 }, (_, i) => `M${i * 120 - 40} 676V750`).join("")}"/>` : ""}`;

const cat = (awake) =>
  `<path d="M122 50c34 6 40-24 22-34"/><path ${f("fur")} d="M2 60q-6-44 44-52 66-8 82 40 2 14-14 14H12q-10 0-10-2Z"/><path ${f("fur")} d="M-4 28V2l16 12q12-4 24 0L52 2v26q2 30-28 30T-4 28Z"/><g stroke="${C.cream}">${
    awake
      ? `<g class="n"><circle ${f("amber")} cx="13" cy="32" r="6"/><circle ${f("amber")} cx="35" cy="32" r="6"/><circle ${f("ink")} cx="13" cy="32" r="2.6"/><circle ${f("ink")} cx="35" cy="32" r="2.6"/></g>`
      : '<path class="t" d="M8 34q5 5 10 0M30 34q5 5 10 0"/>'
  }<path class="t" d="M21 43q3 4 6 0"/></g>`;
const nightcap = `<path ${f("blue")} d="M880 372Q878 300 948 290 1034 284 1056 366 1012 326 968 336Z"/><circle ${f("cream")} cx="1057" cy="376" r="12"/><path ${f("cream")} d="M870 372Q914 330 968 326L972 344Q922 348 882 384Z"/>`;
const moon = (awake, cap) =>
  `<path ${f("amber")} d="M966.6 340.8A88 88 0 1 0 1038 456 68 68 0 0 1 934 416L952 407 933 392A68 68 0 0 1 966.6 340.8Z"/>${
    awake
      ? `<circle class="n" ${f("ink")} cx="900" cy="404" r="6"/><path d="M886 389q12-8 25-1"/><path class="t" d="M902 434q14 14 30 0"/>`
      : '<path d="M888 404q10 9 22 0"/><path class="t" d="M906 437q10 7 22 1"/>'
  }${cap ? nightcap : ""}`;
const lantern = `<path d="M0-34V12M-14 24c0-16 28-16 28 0"/><path ${f("brick")} d="M-24 44h48l-12-20h-24Z"/><path fill="#ffe2a0" d="M-20 44h40l8 78h-56Z"/><path ${f("brick")} d="M-32 122h64v14h-64Z"/><path class="n" ${f("amber")} d="M0 56c14 15 22 26 22 38a22 22 0 0 1-44 0c0-13 16-22 22-38Z"/><path class="t" d="M-12 94q4 4 9 0M4 94q4 4 9 0"/>`;
const flame = (a) =>
  a
    ? `<path ${f("brick")} d="M1340 556c50 54 74 84 74 124a74 74 0 0 1-148 0c0-34 28-52 36-80 16 14 24 24 30 42 12-30 14-56 8-86Z"/><path class="n" ${f("amber")} d="M1344 630c22 26 36 44 36 64a38 38 0 0 1-76 0c0-18 16-24 18-40 10 8 12 12 14 20 6-16 10-28 8-44Z"/>`
    : `<path ${f("brick")} d="M1326 566c40 40 86 74 86 116a73 73 0 0 1-146 0c0-26 14-40 22-70 16 8 22 20 30 32 10-24 14-46 8-78Z"/><path class="n" ${f("amber")} d="M1334 640c24 20 42 34 42 56a37 37 0 0 1-74 0c0-20 14-22 14-42 10 6 14 12 18 18 4-12 6-20 0-32Z"/>`;
const letter = (x, y, seal) =>
  `<path ${f("cream")} d="M${x} ${y}h104v66h-104Z"/><path class="t" d="M${x} ${y}l52 38 52-38"/><circle ${f(seal)} cx="${x + 52}" cy="${y + 40}" r="11"/>`;

// The three ways out of the hallway. The same scenes hang in its frame and come back in the studio.
const VIEWS = {
  sea: `<path class="n" fill="#bcd9d6" d="M0 0h200v140H0Z"/><circle ${f("amber")} cx="146" cy="38" r="17"/><path ${f("teal")} d="M-4 82q25-14 50 0t50 0 50 0 58 0v64H-4Z"/><path ${f("brick")} d="M58 82h72l-15 24H72Z"/><path ${f("cream")} d="M90 78V24l36 50Z"/><path class="t" stroke="${C.cream}" d="M14 114q12-8 24 0M134 122q12-8 24 0M80 128q12-8 24 0"/>`,
  wood: `<path class="n" fill="#f0c98a" d="M0 0h200v140H0Z"/><path ${f("sand")} d="M-4 106q60-18 110 0t100-4v44H-4Z"/><path ${f("pine")} d="M40 26l34 84H8ZM154 18l36 92h-70Z"/><path ${f("leaf")} d="M92 42l32 74H62Z"/><path d="M40 110v16M92 116v12M154 110v14"/>`,
  peak: `<path class="n" fill="#c8c1dd" d="M0 0h200v140H0Z"/><path ${f("blue")} d="M-4 142L56 44l44 66 40-84 68 116Z"/><path ${f("cream")} d="M56 44l-19 31 13-5 9 9 8-10 8 4ZM140 26l-17 36 13-6 9 11 9-10 8 3Z"/><path ${f("brick")} d="M92 118h22v20H92ZM88 118l15-14 15 14Z"/>`,
};
const view = (name, x, y, w, h) =>
  `<svg x="${x}" y="${y}" width="${w}" height="${h}" viewBox="0 0 200 140" preserveAspectRatio="xMidYMid slice" overflow="hidden">${VIEWS[name]}</svg>`;

/** @typedef {[number, number, number, number]} Box */
/** Name, the box it is drawn in, and the drawing. Names are what `src/landing/rooms.ts` refers to. */
/** One sign for each group of features, on the spine of its book and on its page. */
export const SYMBOLS = {
  story: '<path d="M-15 17L9-13q9-7 7 4L-7 11Z"/><path d="M-15 17h18"/>',
  characters:
    '<circle cx="-7" cy="-7" r="6"/><path d="M-18 13q0-13 11-13t11 13Z"/><path d="M5-13a6 6 0 1 1 1 12M10 2q9 2 9 11h-8"/>',
  pictures:
    '<path d="M-17-13H17V13H-17Z"/><path d="M-13 9l9-12 7 8 4-4 6 8"/><circle cx="8" cy="-6" r="2"/>',
  voice:
    '<path d="M-5-12a5 5 0 0 1 10 0v9a5 5 0 0 1-10 0Z"/><path d="M-12-4q0 12 12 12t12-12M0 8v9"/>',
  "long-stories": '<path d="M-13-16H13V16L0 7-13 16Z"/><path d="M-6-7H6M-6 0H6"/>',
  sync: '<path d="M-13-3a13 13 0 0 1 23-7M11-17v8H3M13 3a13 13 0 0 1-23 7M-11 17V9h8"/>',
  moods: '<path d="M0 15C-24 0-14-18-4-12q4 2 4 7 0-5 4-7C14-18 24 0 0 15Z"/>',
  looks: '<path d="M-18 0Q0-19 18 0 0 19-18 0Z"/><circle cx="0" cy="0" r="5"/>',
  writing:
    '<path d="M-16-10H16M-16 0H16M-16 10H16"/><g fill="#f2a93b"><circle cx="-6" cy="-10" r="4"/><circle cx="7" cy="0" r="4"/><circle cx="-2" cy="10" r="4"/></g>',
  ai: '<path d="M0-18l5 13 13 5-13 5-5 13-5-13-13-5 13-5Z"/>',
  addons: '<path d="M-14-8h8a5 5 0 1 1 9 0h9v8a5 5 0 1 1 0 9v7h-26Z"/>',
  private: '<path d="M-12-2h24v17h-24Z"/><path d="M-7-2v-6a7 7 0 0 1 14 0v6M0 5v4"/>',
  "every-day": '<path d="M-14-5h21v9q0 9-10 9t-11-9Z"/><path d="M7-3h5q6 5-5 9M-8-16v5M1-16v5"/>',
  "not-yet":
    '<path d="M-10-16h20q0 11-8 16 8 5 8 16h-20q0-11 8-16-8-5-8-16Z"/><path d="M-13-16h26M-13 16h26"/>',
};
const SPINES = [
  ["story", 0, 0, 128, "brick"],
  ["characters", 1, 0, 118, "teal"],
  ["pictures", 2, 0, 126, "cream"],
  ["voice", 3, 0, 112, "blue"],
  ["long-stories", 0, 1, 118, "plum"],
  ["sync", 1, 1, 126, "amber"],
  ["moods", 2, 1, 114, "pink"],
  ["looks", 3, 1, 128, "leaf"],
  ["writing", 0, 2, 126, "cream"],
  ["ai", 1, 2, 116, "night"],
  ["addons", 2, 2, 128, "brick"],
  ["private", 1, 3, 126, "teal"],
  ["every-day", 2, 3, 116, "amber"],
  ["not-yet", 3, 3, 122, "steel"],
];
// The bookcase and its books, a little smaller and still standing on the floor, so a short window shows the top shelf.
const shelved = ([x, y, w, h], inner) => [
  [x * 0.9 + 76, y * 0.9 + 77, w * 0.9, h * 0.9],
  move(76, 77, 0.9, inner),
];
const LIGHT = new Set(["cream", "amber", "pink", "steel"]);
const spines = Object.fromEntries(
  SPINES.map(([id, column, row, h, k]) => {
    const x = 643 + column * 62;
    const y = 266 + row * 160;
    const ink = LIGHT.has(k) ? "ink" : "cream";
    return [
      `book-${id}`,
      shelved(
        [x - 2, y - h - 2, 60, h + 4],
        `<path ${f(k)} d="M${x} ${y - h}q28-6 56 0V${y}H${x}Z"/><path class="t" stroke="${C[ink]}" d="M${x + 9} ${y - h + 17}h38M${x + 9} ${y - 16}h38"/>${`<g class="t" stroke="${C[ink]}">${move(x + 28, y - h / 2, 0.92, SYMBOLS[id])}</g>`}`,
      ),
    ];
  }),
);

export const ROOMS = [
  {
    name: "door",
    paint: "#2b4263",
    floor: "#3c5a4d",
    door: "gable",
    pattern: [
      190,
      170,
      `<path class="n" fill="#fbf1dc" opacity=".5" d="M40 40l3 8 8 3-8 3-3 8-3-8-8-3 8-3ZM140 120l2 5 5 2-5 2-2 5-2-5-5-2 5-2Z"/>`,
    ],
    back: `<path ${f("#22344f")} d="M-80 640Q120 520 330 610T760 560T1200 600T1700 540V770H-80Z"/><path ${f("#3b2c30")} d="M1112 96h68v110h-68ZM1100 78h92v24h-92Z"/>
      <path ${f("#e39a45")} d="M600 770V330H1236V770Z"/><path class="t" stroke="#a8602c" opacity=".55" d="${Array.from({ length: 34 }, (_, i) => `M${620 + ((i * 97) % 570)} ${360 + Math.floor(i / 4) * 46}h28`).join("")}"/>
      <path ${f("brick")} d="M540 344L640 172H1200L1300 344Z"/><path class="t f" d="M600 258H1240M576 300H1264M622 216H1218M660 174l-22 42M760 174l-14 42M860 174l-6 42M960 174v42M1060 174l8 42M1150 174l18 42M700 216l-16 42M820 216l-8 42M930 216v42M1040 216l8 42M1140 216l18 42M650 258l-22 42M770 258l-12 42M890 258l-4 42M1010 258l4 42M1120 258l16 42M620 300l-20 42M740 300l-14 42M860 300l-6 42M980 300l4 42M1090 300l12 42M1200 300l20 42"/>
      <path fill="#3b3a4a" d="M1010 440h150v150h-150Z"/><path d="M1085 440v150M1010 515h150"/><path ${f("dark")} d="M994 590h182v18H994Z"/><path ${f("pine")} d="M970 436h36v160h-36ZM1164 436h36v160h-36Z"/><path class="t f" d="M978 462h20M978 490h20M978 518h20M978 546h20M1172 462h20M1172 490h20M1172 518h20M1172 546h20"/><path ${f("sand")} d="M668 770V470L800 340 932 470V770Z"/>`,
    front: `<path ${f("#8d8a86")} d="M660 764H940L1020 900 1180 1580H420L580 900Z"/><path class="t f" d="M640 800H960M610 850H990M700 764l-20 36M860 764l20 36M760 800l-10 50M900 800l20 50M700 850l-20 90M820 850v90"/>`,
    art: {
      leaf: [
        [690, 372, 220, 388],
        `<path ${f("pine")} d="M694 758V482L800 378 906 482V758Z"/><path class="t f" d="M764 416V756M836 416V756"/><circle ${f("glow")} cx="800" cy="500" r="30"/><path class="t" d="M800 470v60M770 500h60"/><circle ${f("amber")} cx="880" cy="610" r="9"/>`,
      ],
      knocker: [
        [770, 552, 60, 72],
        `<path ${f("amber")} d="M786 560h28v18h-28Z"/><circle cx="800" cy="596" r="19" stroke-width="13"/><circle cx="800" cy="596" r="19" stroke="${C.amber}" stroke-width="6"/>`,
      ],
      window: [
        [1010, 440, 150, 150],
        `<path ${f("glow")} d="M1010 440h150v150h-150Z"/><path d="M1085 440v150M1010 515h150"/>`,
      ],
      moon: [
        [1220, -120, 280, 430],
        `<path stroke="${C.cream}" class="t" d="M1346-300V110M1450-300V150"/>${move(420, -200, 1, moon(false, true))}`,
      ],
      moonUp: [
        [1220, -120, 280, 430],
        `<path stroke="${C.cream}" class="t" d="M1346-300V110M1450-300V150"/>${move(420, -200, 1, moon(true, true))}`,
      ],
      lantern: [[916, 392, 110, 170], `<path d="M922 400h46"/>${move(966, 430, 0.86, lantern)}`],
      flowers: [
        [1006, 556, 178, 64],
        `<path ${f("leaf")} d="M1012 606q-4-30 22-28 8-26 32-14 20-16 36 6 26-12 34 12 30-6 34 26Z"/>${flower(1050, 586, "pink", 9)}${flower(1112, 582, "cream", 9)}${flower(1148, 594, "pink", 9)}`,
      ],
      bush: [
        [1190, 610, 330, 196],
        `<path ${f("pine")} d="M1200 798q-26-70 40-84 8-70 82-58 56-44 96 22 80-6 76 66 40 20 16 54Z"/><path class="t f" d="M1270 740q14-18 30 0M1380 710q14-18 30 0M1440 768q14-18 30 0M1330 776q14-18 30 0"/>`,
      ],
      hedge: [
        [-60, 700, 420, 260],
        `<path ${f("#1f4a40")} d="M-70 960V790q50-70 110-20 30-90 110-40 80-60 120 40 90 0 80 190Z"/><path class="t f" d="M40 830q16-20 34 0M150 800q16-20 34 0M250 850q16-20 34 0"/>`,
      ],
      umbrella: [
        [990, 806, 220, 60],
        `<path stroke-width="8" d="M1010 838H1196q14-2 10-18"/><path ${f("brick")} d="M1030 838q50-28 124-10v20q-74 18-124-10Z"/><path class="t" d="M1040 838h112"/>`,
      ],
      umbrellaUp: [
        [462, 580, 240, 190],
        `<path stroke-width="8" d="M582 600V748q0 16 16 14"/><path ${f("brick")} d="M466 682q8-92 116-94 108 2 116 94-20-18-38 0-20-20-40 0-18-16-38 0-20-16-40 0-18-20-38 0-18-18-38 0Z"/><path class="t" d="M582 588q-40 40-40 94M582 588q40 40 38 94"/>`,
      ],
    },
  },
  {
    name: "hallway",
    paint: "#eab352",
    floor: "#a65a38",
    door: "arch",
    pattern: [
      110,
      130,
      `<g class="t" stroke="#c98527" opacity=".8"><path d="M30 60V34M30 48c-12 0-14-10-14-14 10 0 14 6 14 14ZM30 42c12 0 14-10 14-14-10 0-14 6-14 14Z"/><path d="M85 125V99M85 113c-12 0-14-10-14-14 10 0 14 6 14 14ZM85 107c12 0 14-10 14-14-10 0-14 6-14 14Z"/></g>`,
    ],
    back: `${skirting("#f6dca4")}${move(182, -60, 1, frame(576, 300, 84, 110, view("wood", 588, 312, 60, 86)))}<path stroke-width="7" d="M940 70v42M940 112h0"/><path ${f("glow")} d="M906 150q0-40 34-40t34 40Z"/><path class="t" d="M900 150h80"/>`,
    front: boards("ink") + runner("teal", "amber"),
    art: {
      table: [
        [92, 540, 386, 232],
        `<path ${f("wood")} d="M100 560H470V584H100Z"/><path ${f("wood")} d="M122 584h22l-4 184h-14ZM428 584h22l-4 184h-14Z"/><path ${f("wood")} d="M150 584H420V640H150Z"/><circle ${f("amber")} cx="286" cy="612" r="8"/>`,
      ],
      vase: [
        [130, 376, 150, 190],
        `<path stroke="${C.leaf}" d="M190 490q-6-50-34-66M198 490q0-60 6-84M206 490q10-44 40-54"/>${flower(154, 420, "brick")}${flower(205, 400, "pink", 17)}${flower(250, 434, "cream", 14)}<path ${f("blue")} d="M176 560q-26-54 6-70h30q32 16 6 70Z"/>`,
      ],
      phone: [
        [310, 470, 120, 96],
        `<path ${f("ink")} d="M326 560q0-40 24-44h36q24 4 24 44Z"/><path ${f("ink")} d="M318 510q50-34 100 0l-6 16h-22l-6-14h-32l-6 14h-22Z"/><circle ${f("cream")} cx="368" cy="538" r="13"/>`,
      ],
      stand: [
        [1310, 236, 180, 536],
        `<path ${f("dark")} d="M1384 270h14V730h-14Z"/><path ${f("dark")} d="M1391 730l-60 36M1391 730l60 36M1391 730v36" style="stroke-width:12"/><path d="M1391 300q-50 0-54-34M1391 300q50 0 54-34M1391 350q-40 0-44-26M1391 350q40 0 44-26" style="stroke-width:9"/><path ${f("leaf")} d="M1408 262q4-30 38-28 36 0 36 28 14 4 12 12h-96q0-8 10-12Z"/>`,
      ],
      umbrellas: [
        [1470, 600, 90, 172],
        `<path stroke-width="7" d="M1500 690V622q0-14 14-12M1526 690V632q0-14 14-10"/><path ${f("brick")} d="M1492 700l8-60 10 60Z"/><path ${f("blue")} d="M1518 700l8-52 10 52Z"/><path ${f("teal")} d="M1482 690h70l-8 78h-54Z"/>`,
      ],
      post: [
        [1000, 316, 130, 456],
        `<path ${f("wood")} d="M1052 330h26V764h-26Z"/><path ${f("leaf")} d="M1000 766q8-34 34-22 10-30 34-10 24-22 36 8 28-8 30 24Z"/>`,
      ],
      sea: [
        [964, 348, 204, 68],
        `<path ${f("brick")} d="M970 356H1130l30 27-30 27H970Z"/><path class="t" d="M996 390q10-10 20 0t20 0 20 0 20 0M1026 374l14-10 14 10"/>`,
      ],
      wood: [
        [962, 416, 204, 68],
        `<path ${f("cream")} d="M1160 424H1000l-32 27 32 27h160Z"/>${move(1060, 446, 0.9, face(0, 0))}<path class="t" d="M1118 464l12-24 12 24Z"/>`,
      ],
      peak: [
        [974, 484, 180, 68],
        `<path ${f("teal")} d="M980 492H1120l28 25-28 25H980Z"/><path class="t" d="M1006 530l16-24 12 14 10-10 16 20"/>`,
      ],
      viewSea: [
        [1064, 150, 200, 150],
        frame(1070, 156, 188, 138, view("sea", 1082, 168, 164, 114)),
      ],
      viewWood: [
        [1064, 150, 200, 150],
        frame(1070, 156, 188, 138, view("wood", 1082, 168, 164, 114)),
      ],
      viewPeak: [
        [1064, 150, 200, 150],
        frame(1070, 156, 188, 138, view("peak", 1082, 168, 164, 114)),
      ],
      coat: [
        [1282, 296, 122, 262],
        `<path d="M1344 304v-12"/><path ${f("brick")} d="M1328 306q16 10 32 0 24 8 28 40l8 120-22 2-6-70 6 146q-32 14-62 0l6-146-8 70-22-2 10-120q6-32 30-40Z"/><path class="t f" d="M1344 316v232"/><g class="n" ${f("amber")}><circle cx="1354" cy="370" r="5"/><circle cx="1354" cy="410" r="5"/><circle cx="1354" cy="450" r="5"/></g><path class="t" d="M1318 456h16M1328 308l16 24 16-24"/>`,
      ],
      coatDown: [
        [1180, 792, 210, 78],
        `<path ${f("brick")} d="M1186 860q-6-34 30-36 10-30 46-22 34-14 56 10 40-4 44 26 24 8 18 22Z"/><path class="t f" d="M1220 850q30-34 70-20M1300 826q20 10 16 30M1246 812q10 14 0 26"/><g class="n" ${f("amber")}><circle cx="1290" cy="842" r="5"/><circle cx="1322" cy="846" r="5"/></g><path class="t" d="M1356 838l14 12"/>`,
      ],
      boots: [
        [506, 786, 204, 90],
        `<path ${f("dark")} d="M516 862v-44q0-22 22-22h10q14 26 48 34 14 4 12 32Z"/><path ${f("dark")} d="M612 868v-44q0-22 22-22h8q12 24 40 32 14 4 12 34Z"/><path class="t f" d="M518 850h88M614 856h78"/>`,
      ],
    },
  },
  {
    name: "common",
    paint: "#2f7a76",
    floor: "#8a4f35",
    door: "round",
    pattern: [
      80,
      80,
      `<path class="t" stroke="#4d9690" opacity=".7" d="M40 8L72 40 40 72 8 40Z"/>`,
    ],
    back: `<path ${f("#8a4f35")} d="M-90 744H1700V770H-90Z"/><path ${f("dark")} d="M-90-10H1700V34H-90Z"/><path ${f("dark")} d="M480 34l-46 60V34ZM1010 34l46 60V34Z"/><path ${f("dark")} d="M936 226h150v170H936Z"/><path fill="#22344f" d="M950 240h122v142H950Z"/><path ${f("pine")} d="M950 382v-30q30-26 62-6 30-22 60 0v36Z"/><path ${f("cream")} d="M920 396h182v16H920Z"/><path stroke-width="7" d="M910 212h202"/>${move(192, -10, 1, frame(560, 190, 96, 96, `<path ${f("amber")} d="M590 246q-10-30 18-32 30 4 18 32-8 12-18 12t-18-12Z"/>`, "amber"))}`,
    front: `${boards("ink")}<ellipse ${f("brick")} cx="800" cy="836" rx="330" ry="44"/><ellipse class="t" stroke="${C.cream}" cx="800" cy="836" rx="290" ry="33"/>`,
    art: {
      curtains: [
        [906, 206, 210, 192],
        `<path ${f("brick")} d="M930 212q6 100-16 176 40 0 44-14 14-80 4-162ZM1092 212q-6 100 16 176-40 0-44-14-14-80-4-162Z"/>`,
      ],
      hearth: [
        [1130, 140, 420, 632],
        `<path ${f("sand")} d="M1200 150V400H1480V150Z"/><path ${f("sand")} d="M1160 768V420H1520V768Z"/><path ${f("wood")} d="M1140 392H1540V424H1140Z"/><path class="t f" d="M1220 200h40M1400 230h44M1230 300h34M1180 470h34M1470 520h32M1180 620h28M1460 660h36M1300 446h60M1200 540h20"/><path fill="#33201f" d="M1226 768V580q0-90 114-90t114 90V768Z"/>${frame(1286, 206, 108, 110, view("peak", 1298, 218, 84, 86))}${plant(1204, 392, "leaf")}`,
      ],
      clock: [
        [1424, 296, 72, 100],
        `<path ${f("cream")} d="M1430 392v-60a30 30 0 0 1 60 0v60Z"/><circle class="t" cx="1460" cy="334" r="18"/><path class="t" d="M1460 324v10l8 5"/>`,
      ],
      flameA: [[1250, 540, 180, 220], flame(true)],
      flameB: [[1250, 540, 180, 220], flame(false)],
      logs: [
        [1240, 716, 200, 56],
        `<path stroke-width="20" d="M1262 758l156-28M1262 730l156 28"/><path stroke-width="12" stroke="${C.dark}" d="M1262 758l156-28M1262 730l156 28"/>`,
      ],
      log: [
        [1258, 690, 170, 46],
        `<path ${f("wood")} d="M1274 696H1410q12 0 12 17t-12 17H1274Z"/><ellipse ${f("sand")} cx="1274" cy="713" rx="11" ry="17"/><path class="t f" d="M1300 708h40M1330 720h54M1372 706h20"/>`,
      ],
      table: [
        [106, 598, 430, 174],
        `<path ${f("wood")} d="M116 604H520q8 0 8 10t-8 10H116Z"/><path ${f("wood")} d="M146 624h20l-10 142h-14ZM474 624h20l6 142h-14Z"/><path ${f("pink")} d="M210 624H430l-22 44-24-26-26 34-26-34-26 34-26-34-22 24Z"/>`,
      ],
      cupA: [
        [154, 530, 120, 76],
        `<path d="M184 550q-26-2-24 16t34 12"/><path ${f("brick")} d="M184 536h84q0 62-42 62t-42-62Z"/>${face(226, 562, 0.85)}`,
      ],
      cupB: [
        [312, 538, 112, 68],
        `<path d="M392 556q26-2 24 14t-32 10"/><path ${f("cream")} d="M318 544h76q0 56-38 56t-38-56Z"/>${face(356, 566, 0.8, "small")}`,
      ],
      kettle: [
        [930, 526, 240, 200],
        `<path stroke-width="8" d="M986 612c-8-92 112-92 104 0"/><path ${f("amber")} d="M1104 668c32-4 30-40 58-50l12 14c-22 14-22 60-62 64"/><path ${f("amber")} d="M966 720c-24-50 0-108 72-108s96 58 72 108Z"/>${face(1036, 660, 1)}`,
      ],
      kettleSing: [
        [930, 526, 240, 200],
        `<path stroke-width="8" d="M986 612c-8-92 112-92 104 0"/><path ${f("amber")} d="M1104 668c32-4 30-40 58-50l12 14c-22 14-22 60-62 64"/><path ${f("amber")} d="M966 720c-24-50 0-108 72-108s96 58 72 108Z"/>${face(1036, 656, 1.2, "open")}`,
      ],
      lid: [
        [994, 574, 90, 44],
        `<path ${f("brick")} d="M1000 614c8-26 68-26 76 0Z"/><circle ${f("brick")} cx="1038" cy="586" r="8"/>`,
      ],
      stove: [
        [950, 716, 176, 90],
        `<path stroke-width="8" d="M988 746l-12 56M1088 746l12 56"/><path ${f("dark")} d="M958 722H1118l-14 24H972Z"/>`,
      ],
      steam: [
        [1160, 440, 70, 176],
        `<path stroke="${C.cream}" stroke-width="11" d="M1176 606c44-26 8-60 34-90 20-26-14-40 4-66"/>`,
      ],
      noteA: [
        [1100, 380, 90, 100],
        `<path ${f("amber")} d="M1130 470a16 13 0 1 1-8-12v-62l44-12v60a16 13 0 1 1-8-12v-34l-28 8Z"/>`,
      ],
      noteB: [
        [1256, 326, 64, 104],
        `<path ${f("pink")} d="M1290 420a16 13 0 1 1-8-12v-66l30 14v14l-22-10Z"/>`,
      ],
      basket: [
        [1470, 730, 110, 100],
        `<circle ${f("sand")} cx="1504" cy="752" r="14"/><circle ${f("sand")} cx="1536" cy="750" r="15"/><path ${f("wood")} d="M1478 760h90l-10 62h-70Z"/><path class="t f" d="M1484 780h78M1488 800h70"/>`,
      ],
    },
  },
  {
    name: "library",
    paint: "#7f3752",
    floor: "#4d2c3f",
    door: "square",
    pattern: [
      120,
      140,
      `<g class="t" stroke="#9c5470" opacity=".85"><path d="M60 20c22 22 22 44 0 66-22-22-22-44 0-66ZM60 86v24M46 100q14-12 28 0"/><path d="M0 90c22 22 22 44 0 66M120 90c-22 22-22 44 0 66"/></g>`,
    ],
    back: `<path ${f("#4d2c3f")} d="M-90 742H1700V770H-90Z"/><path ${f("dark")} d="M936 190H1090V206H936Z"/>${books(
      948,
      190,
      [
        [70, 20, "teal"],
        [84, 24, "amber"],
        [60, 18, "cream"],
        [76, 22, "brick"],
      ],
    )}${plant(1062, 190, "leaf")}${move(194, -20, 1, frame(560, 250, 92, 112, `<circle class="t" ${f("sand")} cx="606" cy="298" r="18"/><path class="t" d="M582 344q24-32 48 0"/>`))}`,
    front: boards("cream") + runner("amber", "ink"),
    art: {
      case: [
        [1120, 60, 420, 712],
        `<path ${f("dark")} d="M1130 80H1530V768H1130Z"/><path fill="#4b2a20" d="M1150 100H1510V236H1150ZM1150 256H1510V396H1150ZM1150 416H1510V556H1150ZM1150 576H1510V748H1150Z"/>
        ${books(1160, 236, [
          [96, 26, "brick"],
          [110, 22, "teal"],
          [84, 30, "sand"],
          [104, 24, "blue"],
          [92, 20, "cream"],
        ])}${plant(1336, 236, "leaf")}${books(1390, 236, [
          [100, 24, "amber"],
          [88, 26, "plum"],
          [108, 22, "pink"],
          [90, 26, "teal"],
        ])}
        ${books(1160, 396, [
          [100, 24, "amber"],
          [86, 28, "pink"],
          [110, 22, "leaf"],
        ])}<circle ${f("blue")} cx="1290" cy="340" r="38"/><path class="t" ${f("leaf")} d="M1266 326q16-14 28 0t18 22q-20 10-30-4t-16-18Z"/><path d="M1290 378v16M1266 394h48"/>${books(
          1350,
          396,
          [
            [104, 26, "cream"],
            [92, 22, "brick"],
            [112, 28, "blue"],
            [84, 24, "sand"],
            [98, 24, "leaf"],
          ],
        )}
        ${books(1210, 556, [
          [96, 22, "brick"],
          [110, 26, "blue"],
          [84, 20, "amber"],
        ])}${books(1330, 556, [
          [108, 26, "leaf"],
          [90, 24, "brick"],
        ])}${books(1432, 556, [
          [100, 28, "pink"],
          [104, 26, "teal"],
        ])}
        ${books(1160, 748, [
          [130, 34, "plum"],
          [144, 30, "sand"],
          [120, 36, "teal"],
          [138, 28, "brick"],
        ])}<path ${f("wood")} d="M1310 748v-80h110v80Z"/><path class="t" d="M1346 700h36"/>${books(
          1440,
          748,
          [
            [132, 30, "amber"],
            [120, 34, "blue"],
          ],
        )}`,
      ],
      shelf: [
        [96, 540, 430, 232],
        `<path ${f("dark")} d="M110 560H510V766H110Z"/><path fill="#4b2a20" d="M128 580H492V748H128Z"/>${books(
          136,
          748,
          [
            [120, 28, "teal"],
            [134, 32, "brick"],
            [110, 26, "cream"],
            [128, 30, "amber"],
            [116, 24, "leaf"],
          ],
        )}${books(300, 748, [
          [136, 30, "pink"],
          [112, 34, "blue"],
          [126, 28, "sand"],
          [118, 30, "plum"],
          [134, 28, "teal"],
          [108, 26, "brick"],
        ])}<path ${f("dark")} d="M96 544H524V564H96Z"/>`,
      ],
      candle: [
        [400, 450, 60, 96],
        `<path ${f("cream")} d="M420 540v-46h22v46Z"/><path d="M404 540h54" stroke-width="9"/><path ${f("amber")} d="M431 456c10 12 14 18 14 26a14 14 0 0 1-28 0c0-8 10-14 14-26Z"/>`,
      ],
      lectern: [
        [920, 634, 296, 160],
        `<path ${f("wood")} d="M1050 664h36v104h-36Z"/><path ${f("wood")} d="M1000 790q0-24 30-24h76q30 0 30 24Z"/><path ${f("wood")} d="M930 640H1206L1186 672H950Z"/>`,
      ],
      book: [
        [924, 494, 290, 154],
        `<path ${f("brick")} d="M930 644l24-128q58-24 114 8 56-32 114-8l24 128Z"/><path ${f("cream")} d="M948 632l20-114q52-18 100 12v116q-54-28-120-14ZM1188 632l-20-114q-52-18-100 12v116q54-28 120-14Z"/><path class="t f" d="M984 540q34-8 66 6M980 562q36-8 70 6M1152 540q-34-8-66 6M1156 562q-36-8-70 6"/><path class="t" d="M1002 586v7M1130 586v7M1056 606q12 9 24 0"/>`,
      ],
      pop: [
        [950, 386, 240, 138],
        `<path ${f("leaf")} d="M962 522q30-34 60-10 40-30 80 4 40-26 74 6Z"/><path ${f("sand")} d="M1026 508v-62h84v62Z"/><path ${f("brick")} d="M1012 452l56-50 56 50Z"/><path ${f("pine")} d="M1056 508v-34h24v34Z"/><path ${f("amber")} d="M1146 414a16 16 0 1 0 14 26 13 13 0 0 1-14-26Z"/>`,
      ],
      tome: [
        [1382, 440, 48, 118],
        `<path ${f("cream")} d="M1387 446h38v110h-38Z"/><path ${f("amber")} d="M1387 462h38v18h-38Z"/><path class="t" d="M1396 496h20M1396 508h20"/>`,
      ],
      tomeDown: [
        [1230, 812, 150, 50],
        `<path ${f("cream")} d="M1236 822H1372v34H1236Z"/><path ${f("amber")} d="M1258 822h20v34h-20Z"/><path class="t" d="M1300 832h48M1300 844h34"/>`,
      ],
      pin: [
        [990, 540, 44, 64],
        `<path class="t" d="M1012 576v24"/><path ${f("amber")} d="M996 576q0-14 10-16l-2-10h16l-2 10q10 2 10 16Z"/>`,
      ],
      stack: [
        [420, 806, 190, 84],
        `<path ${f("teal")} d="M430 884v-24h140v24Z"/><path ${f("cream")} d="M440 860v-20h128v20Z"/><path ${f("brick")} d="M426 840v-24h136v24Z"/>`,
      ],
    },
  },
  {
    name: "supper",
    paint: "#3f6c4c",
    floor: "#9a5a3c",
    door: "arch",
    pattern: [
      96,
      96,
      `<g class="n" fill="#4b7a58" opacity=".8"><path d="M0 0h48v48H0ZM48 48h48v48H48Z"/></g>`,
    ],
    back: `${skirting("#f1dcb0")}<path ${f("dark")} d="M930 214H1530V230H930Z"/><path d="M960 230v24M1500 230v24"/>${[980, 1080, 1180].map((x, i) => `<circle ${f(["cream", "pink", "cream"][i])} cx="${x}" cy="172" r="40"/><circle class="t" cx="${x}" cy="172" r="24"/>`).join("")}<path ${f("brick")} d="M1262 214v-60h50v60Z"/><path ${f("teal")} d="M1330 214v-44h44v44Z"/>${plant(1430, 214, "amber")}<path ${f("sand")} d="M1478 214v-34h36v34Z"/>${move(189, -70, 1, frame(566, 270, 90, 110, `<path ${f("brick")} d="M588 320q22-30 46 0-4 34-23 36-20-2-23-36Z"/><path stroke="${C.leaf}" d="M611 304q4-12 14-14"/>`, "wood"))}`,
    front: boards("ink") + runner("plum", "amber"),
    art: {
      lamp: [
        [1150, 226, 160, 130],
        `<path d="M1230 60V270"/><path ${f("amber")} d="M1160 330q10-62 70-62t70 62Z"/><path ${f("glow")} d="M1208 330a22 18 0 0 0 44 0Z"/>`,
      ],
      table: [
        [916, 604, 610, 170],
        `<path ${f("wood")} d="M960 640h26l-8 128h-16ZM1456 640h26l6 128h-16Z"/><path ${f("wood")} d="M924 612H1518v26H924Z"/><path ${f("cream")} d="M940 622H1502v46l-28-18-30 26-32-26-30 26-32-26-30 26-32-26-30 26-32-26-30 26-32-26-30 26-32-26-30 22Z"/>`,
      ],
      teapot: [
        [930, 484, 150, 134],
        `<path stroke-width="10" d="M952 548q-24 4-16 30t30 18"/><path ${f("blue")} d="M1040 572q20-4 22-34l14 4q0 46-30 58Z"/><path ${f("blue")} d="M958 612q-20-90 46-92 64 2 46 92Z"/><path ${f("cream")} d="M976 526q4-20 28-20t28 20Z"/><circle ${f("brick")} cx="1004" cy="500" r="8"/>${face(1004, 560)}`,
      ],
      jam: [
        [1098, 510, 92, 108],
        `<path ${f("brick")} d="M1108 612v-58q0-12 12-12h48q12 0 12 12v58Z"/><path ${f("cream")} d="M1106 520h76v24h-76Z"/><path class="t" d="M1120 520v24M1138 520v24M1156 520v24"/>${face(1144, 570, 0.95, "small", "cream")}`,
      ],
      pepper: [
        [1218, 468, 76, 150],
        `<path ${f("dark")} d="M1230 612l8-80q-10-14 0-26h36q10 12 0 26l8 80Z"/><circle ${f("amber")} cx="1256" cy="488" r="14"/>${face(1256, 560, 0.85, "flat", "cream")}`,
      ],
      bread: [
        [1318, 524, 160, 94],
        `<path ${f("wood")} d="M1328 612q-12-76 40-80 34-10 62 0 52 6 38 80Z"/><path class="t" d="M1360 548l12 14M1392 542l10 16M1424 546l8 14"/>${face(1398, 580)}`,
      ],
      candles: [
        [1490, 520, 40, 98],
        `<path ${f("cream")} d="M1500 612v-46h20v46Z"/><path ${f("amber")} d="M1510 526c10 12 13 17 13 24a13 13 0 0 1-26 0c0-7 9-13 13-24Z"/>`,
      ],
      stool: [
        [250, 610, 170, 162],
        `<path ${f("wood")} d="M262 640h144v22H262Z"/><path ${f("wood")} d="M282 662h18l-8 104h-14ZM370 662h18l4 104h-14Z"/><path ${f("sand")} d="M284 640q6-24 50-24t50 24Z"/>`,
      ],
    },
  },
  {
    name: "studio",
    paint: "#e39a88",
    floor: "#6d5061",
    door: "gable",
    pattern: [
      100,
      90,
      `<g class="t" stroke="#c97864" opacity=".75"><path d="M20 30q14-16 28 0t28 0M50 74q12-12 24 0"/></g>`,
    ],
    back: `<path ${f("#6d5061")} d="M-90 742H1700V770H-90Z"/>${move(190, 20, 1, frame(560, 200, 100, 80, view("sea", 572, 212, 76, 56), "teal"))}${frame(930, 120, 90, 110, view("wood", 942, 132, 66, 86), "dark")}<path ${f("dark")} d="M1400 330H1560V346H1400Z"/>${plant(1436, 330, "teal")}<path ${f("cream")} d="M1484 330v-50h44v50Z"/><path d="M1496 280l-4-40M1506 280v-52M1518 280l6-36"/>`,
    front: `${boards("cream")}<g class="n"><ellipse ${f("amber")} cx="1010" cy="846" rx="26" ry="8"/><ellipse ${f("teal")} cx="1330" cy="830" rx="20" ry="7"/><ellipse ${f("brick")} cx="1090" cy="872" rx="16" ry="6"/></g>${runner("blue", "cream")}`,
    art: {
      easel: [
        [1010, 160, 330, 632],
        `<path ${f("wood")} d="M1166 170h18V600h-18Z"/><path ${f("wood")} d="M1080 600h20l-50 186h-20ZM1250 600h20l50 186h-20Z"/><path ${f("wood")} d="M1020 566H1330V594H1020Z"/><path ${f("cream")} d="M1030 250H1320V566H1030Z"/><path class="t f" d="M1044 264H1306V552H1044Z"/>`,
      ],
      paintSea: [[1044, 264, 262, 288], view("sea", 1044, 264, 262, 288)],
      paintWood: [[1044, 264, 262, 288], view("wood", 1044, 264, 262, 288)],
      paintPeak: [[1044, 264, 262, 288], view("peak", 1044, 264, 262, 288)],
      brush: [
        [1352, 420, 40, 210],
        `<path ${f("amber")} d="M1364 520h16l-4 106h-8Z"/><path ${f("steel")} d="M1360 486h24v36h-24Z"/><path ${f("brick")} d="M1360 486q-6-30 12-56 18 26 12 56Z"/>`,
      ],
      stool: [
        [1370, 640, 170, 132],
        `<path ${f("wood")} d="M1380 650h150v20h-150Z"/><path ${f("wood")} d="M1398 670h18l-8 96h-14ZM1494 670h18l6 96h-14Z"/>`,
      ],
      potDay: [
        [1378, 596, 52, 58],
        `<path ${f("cream")} d="M1386 610h36v40h-36Z"/><ellipse ${f("amber")} cx="1404" cy="610" rx="18" ry="7"/>`,
      ],
      potDusk: [
        [1430, 596, 52, 58],
        `<path ${f("cream")} d="M1438 610h36v40h-36Z"/><ellipse ${f("brick")} cx="1456" cy="610" rx="18" ry="7"/>`,
      ],
      potNight: [
        [1482, 596, 52, 58],
        `<path ${f("cream")} d="M1490 610h36v40h-36Z"/><ellipse ${f("blue")} cx="1508" cy="610" rx="18" ry="7"/>`,
      ],
      canvases: [
        [96, 500, 360, 272],
        `${turn(-6, 200, 640, frame(120, 540, 150, 210, view("peak", 132, 552, 126, 186), "wood"))}${turn(5, 340, 660, frame(270, 590, 160, 166, view("wood", 282, 602, 136, 142), "teal"))}`,
      ],
    },
  },
  {
    name: "bedroom",
    paint: "#3d5a86",
    floor: "#6f4634",
    door: "round",
    pattern: [
      130,
      120,
      `<g class="n" fill="#dbe4f0" opacity=".45"><path d="M30 30l3 8 8 3-8 3-3 8-3-8-8-3 8-3ZM96 84a11 11 0 1 0 9 17 9 9 0 0 1-9-17Z"/></g>`,
    ],
    back: `<path ${f("#6f4634")} d="M-90 742H1700V770H-90Z"/><path ${f("dark")} d="M1010 180h190v190h-190Z"/><path fill="#22344f" d="M1026 196h158v158h-158Z"/><path class="n" ${f("cream")} d="M1060 230l3 7 7 3-7 3-3 7-3-7-7-3 7-3ZM1146 270l3 7 7 3-7 3-3 7-3-7-7-3 7-3ZM1086 310l2 5 5 2-5 2-2 5-2-5-5-2 5-2Z"/><path d="M1105 196v158M1026 275h158"/><path ${f("cream")} d="M996 370h218v16H996Z"/>${frame(1380, 210, 120, 96, view("sea", 1392, 222, 96, 72), "wood")}`,
    front: `${boards("ink")}<ellipse ${f("pink")} cx="1160" cy="850" rx="300" ry="40"/><ellipse class="t" stroke="${C.cream}" cx="1160" cy="850" rx="262" ry="30"/>`,
    art: {
      bed: [
        [40, 470, 520, 302],
        `<path ${f("dark")} d="M56 768V500q0-22 24-22h16q24 0 24 22V768Z"/><path ${f("dark")} d="M500 768V600q0-18 20-18h8q20 0 20 18V768Z"/><path ${f("cream")} d="M112 740V640H508V740Z"/><path ${f("cream")} d="M128 648q-10-50 40-50h60q44 0 36 50Z"/><path ${f("brick")} d="M228 740V640q30-34 110-30 120-4 170 24V740Z"/><path class="t" d="M300 616V738M380 610V738M454 618V738M230 680H506"/>`,
      ],
      chest: [
        [966, 600, 268, 176],
        `<path fill="#4b2a20" d="M980 640H1220V676H980Z"/><path ${f("wood")} d="M976 664H1224V768H976Z"/><path class="t" d="M976 700H1224"/><path ${f("amber")} d="M1010 664h20v104h-20ZM1170 664h20v104h-20Z"/>`,
      ],
      chestLid: [
        [962, 540, 276, 130],
        `<path ${f("wood")} d="M972 662q0-50 128-50t128 50Z"/><path ${f("amber")} d="M1012 662q2-32 20-42l20-3q-20 15-20 45ZM1188 662q-2-32-20-42l-20-3q20 15 20 45Z"/>`,
      ],
      lock: [
        [1070, 676, 60, 72],
        `<path d="M1084 700v-10q0-12 16-12t16 12v10" stroke-width="7"/><path ${f("amber")} d="M1076 698h48v44h-48Z"/><circle class="n" ${f("ink")} cx="1100" cy="714" r="6"/><path d="M1100 716v12"/>`,
      ],
      letterA: [[1040, 594, 114, 76], letter(1045, 599, "brick")],
      letterB: [[1040, 594, 114, 76], letter(1045, 599, "teal")],
      key: [
        [1050, 692, 100, 50],
        `<path stroke-width="13" d="M1086 716H1140M1124 716v14M1138 716v12"/><circle cx="1072" cy="716" r="15" stroke-width="13"/><path stroke="${C.amber}" stroke-width="6" d="M1086 716H1140M1124 716v14M1138 716v12"/><circle cx="1072" cy="716" r="15" stroke="${C.amber}" stroke-width="6"/>`,
      ],
      nightstand: [
        [1336, 570, 180, 202],
        `<path ${f("wood")} d="M1346 580h160v20h-160Z"/><path ${f("wood")} d="M1358 600h136v110h-136Z"/><path ${f("wood")} d="M1362 710h14v56h-14ZM1476 710h14v56h-14Z"/><path class="t" d="M1372 650h108"/><circle ${f("amber")} cx="1426" cy="626" r="6"/><circle ${f("amber")} cx="1426" cy="680" r="6"/>`,
      ],
      lamp: [
        [1400, 436, 100, 146],
        `<path ${f("teal")} d="M1430 578q-4-30 20-34 24 4 20 34Z"/><path d="M1450 544v-24"/><path ${f("glow")} d="M1408 522l18-76h48l18 76Z"/>${face(1450, 480, 0.8)}`,
      ],
      lampOff: [
        [1400, 436, 100, 146],
        `<path ${f("teal")} d="M1430 578q-4-30 20-34 24 4 20 34Z"/><path d="M1450 544v-24"/><path fill="#b9a27c" d="M1408 522l18-76h48l18 76Z"/><path class="t" d="M1432 480q6 5 12 0M1456 480q6 5 12 0M1444 496q6 5 12 0"/>`,
      ],
      slippers: [
        [560, 800, 130, 60],
        `<path ${f("pink")} d="M568 850q-4-34 24-36 26 2 30 36ZM626 854q-4-34 24-36 26 2 30 36Z"/><path class="t" d="M576 832q18-8 36 0M634 836q18-8 36 0"/>`,
      ],
    },
  },
  {
    name: "morning",
    paint: "#f6cf83",
    floor: "#b8693f",
    door: null,
    pattern: [
      120,
      110,
      `<g class="t" stroke="#dca24c" opacity=".75"><circle cx="34" cy="34" r="8"/><path d="M34 14v6M34 48v6M14 34h6M48 34h6M94 80q8-10 16 0M82 84q8-10 16 0"/></g>`,
    ],
    back: `${skirting("#fbe9c4")}<path ${f("dark")} d="M936 176h230v300H936Z"/><path fill="#a9d3dc" d="M954 194h194v264H954Z"/><path ${f("cream")} d="M920 476h262v18H920Z"/><path stroke-width="8" d="M910 164h282"/><path ${f("dark")} d="M1420 150H1570V340H1420Z"/><path fill="#8d5a3a" d="M1434 164H1556V326H1434Z"/>${[1462, 1528].map((x) => `<circle ${f("amber")} cx="${x}" cy="200" r="5"/><circle cx="${x}" cy="216" r="9" stroke="${C.cream}"/><path stroke="${C.cream}" d="M${x} 226v28h9"/>`).join("")}<circle ${f("amber")} cx="1494" cy="276" r="6"/>`,
    front: boards("ink"),
    art: {
      sun: [
        [980, 236, 142, 142],
        `<path ${f("amber")} d="M1051 240l13 20 22-9 4 24 24 3-6 23 20 13-20 13 6 23-24 3-4 24-22-9-13 20-13-20-22 9-4-24-24-3 6-23-20-13 20-13-6-23 24-3 4-24 22 9Z"/><circle ${f("glow")} cx="1051" cy="314" r="38"/>${face(1051, 308, 0.85)}`,
      ],
      hills: [
        [954, 376, 194, 82],
        `<path ${f("leaf")} d="M954 458v-46q50-46 100-10 40-40 94 0v56Z"/><path ${f("brick")} d="M1080 424v-20l14-14 14 14v20Z"/>`,
      ],
      sash: [[950, 190, 202, 272], `<path d="M1051 194v264M954 326h194" stroke-width="8"/>`],
      drapeL: [
        [920, 160, 142, 316],
        `<path ${f("brick")} d="M930 168h124q6 150 0 296-62 14-126 0Z"/><path class="t f" d="M964 172v288M1000 172v292M1030 172v290"/>`,
      ],
      drapeR: [
        [1042, 160, 142, 316],
        `<path ${f("brick")} d="M1050 168h124l2 296q-64 14-126 0-6-150 0-296Z"/><path class="t f" d="M1076 172v288M1106 172v292M1140 172v290"/>`,
      ],
      moon: [[1200, 366, 240, 230], move(320, 48, 1, moon(false, false))],
      moonUp: [[1200, 366, 240, 230], move(320, 48, 1, moon(true, false))],
      cap: [[1184, 326, 208, 120], move(320, 48, 1, nightcap)],
      capHung: [
        [1448, 268, 96, 130],
        `<path ${f("blue")} d="M1494 280q46 20 34 72l-66 6q-14-58 32-78Z"/><path ${f("cream")} d="M1456 352l78-8 2 18-78 8Z"/><path d="M1494 280q-34 10-34 44"/><circle ${f("cream")} cx="1460" cy="332" r="11"/>`,
      ],
      bookcase: shelved(
        [618, 98, 292, 676],
        `<path ${f("wood")} d="M626 106H902V768H626Z"/><path ${f("dark")} d="M640 122H888V266H640ZM640 282H888V426H640ZM640 442H888V586H640ZM640 602H888V746H640Z"/>${move(836, 588, 0.72, plant(20, 0, "amber"))}<path ${f("cream")} d="M646 712h48v34h-48Z"/><circle ${f("glow")} cx="670" cy="700" r="5"/><path ${f("glow")} d="M670 672q14 18 0 34-14-16 0-34Z"/>`,
      ),
      ...spines,
      desk: [
        [900, 572, 650, 206],
        `<path ${f("wood")} d="M930 600H1530V770H930Z"/><path ${f("dark")} d="M912 580H1542V606H912Z"/><path class="t f" d="M960 630h160v116H960ZM1150 630h160v116H1150ZM1340 630h160v116H1340Z"/>`,
      ],
      bell: [
        [1440, 528, 80, 58],
        `<path ${f("amber")} d="M1450 572q0-34 30-34t30 34Z"/><path stroke-width="8" d="M1446 576h68"/><circle ${f("brick")} cx="1480" cy="534" r="6"/>`,
      ],
      ledger: [
        [954, 536, 160, 50],
        `<path ${f("teal")} d="M962 580l14-34h122l10 34Z"/><path ${f("cream")} d="M974 572l10-24q26-6 50 4 26-10 54-4l6 24q-34-8-60 2-30-10-60-2Z"/>`,
      ],
      tray: [
        [100, 600, 330, 172],
        `<path ${f("wood")} d="M112 660h300v22H112Z"/><path ${f("wood")} d="M136 682h18l-8 84h-14ZM372 682h18l4 84h-14Z"/><path ${f("cream")} d="M160 656q0-36 40-36t40 36Z"/><circle class="n" ${f("amber")} cx="200" cy="638" r="11"/><path ${f("sand")} d="M270 656v-34q0-14 14-12 6-8 20-8t20 8q14-2 14 12v34Z"/>`,
      ],
    },
  },
];

/** Pieces that turn up in several rooms. */
export const SHARED = {
  cat: [[-10, -4, 172, 72], cat(false)],
  catUp: [[-10, -4, 172, 72], cat(true)],
};

const key = (x, y, k) =>
  `<path d="M${x} ${y - 30}v18"/><circle ${f("amber")} cx="${x}" cy="${y}" r="13"/><circle class="t" cx="${x}" cy="${y}" r="4"/><path stroke-width="7" d="M${x} ${y + 14}v42M${x} ${y + 54}h14M${x} ${y + 40}h11"/><path ${f(k)} d="M${x - 34} ${y + 8}l22 10-8 46-26-6Z"/>`;

/** One picture for the top of each of the plainer pages. */
export const PAGES = {
  keys: [
    [0, 0, 560, 470],
    `<path ${f("dark")} d="M40 96H520V440H40Z"/><path fill="#8d5a3a" d="M60 116H500V420H60Z"/>${[
      [130, 170, "brick"],
      [240, 170, "teal"],
      [350, 170, "cream"],
      [450, 170, "blue"],
      [180, 310, "leaf"],
      [410, 310, "pink"],
    ]
      .map((one) => key(...one))
      .join("")}<circle ${f("ink")} cx="296" cy="282" r="6"/>${move(170, 28, 1.05, cat(true))}`,
  ],
  guestbook: [
    [0, 0, 600, 430],
    `<path ${f("dark")} d="M30 330H570V362H30Z"/><path ${f("wood")} d="M60 362H540V420H60Z"/><path ${f("teal")} d="M130 326l24-92h290l24 92Z"/><path ${f("cream")} d="M152 310l20-88q70-18 127 10 57-28 127-10l20 88q-80-18-147 8-67-26-147-8Z"/><path class="t" d="M299 232v86M190 246q40-8 84 4M184 268q44-8 90 4M180 290q30-6 60 0M324 250q44-12 84-4M326 272q30-8 60-4"/><path ${f("brick")} d="M404 300L486 150q18-10 10 14L414 306l-14 8Z"/><path ${f("amber")} d="M60 326q0-36 32-36t32 36Z"/><path stroke-width="8" d="M54 328h76"/><circle ${f("brick")} cx="92" cy="284" r="7"/><path ${f("cream")} d="M508 330v-60h28v60Z"/><path ${f("glow")} d="M522 214q20 24 0 46-20-22 0-46Z"/>${move(210, 154, 1.05, cat(false))}`,
  ],
};
