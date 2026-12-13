import {
  type BackupManifest,
  createBackup,
  createChat,
  deleteChat,
  type OpenResult,
  openStore,
  readBackup,
  restoreBackup,
  type StartupReport,
  Store,
  startupCleanup,
  systemClock,
} from "@thelazyinn/core";
import type { PlatformBridge } from "@thelazyinn/platform";

export type StorySummary = { id: string; title: string; messages: number; updatedAt: number };

export type InnState =
  | { kind: "opening" }
  | { kind: "inUse" }
  | { kind: "movedAway" }
  | { kind: "closed" }
  | { kind: "tooNew" }
  | { kind: "failed"; message: string }
  | { kind: "ready"; persistent: boolean; startup: StartupReport };

/**
 * The foundation the screens sit on: opens the database once, gives it up when another window
 * takes over, and offers the few actions the Phase 1.3 check needs.
 */
export class Inn {
  private store: Store | undefined;
  private listeners = new Set<(state: InnState) => void>();
  state: InnState = { kind: "opening" };

  constructor(readonly platform: PlatformBridge) {
    platform.db.onReleaseRequested(async () => {
      this.store = undefined;
      this.set({ kind: "movedAway" });
    });
    platform.db.onClosed(() => {
      if (this.state.kind === "ready") {
        this.store = undefined;
        this.set({ kind: "closed" });
      }
    });
  }

  subscribe(listener: (state: InnState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  private set(state: InnState) {
    this.state = state;
    for (const listener of this.listeners) listener(state);
  }

  async open(takeOver = false): Promise<void> {
    this.set({ kind: "opening" });
    let result: OpenResult;
    try {
      result = await openStore(this.platform.db, { takeOver });
    } catch (error) {
      this.set({ kind: "failed", message: describe(error) });
      return;
    }
    switch (result.status) {
      case "inUse":
        this.set({ kind: "inUse" });
        return;
      case "tooNew":
        this.set({ kind: "tooNew" });
        return;
      case "failed":
        this.set({ kind: "failed", message: result.message });
        return;
    }
    const store = new Store(this.platform.db);
    const startup = await startupCleanup(store, this.platform.files);
    this.store = store;
    this.set({ kind: "ready", persistent: result.persistent, startup });
  }

  private ready(): Store {
    if (!this.store) throw new Error("The inn isn't open in this window");
    return this.store;
  }

  async stories(): Promise<StorySummary[]> {
    const rows = await this.ready().all<StorySummary>(
      `SELECT c.id, c.title, c.lastActivityAt AS updatedAt,
              (SELECT count(*) FROM messages m WHERE m.chatId = c.id AND m.isDeleted = 0) AS messages
         FROM chats c ORDER BY c.lastActivityAt DESC`,
    );
    return rows;
  }

  async addSampleStory(): Promise<void> {
    const n = (await this.stories()).length + 1;
    await createChat(this.ready(), {
      title: `Test story ${n}`,
      participants: [
        { kind: "human", role: "player", name: "You" },
        { kind: "ai", role: "npc", name: "Innkeeper" },
      ],
      greetings: ["Welcome in. The fire's warm and the stew is nearly ready."],
    });
  }

  async deleteStory(id: string): Promise<void> {
    await deleteChat(this.ready(), id);
  }

  async backup(): Promise<{ manifest: BackupManifest; saved: string }> {
    this.ready();
    const result = await createBackup(this.platform.db, this.platform.files, {
      appVersion: __APP_VERSION__,
      clock: systemClock,
    });
    const saved = await this.platform.saveFile({
      name: result.name,
      content: new Blob([result.bytes as Uint8Array<ArrayBuffer>], { type: "application/zip" }),
    });
    return { manifest: result.manifest, saved };
  }

  async restore(): Promise<BackupManifest | undefined> {
    this.ready();
    const [file] = await this.platform.pickFiles({ accept: [".zip", "application/zip"] });
    if (!file) return undefined;
    const backup = await readBackup(new Uint8Array(await file.content.arrayBuffer()));
    await restoreBackup(this.platform.db, this.platform.files, backup);
    return backup.manifest;
  }
}

export function describe(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
