import type { PlatformBridge } from "@thelazyinn/platform";
import type { Store } from "../db/store.js";
import { EngineError, toEngineError } from "../engine/errors.js";
import type { Events } from "../engine/events.js";
import {
  checkPack,
  isInSections,
  type PackSound,
  SOUND_SECTIONS,
  type SoundPack,
  type SoundSection,
  type SoundSource,
} from "./pack.js";

const AT_ONCE = 6;
const LONGEST_WAIT = 30_000;
export const SOUNDS_TASK = "sounds";

export type SoundsKept = {
  /** Whether everything from the sections that are on is on this device. */
  isWhole: boolean;
  isDownloading: boolean;
  /** Bytes of the sections that are on. */
  size: number;
  /** Bytes of all sounds on this device. */
  kept: number;
  sections: { id: SoundSection; count: number }[];
};

/** One download for everyone who asked. It ends early only when nobody waits for it any more. */
type Fetching = { work: Promise<Blob>; stop: AbortController; waiting: number };

const hex = (hash: ArrayBuffer) =>
  Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");

/** The sounds on this device. They come from the internet once, and never travel with stories. */
export class SoundShelf {
  private loading: Promise<SoundPack> | undefined;
  private kept: Promise<Set<string>> | undefined;
  private readonly fetching = new Map<string, Fetching>();
  private downloading: { stop: AbortController; done: Promise<void> } | undefined;

  constructor(
    private readonly store: Store,
    private readonly platform: PlatformBridge,
    private readonly events: Events,
    private readonly source: SoundSource | undefined,
  ) {}

  get isThere(): boolean {
    return this.source !== undefined;
  }

  pack(): Promise<SoundPack> {
    if (!this.source) throw new EngineError("NOT_FOUND", "This app has no sounds");
    this.loading ??= this.source
      .load()
      .then(checkPack)
      .catch((error) => {
        this.loading = undefined;
        throw error;
      });
    return this.loading;
  }

  /** The hashes the clean-up at the start has to leave alone. */
  async hashes(): Promise<Set<string>> {
    if (!this.source) return new Set();
    return new Set((await this.pack()).sounds.map(({ hash }) => hash));
  }

  private here(): Promise<Set<string>> {
    this.kept ??= Promise.all([this.hashes(), this.platform.files.list()])
      .then(([ours, files]) => new Set(files.flatMap(({ hash }) => (ours.has(hash) ? [hash] : []))))
      .catch((error) => {
        this.kept = undefined;
        throw error;
      });
    return this.kept;
  }

  async about(on: readonly SoundSection[]): Promise<SoundsKept | null> {
    if (!this.source) return null;
    const { sounds } = await this.pack();
    const here = await this.here();
    const bytes = (list: readonly PackSound[]) => list.reduce((sum, { size }) => sum + size, 0);
    const wanted = sounds.filter((sound) => isInSections(sound, on));
    return {
      isWhole: wanted.every(({ hash }) => here.has(hash)),
      isDownloading: this.downloading !== undefined,
      size: bytes(wanted),
      kept: bytes(sounds.filter(({ hash }) => here.has(hash))),
      sections: SOUND_SECTIONS.map((id) => ({
        id,
        count: sounds.filter(({ sections }) => sections.includes(id)).length,
      })),
    };
  }

  /** One sound, from this device or else from the internet. */
  file(sound: PackSound, signal?: AbortSignal): Promise<Blob> {
    const one = this.fetching.get(sound.hash) ?? this.fetch(sound);
    one.waiting += 1;
    return new Promise((resolve, reject) => {
      const leave = () => {
        reject(signal?.reason);
        one.waiting -= 1;
        if (one.waiting > 0) return;
        one.stop.abort();
        // Whoever asks from now on needs a new one.
        if (this.fetching.get(sound.hash) === one) this.fetching.delete(sound.hash);
      };
      if (signal?.aborted) return leave();
      signal?.addEventListener("abort", leave, { once: true });
      one.work.then(resolve, reject).finally(() => signal?.removeEventListener("abort", leave));
    });
  }

  private fetch(sound: PackSound): Fetching {
    const stop = new AbortController();
    const work = this.find(sound, stop.signal).finally(() => {
      if (this.fetching.get(sound.hash) === one) this.fetching.delete(sound.hash);
    });
    const one: Fetching = { work, stop, waiting: 0 };
    this.fetching.set(sound.hash, one);
    return one;
  }

  private async find(sound: PackSound, signal: AbortSignal): Promise<Blob> {
    const here = await this.here();
    if (here.has(sound.hash)) {
      const file = await this.platform.files.get(sound.hash);
      if (file) return file;
      here.delete(sound.hash);
    }
    const wait = AbortSignal.timeout(LONGEST_WAIT);
    const response = await this.platform.streamFetch({
      url: `${this.source?.address}/${sound.hash}.ogg`,
      method: "GET",
      bytes: true,
      signal: AbortSignal.any([signal, wait]),
    });
    if (!response.ok) {
      throw new EngineError("PROVIDER_ERROR", `The sounds answered with ${response.status}`);
    }
    const bytes = await response.arrayBuffer();
    if (hex(await crypto.subtle.digest("SHA-256", bytes)) !== sound.hash) {
      throw new EngineError("INVALID", "A sound arrived damaged, so it was not kept");
    }
    signal.throwIfAborted();
    const file = new Blob([bytes], { type: "audio/ogg" });
    await this.platform.files.put(file);
    here.add(sound.hash);
    return file;
  }

  /** Goes on with a download that was interrupted. Says nothing when all is here. */
  async resume(on: readonly SoundSection[]): Promise<void> {
    const about = await this.about(on);
    if (about && !about.isWhole) await this.download(on);
  }

  /** Brings every sound of these sections to this device. Goes on where it stopped before. */
  download(on: readonly SoundSection[]): Promise<void> {
    if (this.downloading) return this.downloading.done;
    const stop = new AbortController();
    const done = this.bring(on, stop.signal).finally(() => {
      this.downloading = undefined;
      this.events.changed("sounds");
    });
    this.downloading = { stop, done };
    this.events.changed("sounds");
    return done;
  }

  private async bring(on: readonly SoundSection[], signal: AbortSignal): Promise<void> {
    const here = await this.here();
    const { sounds } = await this.pack();
    const wanted = sounds.filter((sound) => isInSections(sound, on));
    const missing = wanted.filter(({ hash }) => !here.has(hash));
    const total = missing.reduce((sum, { size }) => sum + size, 0);
    let done = 0;
    let failed: EngineError | undefined;
    const tell = () => this.events.emit("progress", { taskId: SOUNDS_TASK, done, total });
    tell();
    const work = async () => {
      for (let next = missing.shift(); next; next = missing.shift()) {
        if (signal.aborted || failed) return;
        try {
          await this.file(next, signal);
          done += next.size;
          tell();
        } catch (error) {
          if (!signal.aborted) failed ??= toEngineError(error);
        }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
    if (failed) throw failed;
  }

  async stop(): Promise<void> {
    this.downloading?.stop.abort();
    await this.downloading?.done.catch(() => undefined);
  }

  /** Ends everything that is still arriving. */
  async close(): Promise<void> {
    await this.stop();
    const running = [...this.fetching.values()];
    for (const { stop } of running) stop.abort();
    await Promise.allSettled(running.map(({ work }) => work));
  }

  /** Takes all sounds off this device. */
  async remove(): Promise<void> {
    await this.close();
    const here = await this.here();
    const inStories = new Set(
      (
        await this.store.all<{ hash: string }>(
          "SELECT hash FROM files WHERE hash IN (SELECT value FROM json_each(?))",
          [JSON.stringify([...here])],
        )
      ).map(({ hash }) => hash),
    );
    try {
      for (const hash of here) if (!inStories.has(hash)) await this.platform.files.delete(hash);
    } finally {
      this.kept = undefined;
      this.events.changed("sounds");
    }
  }
}
