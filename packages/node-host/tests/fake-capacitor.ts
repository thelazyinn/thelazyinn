import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { fileURLToPath } from "node:url";
import type { SqlRow } from "@thelazyinn/platform";
import type { CapacitorPlugins } from "@thelazyinn/platform/capacitor";

/** Everything crosses Capacitor's bridge as JSON, so the fakes put their answers through it too. */
const json = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/**
 * Stands in for the Android plugins: real SQLite files, real files and real requests, behind the
 * same calls, with the plugins' own naming and error codes.
 */
export function fakeCapacitor(dir: string) {
  const dbDir = join(dir, "databases");
  const open = new Map<string, DatabaseSync>();
  const dbPath = (name: string) => join(dbDir, `${name}SQLite.db`);
  const get = (name: string) => {
    const db = open.get(name);
    if (!db) throw new Error(`No available connection for database ${name}`);
    return db;
  };
  type Call = { database: string; statement: string; values?: SQLInputValue[] };
  fs.mkdirSync(dbDir, { recursive: true });

  const sqlite = {
    async checkConnectionsConsistency() {
      for (const db of open.values()) db.close();
      open.clear();
      return { result: false };
    },
    async createConnection({ database }: { database: string }) {
      if (open.has(database)) throw new Error(`Connection ${database} already exists`);
      open.set(database, new DatabaseSync(dbPath(database)));
    },
    async open() {},
    async getUrl({ database }: { database: string }) {
      get(database);
      return { url: `file://${dbPath(database)}` };
    },
    async query({ database, statement, values = [] }: Call) {
      const rows = get(database)
        .prepare(statement)
        .all(...values);
      return json({ values: rows as SqlRow[] });
    },
    async run({ database, statement, values = [] }: Call) {
      get(database)
        .prepare(statement)
        .run(...values);
      return {};
    },
    async executeSet(options: {
      database: string;
      set: { statement: string; values: SQLInputValue[] }[];
    }) {
      const db = get(options.database);
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const { statement, values } of options.set) db.prepare(statement).run(...values);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      return {};
    },
    async closeConnection({ database }: { database: string }) {
      get(database).close();
      open.delete(database);
    },
  };

  type Place = { path: string; directory?: string };
  const at = ({ path, directory }: Place) =>
    directory ? join(dir, directory, path) : fileURLToPath(path);
  const info = (path: string) => {
    const stat = fs.statSync(path);
    return { size: stat.size, mtime: stat.mtimeMs, uri: `file://${path}`, type: "file" };
  };
  const found = <T>(task: () => T): T => {
    try {
      return task();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      throw Object.assign(new Error("File does not exist"), { code: "OS-PLUG-FILE-0008" });
    }
  };
  const filesystem = {
    async writeFile(options: Place & { data: string; recursive?: boolean }) {
      if (options.recursive) fs.mkdirSync(dirname(at(options)), { recursive: true });
      fs.writeFileSync(at(options), Buffer.from(options.data, "base64"));
      return { uri: at(options) };
    },
    async appendFile(options: Place & { data: string }) {
      fs.appendFileSync(at(options), Buffer.from(options.data, "base64"));
    },
    stat: async (options: Place) => found(() => info(at(options))),
    readdir: async (options: Place) =>
      found(() => ({
        files: fs
          .readdirSync(at(options))
          .map((name) => ({ name, ...info(join(at(options), name)) })),
      })),
    deleteFile: async (options: Place) => found(() => fs.rmSync(at(options))),
    async rename(o: { from: string; to: string; directory: string; toDirectory: string }) {
      fs.renameSync(
        at({ path: o.from, directory: o.directory }),
        at({ path: o.to, directory: o.toDirectory }),
      );
    },
  };

  const listeners = new Map<string, (event: object) => void>();
  const live = new Map<string, AbortController>();
  const stream = {
    async addListener(name: string, listener: (event: object) => void) {
      listeners.set(name, listener);
      return { remove: () => {} };
    },
    async startStream(o: {
      url: string;
      method: string;
      headers: Record<string, string>;
      body?: string;
      redirect: "follow" | "error";
    }) {
      const id = randomUUID();
      const controller = new AbortController();
      live.set(id, controller);
      const emit = (name: string, data: object) => {
        if (live.has(id)) listeners.get(name)?.({ id, ...data });
      };
      void (async () => {
        try {
          const response = await fetch(o.url, {
            method: o.method,
            headers: o.headers,
            body: o.body,
            redirect: o.redirect === "error" ? "manual" : "follow",
            signal: controller.signal,
          });
          if (o.redirect === "error" && response.status >= 300 && response.status < 400) {
            throw new Error("HTTP redirect rejected; use the final server URL");
          }
          emit("response", {
            status: response.status,
            headers: Object.fromEntries(response.headers),
          });
          const decoder = new TextDecoder();
          for await (const part of (response.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
            emit("chunk", { chunk: decoder.decode(part, { stream: true }) });
          }
          emit("end", {});
        } catch (error) {
          emit("error", { error: (error as Error).message });
        }
        live.delete(id);
      })();
      return { id };
    },
    async cancelStream({ id }: { id: string }) {
      live.get(id)?.abort();
      live.delete(id);
    },
  };

  const http = {
    async request(o: {
      url: string;
      method: string;
      headers: Record<string, string>;
      data?: string;
      dataType?: string;
    }) {
      const response = await fetch(o.url, {
        method: o.method,
        headers: o.headers,
        body: o.dataType === "file" ? Buffer.from(o.data ?? "", "base64") : o.data,
        redirect: "manual",
      });
      const bytes = Buffer.from(await response.arrayBuffer());
      const isJson = response.headers.get("content-type")?.includes("application/json");
      const data = isJson
        ? JSON.parse(bytes.toString())
        : response.ok
          ? (bytes.toString("base64").match(/.{1,76}/g) ?? []).join("\n")
          : bytes.toString();
      return json({ status: response.status, headers: Object.fromEntries(response.headers), data });
    },
  };

  const replies: ((event: Record<string, unknown>) => void)[] = [];
  const request = {
    async addListener(name: string, listener: (event: Record<string, unknown>) => void) {
      if (name === "reply") replies.push(listener);
      return { remove: async () => {} };
    },
    async stream(o: {
      id: string;
      url: string;
      method: string;
      headers: Record<string, string>;
      body?: string;
    }) {
      const controller = new AbortController();
      live.set(o.id, controller);
      const tell = (event: Record<string, unknown>) => {
        for (const listener of replies) listener({ id: o.id, ...event });
      };
      void (async () => {
        try {
          const response = await fetch(o.url, {
            method: o.method,
            headers: o.headers,
            body: o.body === undefined ? undefined : Buffer.from(o.body, "base64"),
            redirect: "manual",
            signal: controller.signal,
          });
          tell({
            type: "head",
            status: response.status,
            headers: Object.fromEntries(response.headers),
          });
          const reader = response.body?.getReader();
          for (let next = await reader?.read(); next && !next.done; next = await reader?.read()) {
            tell({ type: "chunk", bytes: Buffer.from(next.value).toString("base64") });
          }
          tell({ type: "end" });
        } catch (error) {
          tell({ type: "error", message: (error as Error).message });
        } finally {
          live.delete(o.id);
        }
      })();
    },
    async cancel({ id }: { id: string }) {
      live.get(id)?.abort();
      live.delete(id);
    },
  };

  const service: string[] = [];
  const foreground = {
    createNotificationChannel: async () => {},
    startForegroundService: async () => void service.push("start"),
    stopForegroundService: async () => void service.push("stop"),
  };
  const shown: string[] = [];
  const extras: unknown[] = [];
  const tapped: ((action: { notification: { extra?: unknown } }) => void)[] = [];
  const notifications = {
    allowed: false,
    tapped,
    async addListener(
      _event: string,
      listener: (action: { notification: { extra?: unknown } }) => void,
    ) {
      tapped.push(listener);
      return { remove: async () => void tapped.splice(tapped.indexOf(listener), 1) };
    },
    checkPermissions: async () => ({ display: notifications.allowed ? "granted" : "prompt" }),
    async requestPermissions() {
      notifications.allowed = true;
      return { display: "granted" };
    },
    createChannel: async () => {},
    async schedule(o: { notifications: { title: string; extra?: unknown }[] }) {
      extras.push(...o.notifications.map((n) => n.extra));
      shown.push(...o.notifications.map((n) => n.title));
      return { notifications: [] };
    },
  };

  const plugins = {
    sqlite,
    filesystem,
    stream,
    http,
    request,
    foreground,
    notifications,
    convertFileSrc: (uri: string) =>
      `data:application/octet-stream;base64,${fs.readFileSync(fileURLToPath(uri), "base64")}`,
  } as unknown as CapacitorPlugins;
  return { plugins, dbDir, live, service, shown, extras, tapped };
}
