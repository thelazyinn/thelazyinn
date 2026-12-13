import { createChannelPlatform } from "../channel.js";
import type { DesktopApi, DesktopFetchEvent } from "../electron/api.js";
import type { PlatformBridge } from "../types.js";

/**
 * The native `LazyInn` plugin as Capacitor exposes it. One method carries every channel, so the
 * Android code checks the same names as the desktop main process. Bytes cross as base64.
 */
export type InnPlugin = {
  call(options: { channel: string; args: unknown[] }): Promise<{ value?: unknown }>;
  addListener(
    event: "fetch" | "dbClosed",
    listener: (data: Record<string, unknown>) => void,
  ): Promise<unknown>;
};

const BYTES = "$bytes";

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i);
  return out;
}

/** Turns byte arrays into `{ $bytes: base64 }` so they survive the JSON bridge. */
export function encodeForBridge(value: unknown): unknown {
  if (value instanceof Uint8Array) return { [BYTES]: toBase64(value) };
  if (Array.isArray(value)) return value.map(encodeForBridge);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) if (v !== undefined) out[k] = encodeForBridge(v);
    return out;
  }
  return value;
}

export function decodeFromBridge(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(decodeFromBridge);
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record);
    if (keys.length === 1 && keys[0] === BYTES && typeof record[BYTES] === "string") {
      return fromBase64(record[BYTES]);
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(record)) out[k] = decodeFromBridge(v);
    return out;
  }
  return value;
}

/** Adapts the plugin to the channel interface the desktop bridge already speaks. */
export function capacitorApi(plugin: InnPlugin): DesktopApi {
  return {
    async invoke(channel, ...args) {
      const result = await plugin.call({ channel, args: encodeForBridge(args) as unknown[] });
      return decodeFromBridge(result.value);
    },
    onFetchEvent(listener) {
      void plugin.addListener("fetch", (data) => {
        listener(decodeFromBridge(data) as DesktopFetchEvent);
      });
    },
    onDbClosed(listener) {
      void plugin.addListener("dbClosed", () => listener());
    },
  };
}

/** The Android bridge: the database, keys and requests live in native code. */
export function createCapacitorPlatform(plugin: InnPlugin): PlatformBridge {
  const api = capacitorApi(plugin);
  // A new page means the old one is gone: native code cancels its replies and lets the phone sleep.
  void api.invoke("pageStarted");
  return createChannelPlatform(api, {
    target: "capacitor",
    localNetwork: async (url, options) =>
      (await api.invoke("localNetwork", url, options ?? {})) as Awaited<
        ReturnType<PlatformBridge["localNetwork"]>
      >,
  });
}
