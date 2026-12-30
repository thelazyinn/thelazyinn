// Turns the drawings in `draw.mjs` into the pictures the landing page loads: node apps/site/art/bake.mjs
// The paper texture, torn edges and shadows are costly to draw, so they are drawn here once instead of
// on every visitor's device. Needs Google Chrome; set CHROME to its path if it is somewhere else.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { C, DOORS, PAGES, ROOMS, SHARED } from "./draw.mjs";

const OUT = new URL("../src/landing/art/", import.meta.url).pathname;
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PAD = 26;
const SCALE = 2;
const WIDE = { box: [-70, -70, 1740, 1500], scale: 1.6 };
const TALL = { box: [230, -1250, 1465, 2680], scale: 1.15 };
/** Second states, left out of the still picture of a room. */
const SECOND =
  /Up$|Down$|Off$|Sing$|Hung$|^flameB|^view(Wood|Peak)|^paint|^note|^steam|^pop$|^cap$/;

const paper = (freq, octaves, depth, seed) =>
  `<feTurbulence type="fractalNoise" baseFrequency="${freq}" numOctaves="${octaves}" seed="${seed}" result="p"/><feDiffuseLighting in="p" surfaceScale="${depth}" diffuseConstant="1.16" lighting-color="#fff" result="l"><feDistantLight azimuth="235" elevation="60"/></feDiffuseLighting>`;
const wobble = (seed) =>
  `<feTurbulence type="fractalNoise" baseFrequency=".02" numOctaves="2" seed="${seed}" result="w"/><feDisplacementMap in="SourceGraphic" in2="w" scale="5" result="g"/>`;
const FILTERS = `<filter id="cut" filterUnits="userSpaceOnUse" x="-2000" y="-2000" width="6000" height="6000" color-interpolation-filters="sRGB">${wobble(3)}<feMorphology in="g" operator="dilate" radius="4" result="d"/><feFlood flood-color="${C.cream}"/><feComposite in2="d" operator="in" result="e"/><feMerge result="m"><feMergeNode in="e"/><feMergeNode in="g"/></feMerge>${paper(".055 .07", 4, 1.3, 8)}<feComposite in="m" in2="l" operator="arithmetic" k1="1" result="x"/><feDropShadow in="x" dx="4" dy="7" stdDeviation="5" flood-color="#1a0f16" flood-opacity=".42"/></filter><filter id="wall" filterUnits="userSpaceOnUse" x="-2000" y="-2000" width="6000" height="6000" color-interpolation-filters="sRGB">${wobble(5)}${paper(".045 .06", 4, 1.4, 2)}<feComposite in="g" in2="l" operator="arithmetic" k1="1" result="x"/><feDropShadow in="x" dx="0" dy="10" stdDeviation="9" flood-color="#140b14" flood-opacity=".6"/></filter>`;
const STYLE = `svg{fill:none;stroke:${C.ink};stroke-width:5;stroke-linecap:round;stroke-linejoin:round}.n{stroke:none}.t{stroke-width:3.5}.f{opacity:.5}`;

const svg = ([x, y, w, h], scale, inner, filter) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w * scale}" height="${h * scale}" viewBox="${x} ${y} ${w} ${h}"><style>${STYLE}</style><defs>${FILTERS}</defs><g ${filter ? `filter="url(#${filter})"` : ""}>${inner}</g></svg>`;

const wall = (room, { box, scale }) => {
  const hole = room.door ? DOORS[room.door] : "";
  const [pw, ph, tile] = room.pattern;
  // Drawn past the edges, so neither the torn edge nor its shadow shows at the sides of the page.
  const all = "M-300-1500H2000V1600H-300Z";
  // The wallpaper fades where the words lie: on the left of a wide wall, across the top of a tall one.
  const [cx, cy, rx, ry] = box[3] > box[2] ? [900, -330, 1100, 420] : [330, 270, 460, 300];
  return svg(
    box,
    scale,
    `<defs><radialGradient id="soft" gradientUnits="userSpaceOnUse" r="1" gradientTransform="translate(${cx} ${cy}) scale(${rx} ${ry})"><stop offset=".6" stop-color="#444"/><stop offset="1" stop-color="#fff"/></radialGradient><mask id="quiet" maskUnits="userSpaceOnUse" x="-300" y="-1500" width="2300" height="3100"><path stroke="none" fill="url(#soft)" d="${all}"/></mask><pattern id="pat" width="${pw}" height="${ph}" patternUnits="userSpaceOnUse">${tile}</pattern><clipPath id="hole"><path clip-rule="evenodd" d="${all}${hole}"/></clipPath></defs><g clip-path="url(#hole)"><path class="n" fill="${room.paint}" d="${all}"/><path class="n" fill="url(#pat)" mask="url(#quiet)" d="M-300-1500H2000V760H-300Z"/>${room.back}<path fill="${room.floor}" d="M-120 760H1720V1600H-120Z"/>${room.front}</g>${
      hole
        ? `<path stroke="${C.cream}" stroke-width="22" d="${hole}"/><path d="${hole}" transform="translate(800 560) scale(1.055) translate(-800 -560)"/>`
        : ""
    }`,
    "wall",
  );
};

/** Packs boxes into rows, tallest first. */
const pack = (items) => {
  const width = 2400;
  let x = 0;
  let y = 0;
  let row = 0;
  for (const item of [...items].sort((a, b) => b.h - a.h)) {
    if (x + item.w > width) {
      x = 0;
      y += row;
      row = 0;
    }
    item.x = x;
    item.y = y;
    x += item.w + 2;
    row = Math.max(row, item.h + 2);
  }
  return { width: Math.max(...items.map((i) => i.x + i.w)), height: y + row };
};

const sheet = (art) => {
  const items = Object.entries(art).map(([name, [[x, y, w, h], inner]]) => {
    const box = [x - PAD, y - PAD, w + PAD * 2, h + PAD * 2];
    return {
      name,
      box,
      w: box[2] * SCALE,
      h: box[3] * SCALE,
      svg: svg(box, SCALE, inner, "cut"),
      x: 0,
      y: 0,
    };
  });
  const size = pack(items);
  return { ...size, items };
};

async function chrome() {
  const dir = mkdtempSync(join(tmpdir(), "inn-bake-"));
  const child = spawn(
    CHROME,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${dir}`,
      "--no-first-run",
      "--use-mock-keychain",
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  const port = await new Promise((resolve, reject) => {
    let log = "";
    child.on("error", reject);
    child.stderr.on("data", (chunk) => {
      log += chunk;
      const found = log.match(/ws:\/\/127\.0\.0\.1:(\d+)/);
      if (found) resolve(found[1]);
    });
  });
  const tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const socket = new WebSocket(tabs.find((tab) => tab.type === "page").webSocketDebuggerUrl);
  await new Promise((resolve) => {
    socket.onopen = resolve;
  });
  let id = 0;
  const waiting = new Map();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    waiting.get(message.id)?.(message);
    waiting.delete(message.id);
  };
  const run = async (expression) => {
    const reply = await new Promise((resolve) => {
      id += 1;
      waiting.set(id, resolve);
      socket.send(
        JSON.stringify({
          id,
          method: "Runtime.evaluate",
          params: { expression, awaitPromise: true, returnByValue: true },
        }),
      );
    });
    const failure = reply.error ?? reply.result.exceptionDetails;
    if (failure) throw new Error(JSON.stringify(failure));
    return reply.result.result.value;
  };
  const close = () =>
    new Promise((resolve) => {
      child.on("exit", () => {
        rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        resolve();
      });
      socket.close();
      child.kill("SIGKILL");
    });
  return { run, close };
}

const browser = await chrome();
await browser.run(`window.paint = async (width, height, parts, quality) => {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  for (const [x, y, svg, w, h] of parts) {
    const img = new Image();
    img.src = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    await img.decode();
    ctx.drawImage(img, x, y, w ?? img.width, h ?? img.height);
  }
  const blob = await canvas.convertToBlob({ type: "image/webp", quality });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
}`);
const save = async (file, width, height, parts, quality) => {
  const data = await browser.run(
    `paint(${Math.ceil(width)}, ${Math.ceil(height)}, ${JSON.stringify(parts)}, ${quality})`,
  );
  const bytes = Buffer.from(data, "base64");
  writeFileSync(join(OUT, file), bytes);
  console.log(
    file,
    `${Math.ceil(width)}x${Math.ceil(height)}`,
    `${Math.round(bytes.length / 1024)} KB`,
  );
};

mkdirSync(OUT, { recursive: true });
const atlas = {};
const addSheet = async (name, art) => {
  const { width, height, items } = sheet(art);
  await save(
    `${name}.webp`,
    width,
    height,
    items.map((i) => [i.x, i.y, i.svg]),
    0.82,
  );
  atlas[name] = Object.fromEntries(
    items.map((i) => [i.name, { box: i.box, at: [i.x, i.y, i.w, i.h] }]),
  );
  return items;
};
try {
  await addSheet("shared", SHARED);
  for (const [name, [box, inner]] of Object.entries(PAGES)) {
    const [, , w, h] = box;
    await save(`page-${name}.webp`, w * 2, h * 2, [[0, 0, svg(box, 2, inner, "cut")]], 0.82);
  }
  for (const room of ROOMS) {
    const items = await addSheet(room.name, room.art);
    for (const [kind, view] of [
      ["wide", WIDE],
      ["tall", TALL],
    ]) {
      const [, , w, h] = view.box;
      await save(
        `${room.name}-${kind}.webp`,
        w * view.scale,
        h * view.scale,
        [[0, 0, wall(room, view)]],
        0.62,
      );
    }
    const seen = { box: [0, 0, 1600, 900], scale: 0.75 };
    const order = Object.keys(room.art).filter((name) => !SECOND.test(name));
    await save(
      `${room.name}-still.webp`,
      1200,
      675,
      [
        [
          0,
          0,
          svg(seen.box, seen.scale, `<path class="n" fill="${C.ink}" d="M600 300h400v500H600Z"/>`),
        ],
        [0, 0, wall(room, seen)],
        ...order.map((name) => {
          const item = items.find((i) => i.name === name);
          const [x, y, w, h] = item.box;
          return [x * 0.75, y * 0.75, item.svg, w * 0.75, h * 0.75];
        }),
      ],
      0.7,
    );
  }
} finally {
  await browser.close();
}
const views = { wide: WIDE.box, tall: TALL.box };
const paints = ROOMS.map(({ name, paint, door }) => ({ name, paint, door }));
const round = (_key, value) =>
  typeof value === "number" ? Math.round(value * 1000) / 1000 : value;
const places = join(OUT, "atlas.json");
writeFileSync(places, JSON.stringify({ views, rooms: paints, sheets: atlas }, round));
execFileSync("pnpm", ["exec", "biome", "format", "--write", places]);
