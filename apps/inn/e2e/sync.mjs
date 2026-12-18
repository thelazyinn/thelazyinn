// Sync on the built app: a browser and a desktop app through a pretend S3 bucket, then two
// desktop apps through a pretend WebDAV account. Each device reaches the storage through its own
// forwarder, so a test can take one of them offline.
// Run after `pnpm build`: `pnpm --filter @thelazyinn/inn e2e`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeAi } from "../../../packages/core/tests/fake-ai.ts";
import { s3Server } from "../../../packages/knapsync/tests/servers/s3.mjs";
import { webdavServer } from "../../../packages/knapsync/tests/servers/webdav.mjs";
import { freePort, launch, waitUntil } from "./cdp.mjs";
import { firstStart, sendMessage, step } from "./steps.mjs";

const PICTURE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const KEY = "test-key-for-e2e";
const SECRET = "test-secret-key";
const PASSWORD = "test-password";

const here = fileURLToPath(new URL(".", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "lazyinn-sync-e2e-"));
const picturePath = join(root, "portrait.png");
const ai = await fakeAi();
const running = [];
const closing = [];

/** Passes connections on to the pretend storage until the device is taken offline. */
async function forwarder(server) {
  const { hostname, port } = new URL(server.url);
  const open = new Set();
  let isOffline = false;
  const proxy = createServer((socket) => {
    if (isOffline) return socket.destroy();
    const upstream = connect(Number(port), hostname);
    for (const end of [socket, upstream]) {
      open.add(end);
      end.on("error", () => {});
      end.on("close", () => {
        open.delete(end);
        socket.destroy();
        upstream.destroy();
      });
    }
    socket.pipe(upstream).pipe(socket);
    return undefined;
  });
  await new Promise((done) => proxy.listen(0, "127.0.0.1", done));
  const cut = () => {
    for (const end of open) end.destroy();
  };
  closing.push(() => {
    cut();
    proxy.close();
  });
  return {
    url: `http://127.0.0.1:${proxy.address().port}`,
    offline(value) {
      isOffline = value;
      if (value) cut();
    },
  };
}

async function device(name, host, env = {}) {
  const app = await launch(join(here, host), {
    LAZYINN_USER_DATA: join(root, name),
    LAZYINN_DOWNLOADS: root,
    ...env,
  });
  running.push(app);
  const page = await app.page();
  await waitUntil("the app", async () => (await page.text()).length > 0);
  await page.evaluate(`localStorage.setItem("inn.sync", "on"); location.reload(); true`);
  await page.waitForText("Connect an AI");
  return page;
}

const desktop = (name) => device(name, "desktop-host.mjs");
const browser = async (name) =>
  device(name, "web-host.mjs", { LAZYINN_WEB_PORT: String(await freePort()) });

async function fillStorage(page, storage) {
  if (storage.kind === "s3") {
    await page.click("S3", "button");
    await page.type("Endpoint", storage.url);
    await page.type("Bucket", "test-bucket");
    await page.type("Access key ID", "test-access-key");
    await page.type("Secret access key", SECRET);
  } else {
    await page.click("WebDAV", "button");
    await page.type("Address", `${storage.url}/dav/`);
    await page.type("User name", "ada");
    await page.type("Password or app password", PASSWORD);
  }
  await page.click("Test and connect");
}

/** Presses "Sync now" and waits until there is nothing left to send. */
async function syncNow(page) {
  await page.go("settings/sync");
  await page.click("Sync now");
  await waitUntil("sync to finish", () =>
    page.evaluate(`(() => {
      const button = [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Sync now"));
      const status = document.querySelector('[role="status"]')?.textContent ?? "";
      return Boolean(button && !button.disabled && /Saved to storage|Up to date/.test(status));
    })()`),
  );
}

async function dismissToasts(page) {
  await page.evaluate(
    `document.querySelectorAll('[aria-label="Dismiss"]').forEach((b) => b.click()); true`,
  );
}

async function makeCharacter(page) {
  await page.go("library/characters/new");
  await page.type("Name", "Mira");
  await page.type("Description", "Keeps the lighthouse.");
  await page.chooseFile("Choose a picture", picturePath);
  await page.click("Save", "button");
  await page.waitForText("Edit character");
  await dismissToasts(page);
}

async function describe(page, text) {
  await page.go("library/characters");
  await page.click("Mira");
  await page.click("Edit character");
  await page.type("Description", text);
  await page.click("Save", "button");
  await page.waitForText("Edit character");
}

async function shows(page, ...texts) {
  await page.go("library/characters");
  await page.click("Mira");
  for (const text of texts) await page.waitForText(text);
}

/** What coming back to the app does: look for news. */
const comeBack = (page) =>
  page.evaluate(`document.dispatchEvent(new Event("visibilitychange")); true`);

async function hasStory(page, text) {
  await waitUntil(`the story "${text}"`, async () => {
    await page.go("stories");
    return (await page.text()).includes(text);
  });
}

/** Both devices change the same card while one is offline, then the same question is asked. */
async function conflict(first, second, secondStorage, secondName) {
  secondStorage.offline(true);
  await describe(second, "Sleeps by day.");
  await describe(first, "Rows at night.");
  await syncNow(first);
  secondStorage.offline(false);
  await second.go("settings/sync");
  await second.click("Sync now");
  await second.waitForText("Changed on two devices");
  await second.click("Keep this device's");
  await syncNow(second);
  await first.go("settings/sync");
  await first.click("Sync now");
  await first.waitForText("Changed on two devices");
  await first.waitForText(`A choice was already made on ${secondName}`);
  await first.click(`Use ${secondName}'s`);
  await syncNow(first);
  await shows(first, "Sleeps by day.");
  await shows(second, "Sleeps by day.");
}

async function rewriteReply(page, story, text) {
  await page.evaluate(`location.hash = ${JSON.stringify(story)}; true`);
  await page.click("Edit", "button");
  await page.type("Edit message", text);
  await page.click("Save", "button");
  await page.waitForText(text);
}

/** A story rewritten on both is asked about when opened, and can keep both. */
async function storyConflict(first, second, story, secondStorage, secondName) {
  secondStorage.offline(true);
  await rewriteReply(second, story, "Nobody does.");
  await rewriteReply(first, story, "The keeper does.");
  await syncNow(first);
  secondStorage.offline(false);
  await syncNow(second).catch(() => {});
  await second.evaluate(`location.hash = ${JSON.stringify(story)}; true`);
  await second.waitForText("Changed on two devices");
  await second.click("Keep both", "button");
  await syncNow(second);
  await first.evaluate(`location.hash = ${JSON.stringify(story)}; true`);
  await comeBack(first);
  await first.waitForText(`A choice was already made on ${secondName}`);
  await first.click(`Use ${secondName}'s`, "button");
  await syncNow(first);
  for (const page of [first, second]) {
    await page.evaluate(`location.hash = ${JSON.stringify(story)}; true`);
    await page.waitForText("does.");
    assert.ok(!(await page.text()).includes("Changed on two devices"));
  }
  const reply = `[...document.querySelectorAll('[data-part="message.body"]')].at(-1)?.textContent`;
  await waitUntil("the same reply on both", async () => {
    const [mine, theirs] = [await first.evaluate(reply), await second.evaluate(reply)];
    return mine === theirs;
  });
}

async function setUp(page, storage) {
  await page.go("settings/sync");
  await page.click("Set up sync");
  await fillStorage(page, storage);
  await page.type("Name of this device", "Study");
  await page.click("Start syncing");
  await page.waitForText("Save your sync code");
  const code = await waitUntil("the code", () =>
    page.evaluate("document.querySelector('code')?.textContent"),
  );
  await page.click("I saved it");
  await page.click("Later");
  return code;
}

/** Presses a button that only some runs show. */
async function clickIfShown(page, label) {
  const isShown = await page.evaluate(
    `[...document.querySelectorAll("button")].some((b) => b.textContent.trim() === ${JSON.stringify(label)})`,
  );
  if (isShown) await page.click(label, "button");
}

async function allow(page) {
  await waitUntil("the question about the new device", async () => {
    await comeBack(page);
    return (await page.text()).includes("Allow this new device?");
  });
  await page.click("Allow", "button");
  await waitUntil(
    "the answer to be taken",
    async () => !(await page.text()).includes("Allow this new device?"),
  );
}

try {
  mkdirSync(root, { recursive: true });
  writeFileSync(picturePath, PICTURE);

  const bucket = await s3Server();
  const account = await webdavServer();
  closing.push(
    () => bucket.close(),
    () => account.close(),
  );

  await step("sync over S3: a browser joins a desktop from the welcome screen", async () => {
    const toFirst = { kind: "s3", ...(await forwarder(bucket)) };
    const toSecond = { kind: "s3", ...(await forwarder(bucket)) };
    const first = await desktop("s3-desktop");
    await firstStart(first, ai, KEY);
    await sendMessage(first, ai, "Who keeps the light?", "Someone ", "patient does.");
    await makeCharacter(first);
    const code = await setUp(first, toFirst);
    const isSeen = await first.evaluate(`(async () => {
      const found = JSON.stringify({ ...localStorage, ...sessionStorage }) + document.documentElement.outerHTML;
      return found.includes(${JSON.stringify(SECRET)});
    })()`);
    assert.equal(isSeen, false, "the storage secret stays off the desktop page");

    const second = await browser("s3-web");
    await second.click("Already using The LazyInn");
    await fillStorage(second, toSecond);
    await second.type("Sync code", code);
    await second.type("Name of this device", "Sofa");
    await second.click("Join");
    await allow(first);
    await comeBack(second);
    await hasStory(second, "Someone patient does.");
    await shows(second, "Keeps the lighthouse.");
    await waitUntil("the picture", () =>
      second.evaluate(
        "[...document.querySelectorAll('img')].some((i) => i.src.startsWith('blob:') && i.naturalWidth === 1)",
      ),
    );
    for (const { body } of bucket.requests) {
      assert.ok(!body.includes("lighthouse") && !body.includes("patient"), "nothing readable sent");
      assert.ok(!body.includes(KEY), "the AI key isn't sent");
    }

    await conflict(first, second, toSecond, "Sofa");
    for (const app of running) await app.kill();
    running.length = 0;
  });

  await step("sync over WebDAV: two desktops with stories of their own", async () => {
    const toFirst = { kind: "webdav", ...(await forwarder(account)) };
    const toSecond = { kind: "webdav", ...(await forwarder(account)) };
    const first = await desktop("dav-first");
    await firstStart(first, ai, KEY);
    await sendMessage(first, ai, "Who keeps the light?", "Someone ", "patient does.");
    const story = await first.evaluate("location.hash");
    await makeCharacter(first);
    const code = await setUp(first, toFirst);
    const isSeen = await first.evaluate(
      `document.documentElement.outerHTML.includes(${JSON.stringify(PASSWORD)})`,
    );
    assert.equal(isSeen, false, "the storage password stays off the desktop page");

    const second = await desktop("dav-second");
    await firstStart(second, ai, KEY);
    await sendMessage(second, ai, "Is the tide in?", "Not ", "yet.");
    await second.go("settings/sync");
    await second.click("Join my other device");
    await fillStorage(second, toSecond);
    await second.type("Sync code", code);
    await second.type("Name of this device", "Kitchen");
    await second.click("Join");
    await allow(first);
    // Both chose an AI on their own, so joining asks which to use.
    await second.waitForText("Changed on two devices");
    await second.waitForText("Test service");
    await second.click("Use Study's for all", "button");
    await hasStory(second, "Someone patient does.");
    await hasStory(second, "Not yet.");
    await second.go("settings/backup");
    await second.waitForText("Before syncing");
    await syncNow(second);
    // The first device was asked too. The other's choice settles it.
    await clickIfShown(first, "Decide later");
    await syncNow(first);
    await waitUntil(
      "no question left",
      async () => !(await first.text()).includes("Changed on two devices"),
    );
    await hasStory(first, "Not yet.");
    await shows(second, "Keeps the lighthouse.");

    await conflict(first, second, toSecond, "Kitchen");
    await storyConflict(first, second, story, toSecond, "Kitchen");
  });

  console.log("All sync end-to-end checks passed.");
} catch (error) {
  console.error(error);
  for (const app of running) {
    const page = await app.page().catch(() => undefined);
    if (page) console.error("On screen:", (await page.text()).slice(0, 1500));
    if (app.stderr) console.error(app.stderr.slice(-1500));
  }
  process.exitCode = 1;
} finally {
  for (const app of running) await app.kill();
  for (const close of closing) await close();
  await ai.close();
  rmSync(root, { recursive: true, force: true });
}
