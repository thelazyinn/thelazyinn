import { expect, it, vi } from "vitest";
import { type CapacitorPlugins, createCapacitorPlatform } from "../src/capacitor/index.js";

const quiet = { addListener: async () => ({ remove: async () => {} }) };
const iphone = (plugins: object) =>
  createCapacitorPlatform({ stream: quiet, ...plugins } as unknown as CapacitorPlugins, "ios");

/** The iPhone plugin puts the column names in a row of their own before the rows. */
function sqlite(rows: Record<string, unknown>[]) {
  const names = Object.keys(rows[0] ?? {});
  return {
    checkConnectionsConsistency: async () => ({ result: true }),
    createConnection: async () => {},
    open: async () => {},
    getUrl: async () => ({ url: "file:///data/oneSQLite.db" }),
    run: async () => ({}),
    query: async () => ({ values: rows.length ? [{ ios_columns: names }, ...rows] : [] }),
  };
}

it("leaves out the row of column names that the iPhone's database plugin adds", async () => {
  const { createCapacitorDbFiles } = await import("../src/capacitor/index.js");
  for (const rows of [[{ n: 1 }, { n: 2 }], []]) {
    const files = createCapacitorDbFiles(sqlite(rows) as never, {} as never);
    const connection = await files.open("one");
    expect(await connection.all("SELECT n FROM t", [])).toEqual(rows);
  }
});

it("keeps pictures and keys out of the folder that the Files app shows and iCloud copies", async () => {
  const writeFile = vi.fn(async (_: { path: string; directory: string }) => ({ uri: "" }));
  const filesystem = { writeFile, appendFile: vi.fn(), rename: vi.fn(async () => {}) };
  const platform = iphone({ filesystem });
  await platform.files.put(new Blob(["picture"]));
  await platform.vault
    .saveSecret("connection", {
      secret: "key",
      origin: "https://a.test",
      headerName: "authorization",
    })
    .catch(() => {});
  expect(writeFile.mock.calls.length).toBeGreaterThan(0);
  for (const [{ directory }] of writeFile.mock.calls) expect(directory).toBe("LIBRARY_NO_CLOUD");
});

it("saves a backup where the Files app shows it, without a folder of its own name in it", async () => {
  const writeFile = vi.fn(async () => ({ uri: "" }));
  await iphone({ filesystem: { writeFile, appendFile: vi.fn() } }).saveFile({
    name: "backup.zip",
    content: new Blob(["zip"]),
  });
  expect(writeFile).toHaveBeenCalledWith(
    expect.objectContaining({ path: "backup.zip", directory: "DOCUMENTS" }),
  );
});

it("holds the app awake for a reply once, until the last one is done", async () => {
  const reply = { begin: vi.fn(async () => {}), end: vi.fn(async () => {}) };
  const platform = iphone({ reply });
  // A page that crashed during a reply never ended it.
  expect(reply.end).toHaveBeenCalledTimes(1);
  reply.end.mockClear();
  const first = await platform.keepRunning();
  const second = await platform.keepRunning();
  expect(reply.begin).toHaveBeenCalledTimes(1);
  await first();
  await first();
  expect(reply.end).not.toHaveBeenCalled();
  await second();
  expect(reply.end).toHaveBeenCalledTimes(1);
});

it("tells about a finished reply without Android's channels", async () => {
  const schedule = vi.fn(async (_: { notifications: object[] }) => ({}));
  const createChannel = vi.fn(async () => {
    throw new Error("not implemented on ios");
  });
  const checkPermissions = async () => ({ display: "granted" });
  const platform = iphone({ notifications: { schedule, createChannel, checkPermissions } });
  await platform.notify({ title: "Maren answered", chatId: "a" });
  expect(createChannel).not.toHaveBeenCalled();
  const [note] = schedule.mock.calls[0]?.[0].notifications ?? [];
  expect(note).toMatchObject({ title: "Maren answered", extra: { chatId: "a" } });
  expect(note).not.toHaveProperty("smallIcon");
});

it("taps with Core Haptics, each tap at its own moment", async () => {
  const playPattern = vi.fn(async (_: { events: { time: number; intensity: number }[] }) => {});
  await iphone({ haptics: { playPattern } }).haptics?.play([12, 80, 4]);
  const events = playPattern.mock.calls[0]?.[0].events ?? [];
  expect(events.map(({ time }) => time)).toEqual([0, 92]);
  expect(events[0]?.intensity).toBeGreaterThan(events[1]?.intensity ?? 1);
});

it("says which phone it is, and offers no installer on an iPhone", () => {
  expect(iphone({}).phone).toBe("ios");
  expect(iphone({}).android).toBeUndefined();
  const android = createCapacitorPlatform({ stream: quiet } as unknown as CapacitorPlugins);
  expect(android.phone).toBe("android");
});

it("sends an addon's request through our own plugin, which keeps no copy and gives the exact reply", async () => {
  const request = vi.fn(async () => ({
    status: 429,
    headers: { "content-type": "text/plain" },
    body: btoa("Too many"),
  }));
  const http = { request: vi.fn() };
  const reply = await iphone({ request: { request, cancel: vi.fn() }, http }).addonFetch({
    addonId: "test.addon",
    url: "https://a.test/",
    method: "GET",
    allowed: ["a.test"],
  } as never);
  expect(reply.status).toBe(429);
  expect(await reply.text()).toBe("Too many");
  expect(http.request).not.toHaveBeenCalled();
});
