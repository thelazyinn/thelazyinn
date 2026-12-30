// Sync on the built app: a browser and a desktop app through a pretend S3 bucket, two desktop
// apps through a pretend WebDAV account, then a desktop and a browser with a relay running in
// Cloudflare's local runtime. Each device reaches the storage through its own forwarder, so a
// test can take one of them offline.
// Run after `pnpm build`: `pnpm --filter @thelazyinn/inn e2e`. The relay needs
// `pnpm install` once in `packages/knapsync/relay`. `node e2e/sync.mjs s3` runs one part alone
// (`s3`, `webdav` or `relay`), so the parts can run side by side.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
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
const SYNC_PASSWORD = "lamp by the sea";

const here = fileURLToPath(new URL(".", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "lazyinn-sync-e2e-"));
const picturePath = join(root, "portrait.png");
const ai = await fakeAi();
const only = process.argv.slice(2);
const part = (key, name, work) =>
  only.length === 0 || only.includes(key) ? step(name, work) : undefined;
const running = [];
const closing = [];

/** Passes connections on to a server until the device is taken offline. */
async function forwarder(server) {
  const { hostname, port } = new URL(server.url);
  const open = new Set();
  let isOffline = false;
  let cutAfter = Number.POSITIVE_INFINITY;
  let cuts = 0;
  /** What each connection sent to the server. */
  const sent = [];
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
    const from = [];
    sent.push(from);
    socket.on("data", (data) => from.push(data));
    upstream.on("data", (data) => {
      cutAfter -= data.length;
      if (cutAfter >= 0) return;
      cutAfter = Number.POSITIVE_INFINITY;
      cuts += 1;
      cut();
    });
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
    sent: () => sent.map((parts) => Buffer.concat(parts)),
    /** Loses every connection once, after this many more bytes have come from the server. */
    cutAfter(bytes) {
      cutAfter = bytes;
    },
    cuts: () => cuts,
    offline(value) {
      isOffline = value;
      if (value) cut();
    },
  };
}

/** The messages a WebSocket client sent, unmasked, from the bytes of its connection. */
function webSocketMessages(bytes) {
  const found = [];
  let at = bytes.indexOf("\r\n\r\n");
  if (at < 0 || !bytes.subarray(0, at).toString().includes("Upgrade")) return found;
  at += 4;
  while (at + 6 <= bytes.length) {
    let length = bytes[at + 1] & 127;
    let start = at + 2;
    if (length === 126) {
      length = bytes.readUInt16BE(start);
      start += 2;
    } else if (length === 127) {
      length = Number(bytes.readBigUInt64BE(start));
      start += 8;
    }
    const mask = bytes.subarray(start, start + 4);
    start += 4;
    if (start + length > bytes.length) break;
    found.push(Buffer.from(bytes.subarray(start, start + length).map((b, i) => b ^ mask[i % 4])));
    at = start + length;
  }
  return found;
}

/** The relay from knapsync, in Cloudflare's local runtime. */
async function localRelay() {
  const folder = join(here, "../../../packages/knapsync/relay");
  const port = await freePort();
  const child = spawn(
    join(folder, "node_modules/.bin/wrangler"),
    ["dev", "--ip", "127.0.0.1", "--port", String(port)],
    {
      cwd: folder,
      detached: true,
      stdio: "ignore",
      env: { ...process.env, WRANGLER_SEND_METRICS: "false", CLOUDFLARE_CF_FETCH_ENABLED: "false" },
    },
  );
  let isStopped = false;
  const stop = () => {
    if (!isStopped) process.kill(-child.pid, "SIGKILL");
    isStopped = true;
  };
  closing.push(stop);
  const url = `http://127.0.0.1:${port}`;
  await waitUntil("the relay", () =>
    fetch(url).then(
      (response) => response.ok,
      () => false,
    ),
  );
  return { url, stop };
}

/** A picture of noise, so that it stays large however it is packed. */
function noisePng(size) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2], 8);
  const rows = randomBytes(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) rows[y * (size * 3 + 1)] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

async function device(name, host, env = {}, relay = "") {
  const app = await launch(join(here, host), {
    LAZYINN_USER_DATA: join(root, name),
    LAZYINN_DOWNLOADS: root,
    ...env,
  });
  running.push(app);
  const page = await app.page();
  await waitUntil("the app", async () => (await page.text()).length > 0);
  // The daily report would go to the real counter.
  await page.evaluate(`localStorage.setItem("inn.sync", "on");
    localStorage.setItem("inn.syncReport", "off");
    localStorage.setItem("inn.relay", ${JSON.stringify(relay)}); location.reload(); true`);
  await page.waitForText("Take the tour");
  return page;
}

const desktop = (name, relay) => device(name, "desktop-host.mjs", {}, relay);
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
  await page.go("settings/backup");
  await page.click("Sync now");
  await waitUntil("sync to finish", () =>
    page.evaluate(`(() => {
      const button = [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Sync now"));
      const isUpToDate = [...document.querySelectorAll("h2, h3")].some((h) => h.textContent.trim() === "Up to date");
      return Boolean(button && !button.disabled && isUpToDate);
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

/** Both devices change the same card while one is offline. One answer settles both. */
async function conflict(first, second, secondStorage, secondName) {
  secondStorage.offline(true);
  await describe(second, "Sleeps by day.");
  await describe(first, "Rows at night.");
  await syncNow(first);
  secondStorage.offline(false);
  await second.go("settings/backup");
  await comeBack(second);
  await second.waitForText("Changed on two devices");
  await second.click("Keep this device's");
  await syncNow(second);
  // The first device takes the answer without being asked, and says so.
  await first.go("settings/backup");
  await first.click("Sync now");
  await shows(first, "Sleeps by day.");
  await first.go("settings/backup");
  assert.ok(
    !(await first.text()).includes("Changed on two devices"),
    `${secondName}'s choice is applied without a question`,
  );
  await shows(second, "Sleeps by day.");
}

async function rewriteReply(page, story, text) {
  await page.evaluate(`location.hash = ${JSON.stringify(story)}; true`);
  await page.click("Edit", "button");
  await page.type("Edit message", text);
  await page.click("Save", "button");
  await page.waitForText(text);
}

/** A story rewritten on both is asked about when opened, and one answer settles both. */
async function storyConflict(first, second, story, secondStorage) {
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

/** With the switch on, a key for a service on this machine still stays here, and out of storage. */
async function keysStayHome(first, second, bucket) {
  await first.go("settings/backup");
  await first.click("Sync API keys and addon secrets");
  await syncNow(first);
  await comeBack(second);
  await second.go("settings/connections");
  await second.waitForText("No connection yet");
  const isSeen = await first.evaluate(
    `document.documentElement.outerHTML.includes(${JSON.stringify(KEY)})`,
  );
  assert.equal(isSeen, false, "the key stays off the desktop page");
  for (const { body } of bucket.requests)
    assert.ok(!body.includes(KEY), "the key isn't sent clear");
}

async function setUp(page, storage, password) {
  await page.go("settings/backup");
  await page.click("Set up sync");
  await fillStorage(page, storage);
  await page.waitForText("Nothing is synced in");
  await page.type("Name of this device", "Study");
  if (password) {
    await page.click("Add a password so only you can read your copy");
    await page.type("Sync password", password);
    await page.type("Sync password again", password);
  }
  await page.click("Start syncing");
  await page.waitForText("Sync is set up");
  await page.click("Done");
}

/** Gives a device a helper model of its own, so that two settings differ. */
async function chooseHelper(page) {
  await page.go("settings/models/stories");
  await page.click("Helper model");
  await page.waitForText("Remembers about");
  await page.click("test-model");
}

/** Opens the sync setup from the question a new device asks. */
async function joinFromStart(page) {
  await page.click("Already using it on another device?");
  await page.click("Set up sync");
}

/** Joins the sync in the storage. The other device takes no part in it. */
async function joinSync(page, storage, name, password) {
  await fillStorage(page, storage);
  await page.waitForText("Found your sync");
  if (password) await page.type("Sync password", password);
  else assert.ok(!(await page.text()).includes("Sync password"), "no password is asked for");
  await page.type("Name of this device", name);
  await page.click("Join");
}

/** Presses a button that only some runs show. */
async function clickIfShown(page, label) {
  const isShown = await page.evaluate(
    `[...document.querySelectorAll("button")].some((b) => b.textContent.trim() === ${JSON.stringify(label)})`,
  );
  if (isShown) await page.click(label, "button");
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

  await part("s3", "sync over S3: a browser joins a desktop when it first opens", async () => {
    const toFirst = { kind: "s3", ...(await forwarder(bucket)) };
    const toSecond = { kind: "s3", ...(await forwarder(bucket)) };
    const first = await desktop("s3-desktop");
    await firstStart(first, ai, KEY);
    await sendMessage(first, ai, "Who keeps the light?", "Someone ", "patient does.");
    await makeCharacter(first);
    await setUp(first, toFirst, SYNC_PASSWORD);
    const isSeen = await first.evaluate(`(async () => {
      const found = JSON.stringify({ ...localStorage, ...sessionStorage }) + document.documentElement.outerHTML;
      return found.includes(${JSON.stringify(SECRET)});
    })()`);
    assert.equal(isSeen, false, "the storage secret stays off the desktop page");

    const second = await browser("s3-web");
    await joinFromStart(second);
    await joinSync(second, toSecond, "Sofa", SYNC_PASSWORD);
    await second.waitForText("Everything is on this device");
    await second.click("Done");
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

    await keysStayHome(first, second, bucket);
    await conflict(first, second, toSecond, "Sofa");
    for (const app of running) await app.kill();
    running.length = 0;
  });

  await part("joining", "a password that is added while another device joins", async () => {
    const own = await webdavServer();
    closing.push(() => own.close());
    const first = await desktop("joining-first");
    await firstStart(first, ai, KEY);
    await sendMessage(first, ai, "Who keeps the light?", "Someone ", "patient does.");
    await setUp(first, { kind: "webdav", ...(await forwarder(own)) });
    const second = await desktop("joining-second");
    await joinFromStart(second);
    await fillStorage(second, { kind: "webdav", ...(await forwarder(own)) });
    await second.waitForText("Found your sync");
    assert.ok(!(await second.text()).includes("Sync password"));

    await first.go("settings/backup");
    await first.click("Add a password");
    await first.type("Sync password", SYNC_PASSWORD);
    await first.type("Sync password again", SYNC_PASSWORD);
    await first.click("Save password");
    await first.waitForText("Password added");

    await second.type("Name of this device", "Kitchen");
    await second.click("Join");
    await second.waitForText("This sync has a password now");
    await second.type("Sync password", SYNC_PASSWORD);
    await second.click("Join");
    await second.waitForText("Everything is on this device");
    await second.click("Done");
    await hasStory(second, "Someone patient does.");
    for (const app of running) await app.kill();
    running.length = 0;
  });

  await part("webdav", "sync over WebDAV: two desktops with stories of their own", async () => {
    const toFirst = { kind: "webdav", ...(await forwarder(account)) };
    const toSecond = { kind: "webdav", ...(await forwarder(account)) };
    const first = await desktop("dav-first");
    await firstStart(first, ai, KEY);
    await sendMessage(first, ai, "Who keeps the light?", "Someone ", "patient does.");
    const story = await first.evaluate("location.hash");
    await chooseHelper(first);
    await makeCharacter(first);
    await setUp(first, toFirst);
    const isSeen = await first.evaluate(
      `document.documentElement.outerHTML.includes(${JSON.stringify(PASSWORD)})`,
    );
    assert.equal(isSeen, false, "the storage password stays off the desktop page");

    const second = await desktop("dav-second");
    await firstStart(second, ai, KEY);
    await sendMessage(second, ai, "Is the tide in?", "Not ", "yet.");
    await chooseHelper(second);
    await second.go("settings/backup");
    await second.click("Set up sync");
    await joinSync(second, toSecond, "Kitchen");
    // Both chose their models on their own, so joining asks which to use.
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
    await storyConflict(first, second, story, toSecond);

    await first.go("settings/backup");
    await first.click("Remove", "button");
    await first.waitForText("Remove Kitchen?");
    await first.click("Remove", "[role=dialog] button");
    await first.waitForText("No other device yet");
    await second.go("settings/backup");
    await comeBack(second);
    await second.waitForText("Sync was turned off on this device");
    await hasStory(second, "Not yet.");
    for (const app of running) await app.kill();
    running.length = 0;
  });

  await part(
    "relay",
    "sync with a relay: a quick change, a lost connection, and the relay gone",
    async () => {
      const server = await localRelay();
      const relay = await forwarder(server);
      const relayBucket = await s3Server();
      closing.push(() => relayBucket.close());
      const storage = { kind: "s3", ...(await forwarder(relayBucket)) };
      const toSecond = { kind: "s3", ...(await forwarder(relayBucket)) };
      writeFileSync(picturePath, noisePng(900));
      const first = await desktop("relay-desktop", relay.url);
      await firstStart(first, ai, KEY);
      await sendMessage(first, ai, "Who keeps the light?", "Someone ", "patient does.");
      const story = await first.evaluate("location.hash");
      await makeCharacter(first);
      await setUp(first, storage, SYNC_PASSWORD);
      await syncNow(first);

      const second = await browser("relay-web");
      await joinFromStart(second);
      await joinSync(second, toSecond, "Sofa", SYNC_PASSWORD);
      toSecond.cutAfter(200_000);
      await second.waitForText("Your stories are here");
      await waitUntil("the way out of the setup", async () => {
        const text = await second.text();
        return text.includes("Start reading") || text.includes("Everything is on this device");
      });
      await second.evaluate(
        `[...document.querySelectorAll("button")].find((b) => /^(Start reading|Done)$/.test(b.textContent.trim())).click(); true`,
      );
      await hasStory(second, "Someone patient does.");
      await shows(second, "Keeps the lighthouse.");
      await waitUntil("the picture", () =>
        second.evaluate(
          "[...document.querySelectorAll('img')].some((i) => i.src.startsWith('blob:') && i.naturalWidth > 1)",
        ),
      );
      assert.equal(toSecond.cuts(), 1, "the first sync was cut off once");

      await second.evaluate(`location.hash = ${JSON.stringify(story)}; true`);
      await second.waitForText("patient does.");
      const before = Date.now();
      await first.evaluate(`location.hash = ${JSON.stringify(story)}; true`);
      await sendMessage(first, ai, "And at night?", "The same ", "one.");
      await second.waitForText("The same one.");
      const took = Date.now() - before;
      console.log(`  a reply reached the other device ${took} ms after sending began`);

      const messages = relay.sent().flatMap(webSocketMessages);
      assert.ok(messages.length > 3, "the devices talked through the relay");
      for (const message of messages) {
        for (const secret of ["lighthouse", "patient does", "And at night", KEY, SECRET]) {
          assert.ok(!message.includes(secret), "nothing readable went through the relay");
        }
      }

      server.stop();
      await sendMessage(first, ai, "Still there?", "Yes, ", "still here.");
      await waitUntil("the reply, through storage", async () => {
        await comeBack(second);
        return (await second.text()).includes("Yes, still here.");
      });
    },
  );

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
