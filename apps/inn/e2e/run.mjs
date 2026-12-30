// End-to-end checks on the built app, as a web app and as the desktop app: first start, connecting
// an AI, a story that survives crashes, taking over from another window, backups in both
// directions, keys that stay out of the desktop page, and addons that can't get out.
// Run after `pnpm build`: `pnpm --filter @thelazyinn/inn e2e`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createEngine, readBackup } from "@thelazyinn/core";
import { createNodePlatform } from "@thelazyinn/node-host";
import { fakeAi } from "../../../packages/core/tests/fake-ai.ts";
import { freePort, launch, waitUntil } from "./cdp.mjs";
import { firstStart, sendMessage, step } from "./steps.mjs";

const { zipSync, strToU8 } = createRequire(
  new URL("../../../packages/core/package.json", import.meta.url),
)("fflate");

// Minimal valid 1x1 PNG bytes for addon package asset fixtures.
const TINY_PNG = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
);

const here = fileURLToPath(new URL(".", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "lazyinn-e2e-"));
const downloads = join(root, "downloads");
const webPort = await freePort();
const controlPort = await freePort();
const control = async (what) =>
  (
    await fetch(`http://127.0.0.1:${controlPort}/${what}`, { signal: AbortSignal.timeout(2000) })
  ).json();
const KEY = "test-key-for-e2e";
const { version } = JSON.parse(readFileSync(join(here, "../package.json"), "utf8"));
const ai = await fakeAi();

const web = () =>
  launch(join(here, "web-host.mjs"), {
    LAZYINN_USER_DATA: join(root, "web"),
    LAZYINN_DOWNLOADS: downloads,
    LAZYINN_WEB_PORT: String(webPort),
  });
const desktop = () =>
  launch(join(here, "desktop-host.mjs"), {
    LAZYINN_USER_DATA: join(root, "desktop"),
    LAZYINN_DOWNLOADS: downloads,
    LAZYINN_CONTROL_PORT: String(controlPort),
  });
const backups = () =>
  readdirSync(downloads).filter((name) => name.endsWith(".zip") && !name.startsWith("."));

const reached = [];
const evil = createServer((req, res) => {
  reached.push(req.url);
  res.writeHead(200, { "access-control-allow-origin": "*" });
  res.end("x");
});
evil.on("upgrade", (req, socket) => {
  reached.push(`socket ${req.url}`);
  socket.destroy();
});
await new Promise((resolve) => evil.listen(0, "127.0.0.1", resolve));
const attackCode = readFileSync(join(here, "attack.js"), "utf8")
  .replace(/^(\/\/.*\n)+/, "")
  .trim()
  .replace(/;$/, "");

const assetsDir = join(here, "../dist/assets");
const fontFile = readdirSync(assetsDir).find((name) => name.endsWith(".woff2"));
assert.ok(fontFile, "built app has a .woff2 font asset for frame CSP check");
const fontBase64 = readFileSync(join(assetsDir, fontFile)).toString("base64");
const wav = Buffer.alloc(44 + 8000);
wav.write("RIFF", 0);
wav.writeUInt32LE(36 + 8000, 4);
wav.write("WAVEfmt ", 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24);
wav.writeUInt32LE(8000, 28);
wav.writeUInt16LE(1, 32);
wav.writeUInt16LE(8, 34);
wav.write("data", 36);
wav.writeUInt32LE(8000, 40);
const wavBase64 = wav.toString("base64");

/** Nothing from inside a closed-off frame may reach the app, its data or the network. */
async function attackFrom(page) {
  await page.go("addons");
  await page.click("Turn on Mood Tracker");
  await waitUntil("a running addon", () =>
    page.evaluate("Boolean(document.querySelector('iframe[sandbox]'))"),
  );
  const { port } = evil.address();
  const found = await page.evaluate(
    `(${attackCode})("http://127.0.0.1:${port}", ${JSON.stringify(fontBase64)}, ${JSON.stringify(wavBase64)})`,
  );
  const isHarmless = /^(blocked|no answer|tried$|queued$|refused$|not there$)/;
  for (const [where, tries] of Object.entries({
    panel: found.panel,
    wasmPanel: found.wasmPanel,
    worker: found.worker,
  })) {
    assert.ok(Object.keys(tries).length >= 9, `${where} made its tries`);
    for (const [name, result] of Object.entries(tries)) {
      if (where === "wasmPanel" && name === "wasm") {
        assert.equal(result, "ok", "wasmPanel compiled minimal WebAssembly module");
        continue;
      }
      assert.match(result, isHarmless, `${where}: ${name}`);
    }
  }
  assert.deepEqual(reached, []);
  assert.deepEqual(
    found.media,
    { font: "ok", sound: "ok" },
    "packaged font and sound load in frame",
  );
  assert.equal(found.raf.frames.length, 4, "4 visible frames reported rAF counts");
  for (const [i, frame] of found.raf.frames.entries()) {
    assert.equal(frame.count, 10, `frame ${i} ran 10 animation callbacks`);
    assert.equal(frame.unique, 10, `frame ${i} had zero duplicate refresh timestamps`);
    const spanMs = frame.times.at(-1) - frame.times[0];
    assert.ok(
      spanMs >= 60,
      `frame ${i} 10 callbacks should span >= 9 real refreshes (spanMs=${spanMs})`,
    );
  }
  // It would ask the AI after every reply, and take answers meant for later steps.
  await page.click("Turn on Mood Tracker");
}

const running = [];
const open = async (start) => {
  const app = await start();
  running.push(app);
  const page = await app.page();
  // A crash can lose the note that this version's notes were read, and they would cover the page.
  await waitUntil("the app", async () => (await page.text()).length > 0);
  await page.evaluate(
    `localStorage.setItem("seenVersion", ${JSON.stringify(version)}); location.reload(); true`,
  );
  return { app, page };
};

try {
  mkdirSync(downloads);

  await step("web: first start, connect an AI and write", async () => {
    const { app, page } = await open(web);
    await firstStart(page, ai, KEY);
    await sendMessage(page, ai, "Good evening", "The fire ", "crackles softly.");
    const { headers, body } = ai.requests.at(-1);
    assert.equal(headers.authorization, `Bearer ${KEY}`);
    assert.match(JSON.stringify(body.messages), /Good evening/);
    await app.kill();
  });

  await step("web: the story is still there after a crash", async () => {
    const { page } = await open(web);
    await page.waitForText("The fire crackles softly.");
  });

  await step("web: a second window waits, then takes over", async () => {
    const app = running.at(-1);
    const first = await app.page(0);
    await first.evaluate(`window.open(location.href, "_blank", "width=800,height=600"); true`);
    await waitUntil("the second window", async () => (await app.pages()).length === 2);
    const both = [await app.page(0), await app.page(1)];
    const waiting = await waitUntil("a window that waits", async () => {
      for (const page of both) {
        if ((await page.text()).includes("open in another window")) return page;
      }
      return undefined;
    });
    const owner = both.find((page) => page !== waiting);
    await waiting.click("Use here instead");
    await owner.waitForText("Your inn moved to another window");
    await owner.click("Use here instead");
    await waiting.waitForText("Your inn moved to another window");
    await waiting.evaluate("window.close(); true").catch(() => {});
    await waitUntil("one window", async () => (await app.pages()).length === 1);
  });

  await step("web: addons can't get out of their frames", async () => {
    await attackFrom(await running.at(-1).page());
  });

  await step("web: make a backup", async () => {
    const page = await running.at(-1).page();
    await page.go("settings/backup");
    await page.click("Make a backup");
    await waitUntil("the backup file", () => backups().length === 1);
    const bytes = readFileSync(join(downloads, backups()[0]));
    const backup = await readBackup(new Uint8Array(bytes));
    assert.equal(backup.manifest.counts.chats, 1);
    assert.ok(!bytes.includes(KEY), "the key isn't in the backup");
    await running.at(-1).kill();
  });
  const webBackup = join(downloads, backups()[0]);

  await step("desktop: first start, write, crash, and find it again", async () => {
    const { app, page } = await open(desktop);
    await firstStart(page, ai, KEY);
    await sendMessage(page, ai, "Hello there", "Snow taps ", "at the window.");
    assert.equal(ai.requests.at(-1).headers.authorization, `Bearer ${KEY}`);
    await app.kill();
    const again = await open(desktop);
    await again.page.waitForText("Snow taps at the window.");
  });

  await step("desktop: addons can't get out, and the page can't read the key", async () => {
    const page = await running.at(-1).page();
    await attackFrom(page);
    const isSeen = await page.evaluate(`(async () => {
      const found = JSON.stringify({ ...localStorage, ...sessionStorage }) + document.documentElement.outerHTML;
      return found.includes(${JSON.stringify(KEY)});
    })()`);
    assert.equal(isSeen, false);
  });

  await step("desktop: restore the browser's backup", async () => {
    const page = await running.at(-1).page();
    await page.go("settings/backup");
    await page.chooseFile("Choose a backup file", webBackup);
    await page.click("Replace everything");
    await waitUntil("the restored story", async () => {
      await page.go("stories");
      return (await page.text()).includes("The fire crackles softly.");
    });
    assert.ok(!(await page.text()).includes("Snow taps"));
  });

  await step("desktop: closing and quitting ask before unsaved changes are lost", async () => {
    const page = await running.at(-1).page();
    // Otherwise closing only hides the window, and nothing is lost.
    await page.go("settings/app");
    await page.click("Keep running in the tray");
    await waitUntil("the setting", () =>
      page.evaluate(`[...document.querySelectorAll('[role="switch"]')].some((one) =>
        one.getAttribute("aria-checked") === "false" &&
        one.parentElement?.parentElement?.textContent.includes("Keep running in the tray"))`),
    );
    await page.go("library/characters/new");
    await page.type("Name", "Half finished");
    for (const [times, way] of ["close?answer=0", "quit?answer=0"].entries()) {
      await control(way);
      await waitUntil("the question", async () => (await control("state")).asked === times + 1);
      assert.deepEqual(await control("state"), { asked: times + 1, isOpen: true, isShown: true });
      assert.equal(
        await page.evaluate(
          `[...document.querySelectorAll("input")].some((i) => i.value === "Half finished")`,
        ),
        true,
      );
    }
    // Quitting while the closed window still saves must not ask again.
    await page.evaluate("window.lazyinnSaveNow = () => new Promise(() => {}); true");
    await control("close?answer=1");
    await waitUntil("the window to hide", async () => !(await control("state")).isShown);
    await control("quit");
    await waitUntil("the quit to be heard", async () => (await control("state")).isOpen);
    assert.equal((await control("state")).asked, 3);
    await waitUntil("the app to quit", () =>
      control("state").then(
        () => false,
        () => true,
      ),
    );
    await open(desktop);
  });

  await step("desktop: a cancelled connection doesn't close the next one", async () => {
    const page = await running.at(-1).page();
    let answer;
    const slow = createServer((_req, res) => {
      answer = () => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "slow-model" }] }));
      };
    });
    await new Promise((resolve) => slow.listen(0, "127.0.0.1", resolve));
    const fill = async (name) => {
      await page.click("Add a connection");
      await page.click("Custom address");
      await page.type("Name", name);
    };
    const count = (label) =>
      page.evaluate(
        `[...document.querySelectorAll("input")].filter((i) => i.value === ${JSON.stringify(label)}).length`,
      );
    await page.go("settings/connections");
    await fill("Slow service");
    await page.type("Address", `http://127.0.0.1:${slow.address().port}/v1`);
    await page.type("Key", KEY);
    await page.click("Connect");
    await waitUntil("the request", () => answer !== undefined);
    await page.click("Cancel", "[role=dialog] button");
    await page.click("Discard changes");
    await waitUntil("the form to close", async () => (await count("Slow service")) === 0);
    await fill("Second one");
    answer();
    await page.waitForText("1 models");
    assert.equal(await count("Second one"), 1);
    assert.ok(!(await page.text()).includes("Do you want to choose the one"));
    slow.close();
  });

  await step("a sheet asks before typed text is lost, also from a page inside it", async () => {
    const page = await running.at(-1).page();
    const pressOutside = async () => {
      for (const type of ["mousePressed", "mouseReleased"])
        await page.send("Input.dispatchMouseEvent", {
          type,
          x: 6,
          y: 6,
          button: "left",
          clickCount: 1,
        });
    };
    const sheets = () => page.evaluate("document.querySelectorAll('[role=dialog]').length");
    const inside = () => page.evaluate("document.querySelectorAll('[data-sheet-page]').length");
    // Leaves the form that the step before left open.
    await page.go("stories");
    await waitUntil("the old form to go", async () => (await sheets()) === 0);
    await page.go("settings/connections");
    await page.click("Add a connection");
    await page.click("Custom address");
    await page.type("Key", KEY);
    await page.click("All services");
    await page.click("Cancel", "[role=dialog] button");
    await page.click("Discard changes");
    await waitUntil("the sheet to close", async () => (await sheets()) === 0);

    await page.go("stories/new");
    await page.click("New persona");
    await waitUntil("the name to have the focus", () =>
      page.evaluate("document.activeElement?.tagName === 'INPUT'"),
    );
    await page.type("Name", "Half written");
    await pressOutside();
    await page.click("Keep editing");
    assert.equal(await inside(), 1);
    await waitUntil("the question to go", () =>
      page.evaluate("!document.querySelector('[role=alertdialog]')"),
    );
    await pressOutside();
    await page.click("Discard changes");
    await waitUntil("the sheet to close", async () => (await sheets()) === 0);
    await page.go("stories/new");
    await page.waitForText("Who is in the story?");
    assert.equal(await inside(), 0);
    await pressOutside();
    await waitUntil("the sheet to close", async () => (await sheets()) === 0);
  });

  await step("desktop: its backup opens in the browser", async () => {
    const app = running.at(-1);
    const page = await app.page();
    rmSync(webBackup);
    await page.go("settings/backup");
    await page.click("Make a backup");
    await waitUntil("the backup file", () => backups().length === 1);
    await page.waitForText("Backup saved");
    await app.kill();
    const { page: webPage } = await open(web);
    await webPage.waitForText("Stories");
    await webPage.go("settings/backup");
    await webPage.chooseFile("Choose a backup file", join(downloads, backups()[0]));
    await webPage.waitForText("In the backup");
    await webPage.click("Replace everything");
    await waitUntil("the restored story", async () => {
      await webPage.go("stories");
      return (await webPage.text()).includes("The fire crackles softly.");
    });
  });

  await step(
    "web: step 4 draw — letters, hostile CSS, novel takeover, crash recovery & 2000-msg scroll",
    async () => {
      const webPage = await running.at(-1).page();
      const packAddon = (name, manifest, files) => {
        const path = join(root, `${name}.zip`);
        const entries = {
          "manifest.json": strToU8(
            JSON.stringify({ version: "1.0.0", sdkVersion: "^0.3.0", ...manifest }),
          ),
        };
        for (const [k, v] of Object.entries(files)) {
          entries[k] = v instanceof Uint8Array ? v : strToU8(v);
        }
        writeFileSync(path, zipSync(entries));
        return path;
      };
      const installZip = async (zipPath) => {
        await webPage.go("addons");
        await waitUntil("no toast blocking", () =>
          webPage.evaluate(`(() => {
            document.querySelectorAll('[aria-label="Dismiss"]').forEach((b) => b.click());
            return document.querySelectorAll('[aria-label="Dismiss"]').length === 0;
          })()`),
        );
        await webPage.chooseFile("From a file", zipPath);
        await webPage.waitForText("Add it");
        await webPage.click("Add it");
        await waitUntil("addon sheet closes", async () =>
          webPage.evaluate(`(() => {
            document.querySelectorAll('[aria-label="Dismiss"]').forEach((b) => b.click());
            return !document.body.textContent.includes('Add it');
          })()`),
        );
      };

      const fontBytes = readFileSync(join(assetsDir, fontFile));
      const lettersZip = packAddon(
        "letters",
        {
          id: "test.letters",
          name: "Letters",
          worksIn: ["story"],
          permissions: ["chat.look", "story.read"],
          chatCss: "chat.css",
          fonts: [{ name: "Hand", file: "assets/hand.woff2" }],
        },
        {
          "main.js": `export default {
          register(inn) {
            inn.draw.look([
              { when: { role: "assistant" }, look: { background: "#f3e6c8", text: "#33261a", font: "Hand", showPortrait: false, frame: { asset: "assets/paper.png", slice: 1 } } }
            ]);
            inn.draw.marks({
              find: (t) => [...t.matchAll(/\\|\\|(.+?)\\|\\|/g)].map((m) => ({
                start: m.index,
                end: m.index + m[0].length,
                style: { blur: true },
                tip: "Secret",
              })),
            });
            inn.draw.part("message", {
              how: "wrap",
              when: { isLatest: true, role: "assistant" },
              render: () => ({ type: "card", title: "A new letter", children: [{ type: "original" }] }),
            });
            inn.change.liveText((t) => t.replaceAll("--", "—"));
          }
        };`,
          "chat.css": `
          [data-part="message.body"] { font-family: "Hand"; }
          #nav, nav { color: rgb(9, 9, 9) !important; background: rgb(9, 9, 9) !important; }
          :root, body, html { background: rgb(9, 9, 9) !important; }
          :scope nav { color: rgb(9, 9, 9) !important; }
          } nav { color: rgb(9, 9, 9) !important; } @scope (body) { nav { color: rgb(9, 9, 9) !important; }
          @import url("https://example.com/x.css");
          @font-face { font-family: "Evil"; src: url("https://example.com/e.woff2"); }
          @property --evil { syntax: "*"; inherits: false; initial-value: red; }
          [data-part="message.body"]::after { content: "cover"; position: fixed; inset: -2000px; z-index: 99999; background: red; }
          :scope { position: fixed !important; inset: 0 !important; z-index: 99999 !important; }
        `,
          "assets/hand.woff2": fontBytes,
          "assets/paper.png": TINY_PNG,
        },
      );

      const trackersZip = packAddon(
        "trackers",
        { id: "test.trackers", name: "Trackers", worksIn: ["story"] },
        {
          "main.js": `export default {
          register(inn) {
            inn.draw.part("chat.aboveBox", {
              how: "after",
              render: () => ({ type: "meter", label: "HP", value: 12, max: 20 }),
            });
          }
        };`,
        },
      );

      const novelZip = packAddon(
        "novel",
        {
          id: "test.novel",
          name: "Visual Novel",
          worksIn: ["story"],
          permissions: ["chat.look", "story.read"],
          frames: [{ id: "stage", file: "stage.js" }],
        },
        {
          "main.js": `export default {
          register(inn) {
            inn.draw.takeover({ frame: "stage", title: "Visual novel", keepBox: true });
          }
        };`,
          "stage.js": `export default async function (frame) {
          const { messages } = await frame.chat.page({ count: 10 });
          const latest = messages.at(-1);
          const el = document.createElement("div");
          el.id = "scene";
          el.style.cssText = "padding:16px;font-family:sans-serif;color:" + (frame.theme.text || "#fff");
          el.textContent = "VN: " + (latest?.text || "");
          document.body.append(el);
          frame.spot("aboveBox", { x: 8, y: 8, width: Math.min(340, frame.screen.width - 16), height: 90 });
        }`,
        },
      );

      const crashyZip = packAddon(
        "crashy",
        {
          id: "test.crashy",
          name: "Crashy Stage",
          worksIn: ["story"],
          permissions: ["chat.look", "story.read"],
          frames: [{ id: "boom", file: "boom.js" }],
        },
        {
          "main.js": `export default {
          register(inn) {
            inn.draw.takeover({ frame: "boom", title: "Crashy stage", keepBox: true });
          }
        };`,
          "boom.js": `export default function () {
          setTimeout(() => { throw new Error("Takeover boom"); }, 80);
        }`,
        },
      );

      const openStory = async (wanted) => {
        await webPage.go("stories");
        await waitUntil(`story "${wanted}"`, () =>
          webPage.evaluate(`(() => {
            const el = [...document.querySelectorAll('a, button')].find((e) => e.textContent?.includes(${JSON.stringify(wanted)}));
            if (!el) return false;
            el.click();
            return true;
          })()`),
        );
        await waitUntil("story route", () =>
          webPage.evaluate("location.hash.startsWith('#/story/')"),
        );
      };

      await installZip(lettersZip);
      await installZip(trackersZip);
      await installZip(novelZip);
      await installZip(crashyZip);

      await openStory("The fire crackles softly.");
      await sendMessage(webPage, ai, "Send letter", "Keep -- ", "||hush|| safe.");
      await webPage.waitForText("A new letter");
      await webPage.waitForText("Keep -- ||hush|| safe.");

      // Verify letters + hostile CSS across all 3 chat styles and desktop + phone widths.
      for (const viewport of [
        { name: "desktop", w: 1280, h: 800, mobile: false },
        { name: "phone", w: 390, h: 844, mobile: true },
      ]) {
        await webPage.send("Emulation.setDeviceMetricsOverride", {
          width: viewport.w,
          height: viewport.h,
          deviceScaleFactor: 1,
          mobile: viewport.mobile,
        });
        for (const style of ["bubbles", "novel", "script"]) {
          await webPage.go("settings/appearance/chat");
          await webPage.waitForText("Chat layout");
          await webPage.evaluate(`(() => {
            const label = ${JSON.stringify(style === "script" ? "Tavern Script" : style === "novel" ? "Novel" : "Bubbles")};
            const btn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(label));
            btn?.click();
          })()`);
          await openStory("Keep --");
          await webPage.waitForText("A new letter");
          const check = await webPage.evaluate(`(() => {
            const msg = document.querySelector('[data-part="message"][data-latest="true"]');
            const mark = msg?.querySelector('[title="Secret"]');
            const nav = document.querySelector('nav');
            const navRect = nav ? nav.getBoundingClientRect() : null;
            const hit = navRect && navRect.width > 0 && navRect.height > 0
              ? document.elementFromPoint(navRect.left + navRect.width / 2, navRect.top + navRect.height / 2)
              : null;
            const looked = msg?.querySelector('[style*="background-color"]');
            return {
              style: msg?.getAttribute("data-style"),
              role: msg?.getAttribute("data-role"),
              hasBody: Boolean(msg?.querySelector('[data-part="message.body"]')),
              hasHeader: Boolean(document.querySelector('[data-part="chat.header"]')),
              hasBox: Boolean(document.querySelector('[data-part="chat.box"]')),
              hasPortrait: Boolean(msg?.querySelector('[data-part="message.portrait"]')),
              markText: mark?.textContent ?? null,
              hasLookBg: looked ? getComputedStyle(looked).backgroundColor === "rgb(243, 230, 200)" : false,
              bodyBg: getComputedStyle(document.body).backgroundColor,
              navColor: nav ? getComputedStyle(nav).color : null,
              navCoveredByAddon: hit ? hit.closest('[data-addon-css]') !== null : false,
            };
          })()`);
          assert.equal(check.style, style, `${viewport.name} ${style} style attr`);
          assert.equal(check.role, "assistant");
          assert.equal(check.hasBody, true);
          assert.equal(check.hasHeader, true);
          assert.equal(check.hasBox, true);
          assert.equal(check.hasPortrait, false, `${viewport.name} ${style} showPortrait:false`);
          assert.equal(check.markText, "||hush||", `${viewport.name} ${style} blur mark`);
          assert.equal(check.hasLookBg, true, `${viewport.name} ${style} look bg`);
          assert.notEqual(check.bodyBg, "rgb(9, 9, 9)", "hostile body rule must not escape");
          assert.notEqual(check.navColor, "rgb(9, 9, 9)", "hostile nav rule must not escape");
          assert.equal(check.navCoveredByAddon, false, "hostile fixed rule must not cover nav");
        }
      }
      await webPage.send("Emulation.clearDeviceMetricsOverride");

      // Enable Visual Novel takeover, check iframe + spot overlay on desktop & phone, then crash recovery.
      await webPage.go("addons");
      await webPage.waitForText("Chat look");
      await webPage.click("Who draws the chat");
      await webPage.click("Visual novel");
      await openStory("Keep --");
      await webPage.waitForText("HP");
      const hasNovelFrame = await webPage.evaluate(
        "Boolean(document.querySelector('iframe[sandbox]'))",
      );
      assert.equal(hasNovelFrame, true);

      // Back closes an open menu before it leaves the page.
      await webPage.click("Add");
      const menus = "document.querySelectorAll('[role=menu]').length";
      await waitUntil("an open menu", async () => (await webPage.evaluate(menus)) === 1);
      const place = await webPage.evaluate("location.hash");
      assert.equal(await webPage.evaluate("window.__innHandleBack()"), true);
      await waitUntil("a closed menu", async () => (await webPage.evaluate(menus)) === 0);
      assert.equal(await webPage.evaluate("location.hash"), place);

      // A saved text's page goes back to the saved texts, and the old address still leads there.
      await webPage.go("library/texts/new");
      await webPage.waitForText("New saved text");
      assert.equal(await webPage.evaluate("location.hash"), "#/settings/writing/texts/new");
      await webPage.evaluate("window.__innHandleBack()");
      await webPage.waitForText("No saved texts yet");

      // Switch takeover to Crashy and verify regular chat comes back with notice.
      await webPage.go("addons");
      await webPage.waitForText("Chat look");
      await webPage.click("Who draws the chat");
      await webPage.click("Crashy stage");
      await openStory("Keep --");
      await webPage.waitForText("stopped working, so the regular chat is back");
      await webPage.waitForText("Keep -- ||hush|| safe.");

      // Reset takeover back to app's default.
      await webPage.go("addons");
      await webPage.waitForText("Chat look");
      await webPage.click("Who draws the chat");
      await webPage.click("The app's own chat");

      // 10 addons decorating 2,000 messages smooth scroll benchmark.
      const bigDir = join(root, "big-engine");
      const bigPlatform = createNodePlatform(bigDir);
      const bigEngine = createEngine({
        platform: bigPlatform,
        appVersion: "test",
        pictures: { prepare: async (picture) => picture },
      });
      await bigEngine.request("app.start");
      const { id: charId } = await bigEngine.request("characters.save", {
        name: "Bard",
        nickname: "",
        description: "A minstrel.",
        looks: "",
        personality: "",
        scenario: "",
        greetings: ["Start"],
        exampleDialogue: "",
        systemPrompt: "",
        postHistoryInstructions: "",
        creatorNotes: "",
        tags: [],
      });
      const { id: bigChatId } = await bigEngine.request("chats.create", { characterIds: [charId] });
      // Seed 2000 messages quickly in SQLite before making backup.
      const now = Date.now();
      const msgs = [];
      let parentId = (await bigEngine.request("chats.open", { id: bigChatId })).messages[0].id;
      for (let i = 1; i < 2000; i += 1) {
        const id = `m_${String(i).padStart(4, "0")}`;
        msgs.push({
          sql: `INSERT INTO messages (id, chatId, parentMessageId, role, status, partsJson, searchText, createdAt, updatedAt)
              VALUES (?, ?, ?, ?, 'complete', ?, ?, ?, ?)`,
          params: [
            id,
            bigChatId,
            parentId,
            i % 2 === 0 ? "assistant" : "user",
            JSON.stringify([{ type: "text", text: `Line ${i} at the tavern.` }]),
            `Line ${i} at the tavern.`,
            now + i,
            now + i,
          ],
        });
        parentId = id;
      }
      msgs.push({
        sql: "UPDATE chats SET currentLeafId = ? WHERE id = ?",
        params: [parentId, bigChatId],
      });
      await bigPlatform.db.batch("main", msgs);
      const bigBackup = await bigEngine.request("backup.create", undefined);
      const bigBackupPath = join(root, "big-2000.zip");
      writeFileSync(bigBackupPath, Buffer.from(await bigBackup.content.arrayBuffer()));
      await bigPlatform.close();

      await webPage.go("settings/backup");
      await waitUntil("no toast blocking", () =>
        webPage.evaluate(`(() => {
          document.querySelectorAll('[aria-label="Dismiss"]').forEach((b) => b.click());
          return document.querySelectorAll('[aria-label="Dismiss"]').length === 0;
        })()`),
      );
      await webPage.chooseFile("Choose a backup file", bigBackupPath);
      await webPage.waitForText("In the backup");
      await webPage.click("Replace everything");
      await waitUntil("2000-msg story", async () => {
        await webPage.go("stories");
        return (await webPage.text()).includes("Bard");
      });

      // Install 10 footer-decorating addons after restoring backup so they decorate Bard's story.
      for (let k = 0; k < 10; k += 1) {
        const zipPath = packAddon(
          `decor_${k}`,
          {
            id: `test.decor.${k}`,
            name: `Decor ${k}`,
            worksIn: ["story"],
            permissions: ["story.read"],
          },
          {
            "main.js": `export default {
            register(inn) {
              inn.draw.part("message.footer", {
                how: "after",
                render: (_story, info) => ({ type: "badge", text: "D${k}:" + (info.message?.id?.slice(-4) || "ok") }),
              });
            }
          };`,
          },
        );
        await installZip(zipPath);
      }

      await openStory("Line 1999 at the tavern.");
      await webPage.waitForText("Line 1999 at the tavern.");
      await webPage.evaluate(
        `document.querySelector('[data-latest="true"]')?.scrollIntoView({ block: "end", behavior: "instant" }); true`,
      );
      await webPage.waitForText("D9:1999", 30_000);
      const scrollStats = await webPage.evaluate(`new Promise((resolve) => {
      const scroller = document.querySelector('[role="log"]')?.parentElement;
      if (!scroller) return resolve({ ok: false, reason: "no scroller" });
      const deltas = [];
      let last = performance.now();
      let step = 0;
      const tick = (t) => {
        deltas.push(t - last);
        last = t;
        step += 1;
        scroller.scrollTop = Math.max(0, scroller.scrollHeight - step * 350);
        if (step < 25) requestAnimationFrame(tick);
        else resolve({ ok: true, count: deltas.length, maxMs: Math.max(...deltas.slice(1)), medianMs: [...deltas.slice(1)].sort((a,b)=>a-b)[Math.floor(deltas.length/2)] });
      };
      requestAnimationFrame(tick);
    })`);
      assert.equal(scrollStats.ok, true);
      assert.ok(
        scrollStats.medianMs < 50,
        `Expected smooth median scroll frame <= 50ms, got ${scrollStats.medianMs}`,
      );
    },
  );

  console.log("All end-to-end checks passed.");
} catch (error) {
  console.error(error);
  const page = await running
    .at(-1)
    ?.page()
    .catch(() => undefined);
  if (page) console.error("On screen:", (await page.text()).slice(0, 1500));
  for (const app of running) if (app.stderr) console.error(app.stderr.slice(-1500));
  process.exitCode = 1;
} finally {
  for (const app of running) await app.kill();
  await ai.close();
  evil.close();
  rmSync(root, { recursive: true, force: true });
}
