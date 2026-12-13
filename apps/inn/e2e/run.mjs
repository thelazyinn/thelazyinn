// End-to-end check for Phase 1.3: stories survive closing the app on desktop and in a browser,
// a second browser window can take over, and a backup made on one restores on the other.
// Run after `pnpm build`: `pnpm --filter @thelazyinn/inn e2e`.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readBackup } from "@thelazyinn/core";
import { freePort, launch, waitUntil } from "./cdp.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "lazyinn-e2e-"));
const downloads = join(root, "downloads");
const webData = join(root, "web");
const desktopData = join(root, "desktop");
const webPort = await freePort();

const web = () =>
  launch(join(here, "web-host.mjs"), {
    LAZYINN_USER_DATA: webData,
    LAZYINN_DOWNLOADS: downloads,
    LAZYINN_WEB_PORT: String(webPort),
  });
const desktop = () =>
  launch(join(here, "desktop-host.mjs"), {
    LAZYINN_USER_DATA: desktopData,
    LAZYINN_DOWNLOADS: downloads,
  });

const backups = () => readdirSync(downloads, { withFileTypes: true }).filter((f) => f.isFile());

async function step(name, work) {
  const started = Date.now();
  await work();
  console.log(`✓ ${name} (${Date.now() - started} ms)`);
}

const running = [];
try {
  (await import("node:fs")).mkdirSync(downloads);

  await step("web: add stories, close the browser hard, and find them again", async () => {
    const app = await web();
    running.push(app);
    const page = await app.page();
    await page.waitForText("Stories (0)");
    assert.match(await page.text(), /Foundation check, version [\d.]+ on web/);
    await page.click("Add a test story");
    await page.waitForText("Stories (1)");
    await page.click("Add a test story");
    await page.waitForText("Stories (2)");
    await app.kill();
    const again = await web();
    running.push(again);
    const page2 = await again.page();
    await page2.waitForText("Stories (2)");
    assert.deepEqual(await page2.stories(), ["Test story 2", "Test story 1"]);
    assert.match(await page2.text(), /1 messages/);
  });

  await step("web: a second window waits, then takes over with Use here instead", async () => {
    const app = running.at(-1);
    const first = await app.page(0);
    await first.evaluate(`window.open(location.href, "_blank", "width=800,height=600"); true`);
    await waitUntil("the second window", async () => (await app.pages()).length === 2);
    const second = await app.page(1);
    const firstAgain = await app.page(0);
    const waiting = await waitUntil("a window that waits", async () => {
      for (const page of [firstAgain, second]) {
        if ((await page.text()).includes("open in another window")) return page;
      }
      return undefined;
    });
    const owner = waiting === firstAgain ? second : firstAgain;
    await waiting.click("Use here instead");
    await waiting.waitForText("Stories (2)");
    await owner.waitForText("Your inn moved to another window.");
    await owner.click("Use here instead");
    await owner.waitForText("Stories (2)");
    await waiting.waitForText("Your inn moved to another window.");
    await waiting.evaluate("window.close(); true").catch(() => {});
    await waitUntil("one window", async () => (await app.pages()).length === 1);
  });

  await step("web: make a backup", async () => {
    const page = await running.at(-1).page(0);
    await page.waitForText("Stories (2)");
    await page.click("Make a backup");
    await waitUntil(
      "the backup file",
      () => backups().length === 1 && !backups()[0].name.endsWith(".crdownload"),
    );
    const backup = await readBackup(
      new Uint8Array(readFileSync(join(downloads, backups()[0].name))),
    );
    assert.equal(backup.manifest.counts.chats, 2);
    await running.at(-1).kill();
  });

  const webBackup = join(downloads, backups()[0].name);

  await step("desktop: add a story, crash, and find it again", async () => {
    const app = await desktop();
    running.push(app);
    const page = await app.page();
    await page.waitForText("Stories (0)");
    assert.match(await page.text(), /on electron/);
    await page.click("Add a test story");
    await page.waitForText("Stories (1)");
    await app.kill();
    const again = await desktop();
    running.push(again);
    const page2 = await again.page();
    await page2.waitForText("Stories (1)");
  });

  await step("desktop: restore the browser's backup", async () => {
    const page = await running.at(-1).page();
    await page.chooseFile("Restore a backup", webBackup);
    await page.waitForText("Restored 2 stories");
    await page.waitForText("Stories (2)");
    assert.deepEqual((await page.stories()).sort(), ["Test story 1", "Test story 2"]);
  });

  await step("desktop: delete one story, make a backup, restart, and still see one", async () => {
    const app = running.at(-1);
    const page = await app.page();
    await page.evaluate(
      `[...document.querySelectorAll('[data-testid=stories] li')].find((li) => li.textContent.startsWith("Test story 1")).querySelector("button").click(); true`,
    );
    await page.waitForText("Stories (1)");
    rmSync(webBackup);
    await page.click("Make a backup");
    await page.waitForText("Backup saved with 1 stories.");
    await app.kill();
    const again = await desktop();
    running.push(again);
    await (await again.page()).waitForText("Stories (1)");
    await again.kill();
  });

  await step("web: restore the desktop backup", async () => {
    const [file] = backups();
    assert.ok(file);
    const app = await web();
    running.push(app);
    const page = await app.page();
    await page.waitForText("Stories (2)");
    await page.chooseFile("Restore a backup", join(downloads, file.name));
    await page.waitForText("Restored 1 stories");
    await page.waitForText("Stories (1)");
    assert.deepEqual(await page.stories(), ["Test story 2"]);
    await app.kill();
    const again = await web();
    running.push(again);
    await (await again.page()).waitForText("Stories (1)");
  });

  console.log("All end-to-end checks passed.");
} catch (error) {
  console.error(error);
  for (const app of running) if (app.stderr) console.error(app.stderr.slice(-2000));
  process.exitCode = 1;
} finally {
  for (const app of running) await app.kill();
  rmSync(root, { recursive: true, force: true });
}
