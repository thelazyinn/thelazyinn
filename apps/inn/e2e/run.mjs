// End-to-end checks on the built app, as a web app and as the desktop app: first start, connecting
// an AI, a story that survives crashes, taking over from another window, backups in both
// directions, keys that stay out of the desktop page, and addons that can't get out.
// Run after `pnpm build`: `pnpm --filter @thelazyinn/inn e2e`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readBackup } from "@thelazyinn/core";
import { fakeAi } from "../../../packages/core/tests/fake-ai.ts";
import { freePort, launch, waitUntil } from "./cdp.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "lazyinn-e2e-"));
const downloads = join(root, "downloads");
const webPort = await freePort();
const KEY = "test-key-for-e2e";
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

async function step(name, work) {
  const started = Date.now();
  await work();
  console.log(`✓ ${name} (${Date.now() - started} ms)`);
}

async function firstStart(page) {
  await page.waitForText("Welcome to the Lazy Inn");
  await page.click("I am 18 or older and I agree");
  await page.click("Continue");
  await page.click("Service");
  await page.click("Another service");
  await page.type("Name", "Test service");
  await page.type("Address", ai.url);
  await page.type("Key", KEY);
  await page.click("Connect");
  await page.click("Choose a model");
  await page.waitForText("Remembers about");
  await page.click("test-model");
  await page.waitForText("Meet someone");
  await page.type("What should they call you?", "Robin");
  await page.click("Start the story");
  await waitUntil("the story", () => page.evaluate("location.hash.startsWith('#/story/')"));
}

async function send(page, text, ...reply) {
  ai.next(reply);
  await page.type("Your message", text);
  await page.click("Send");
  await page.waitForText(reply.join(""));
}

/** Nothing from inside a closed-off frame may reach the app, its data or the network. */
async function attackFrom(page) {
  await waitUntil("a running addon", () =>
    page.evaluate("Boolean(document.querySelector('iframe[sandbox]'))"),
  );
  const { port } = evil.address();
  const found = await page.evaluate(`(${attackCode})("http://127.0.0.1:${port}")`);
  const isHarmless = /^(blocked|no answer|tried$|queued$|refused$|not there$)/;
  for (const [where, tries] of Object.entries({ panel: found.panel, worker: found.worker })) {
    assert.ok(Object.keys(tries).length >= 9, `${where} made its tries`);
    for (const [name, result] of Object.entries(tries)) {
      assert.match(result, isHarmless, `${where}: ${name}`);
    }
  }
  assert.deepEqual(reached, []);
}

const running = [];
const open = async (start) => {
  const app = await start();
  running.push(app);
  return { app, page: await app.page() };
};

try {
  mkdirSync(downloads);

  await step("web: first start, connect an AI and write", async () => {
    const { app, page } = await open(web);
    await firstStart(page);
    await send(page, "Good evening", "The fire ", "crackles softly.");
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
    await firstStart(page);
    await send(page, "Hello there", "Snow taps ", "at the window.");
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
    await webPage.waitForText("New story");
    await webPage.go("settings/backup");
    await webPage.chooseFile("Choose a backup file", join(downloads, backups()[0]));
    await webPage.waitForText("In the backup");
    await webPage.click("Replace everything");
    await waitUntil("the restored story", async () => {
      await webPage.go("stories");
      return (await webPage.text()).includes("The fire crackles softly.");
    });
  });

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
