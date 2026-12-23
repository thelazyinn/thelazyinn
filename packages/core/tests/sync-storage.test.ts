/** The app's own storage setup, over servers that behave like WebDAV and S3. */
import { afterEach, describe, expect, it } from "vitest";
import { driveServer } from "../../knapsync/tests/servers/drive.mjs";
import { s3Server } from "../../knapsync/tests/servers/s3.mjs";
import type { TestServer } from "../../knapsync/tests/servers/serve.mjs";
import { webdavServer } from "../../knapsync/tests/servers/webdav.mjs";
import type { Engine, StorageInput } from "../src/index.js";
import { connected, PASSPHRASE, person, setup, tale } from "./engine-setup.js";
import { catchUp, library } from "./sync-setup.js";

const servers: TestServer[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
});

async function webdav() {
  const server = await webdavServer();
  servers.push(server);
  const input: StorageInput = {
    kind: "webdav",
    url: server.url,
    name: "ada",
    password: "test-password",
  };
  return { server, input };
}

async function s3() {
  const server = await s3Server({});
  servers.push(server);
  const input: StorageInput = {
    kind: "s3",
    endpoint: server.url,
    bucket: "test-bucket",
    region: "",
    accessKeyId: "test-access-key",
    password: "test-secret-key",
  };
  return { server, input };
}

async function join(phone: Awaited<ReturnType<typeof connected>>, input: StorageInput) {
  const laptop = await setup(undefined, phone.ai);
  await laptop.engine.request("sync.connect", input);
  await laptop.engine.request("sync.join", { name: "laptop", passphrase: PASSPHRASE });
  await phone.engine.request("sync.now");
  await catchUp(laptop.engine, phone.engine);
  return laptop;
}

async function setUp(input: StorageInput) {
  const phone = await connected();
  await phone.engine.request("sync.connect", input);
  await phone.engine.request("sync.setUp", { name: "phone", passphrase: PASSPHRASE });
  return phone;
}

const rows = async (engine: { platform: Awaited<ReturnType<typeof setup>>["platform"] }) =>
  JSON.stringify(await engine.platform.db.query("main", "SELECT * FROM device_settings"));

for (const [name, start] of [
  ["WebDAV", webdav],
  ["S3", s3],
] as const) {
  describe(`syncing through ${name}`, () => {
    it("brings a story and its card to a second device", async () => {
      const { server, input } = await start();
      const phone = await setUp(input);
      await tale(phone.engine, "Ada");
      const laptop = await join(phone, input);
      expect(await library(laptop.engine)).toEqual(await library(phone.engine));
      expect((await laptop.engine.request("sync.status")).state).toBe("ready");
      const sent = server.requests.map((r) => Buffer.from(r.body).toString("latin1")).join("");
      expect(sent).not.toContain("Ada");
    });

    it("keeps the password out of the database", async () => {
      const { input } = await start();
      const phone = await setUp(input);
      expect(await phone.engine.request("sync.storage")).not.toHaveProperty("password");
      expect(await rows(phone)).not.toContain(input.password);
    });

    it("says when the password is wrong, and keeps what worked before", async () => {
      const { input } = await start();
      const phone = await setUp(input);
      await expect(
        phone.engine.request("sync.connect", { ...input, password: "wrong" }),
      ).rejects.toMatchObject({ code: "KEY_REFUSED" });
      expect((await phone.engine.request("sync.now")).state).toBe("ready");
    });

    it("removes the copy in storage when asked while turning sync off", async () => {
      const { server, input } = await start();
      const phone = await setUp(input);
      await tale(phone.engine, "Ada");
      await phone.engine.request("sync.now");
      await phone.engine.request("sync.leave", { deleteCopy: true });
      expect(server.files.size).toBe(0);
      expect(await phone.engine.request("sync.storage")).toBeNull();
      expect((await phone.engine.request("chats.list", {})).chats).toHaveLength(1);
    });
  });
}

describe("a password that stops working", () => {
  it("is not tried again until the user asks, even after a restart", async () => {
    const { server, input } = await webdav();
    const phone = await setUp(input);
    server.password = "new-password";

    expect((await phone.engine.request("sync.now")).reason).toBe("denied");
    const after = server.denials;
    await phone.platform.close();
    const again = await setup(phone.dir, phone.ai);
    expect((await again.engine.request("sync.status")).reason).toBe("denied");
    expect(server.denials).toBe(after);
    expect((await again.engine.request("sync.now")).reason).toBe("denied");
    expect(server.denials).toBe(after + 1);

    await again.engine.request("sync.connect", { ...input, password: "new-password" });
    expect((await again.engine.request("sync.status")).state).toBe("ready");
  });
});

describe("a device with stories of its own", () => {
  it("makes a safety copy before joining, and finds starter cards it now has twice", async () => {
    const { input } = await s3();
    const phone = await setUp(input);
    await phone.engine.request("characters.save", person("Guest"));
    const laptop = await connected();
    await laptop.engine.request("characters.save", person("Guest"));
    await tale(laptop.engine, "Bo");
    await laptop.engine.request("sync.connect", input);
    await laptop.engine.request("sync.join", { name: "laptop", passphrase: PASSPHRASE });
    const copies = await laptop.engine.request("safetyCopies.list");
    expect(copies.map((copy) => copy.reason)).toContain("sync");
    await phone.engine.request("sync.now");
    await catchUp(laptop.engine, phone.engine as Engine);
    const found = await laptop.engine.request("sync.duplicates");
    expect(found.map((one) => one.name)).toContain("Guest");
  });
});

describe("the Google account that is shown", () => {
  it("is the one signed in with now, however late an earlier answer comes", async () => {
    const server = await driveServer();
    servers.push(server);
    const apiBase = server.url.replace(/\/+$/, "");
    const phone = await connected(undefined, { syncDrive: { apiBase } });
    const { platform, engine } = phone;
    platform.driveAuth = async ({ connectionId }) => {
      await platform.vault.saveSecret(connectionId, {
        origin: new URL(apiBase).origin,
        headerName: "authorization",
        headerPrefix: "Bearer ",
        secret: "test-drive-token",
      });
    };
    const answers: ((account: string) => void)[] = [];
    const fetch = platform.storageFetch.bind(platform);
    platform.storageFetch = async (request) => {
      if (!request.url.includes("/about?")) return fetch(request);
      const emailAddress = await new Promise<string>((done) => answers.push(done));
      return Response.json({ user: { emailAddress } }) as Awaited<ReturnType<typeof fetch>>;
    };
    const asked = (times: number) => expect.poll(() => answers.length).toBe(times);

    await engine.request("sync.connect", { kind: "drive" });
    const first = engine.request("sync.setUp", { name: "phone", passphrase: PASSPHRASE });
    await asked(1);
    const second = engine.request("sync.connect", { kind: "drive" });
    await asked(2);
    answers[1]?.("second@example.com");
    await second;
    answers[0]?.("first@example.com");
    await first;
    expect(await engine.request("sync.storage")).toMatchObject({ account: "second@example.com" });
  });
});
