import {
  createEngine,
  type Engine,
  EngineError,
  type EngineEvents,
  type EngineRequests,
  frameSandbox,
  type PatternWorker,
  type SoundPack,
} from "@thelazyinn/core";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { choosePlatform } from "../platform";
import { BUNDLED_ADDONS } from "./addons";

export const platform = choosePlatform();
export const engine: Engine = createEngine({
  platform,
  appVersion: __APP_VERSION__,
  bundledAddons: BUNDLED_ADDONS,
  sandbox: frameSandbox,
  patternWorker: () =>
    new Worker(new URL("../lore-worker.ts", import.meta.url), { type: "module" }) as PatternWorker,
  modelDatabase: "https://models.dev/experimental/v2.0",
  sounds: {
    address: localStorage.getItem("inn.sounds") ?? "https://sounds.thelazyinn.app",
    load: async () => (await import("./sounds-pack-1.json")).default as SoundPack,
  },
  // `inn.relay` in local storage points a built app at another relay, as the tests do.
  syncRelay: localStorage.getItem("inn.relay") ?? __RELAY__,
  syncDrive: {
    helperUrl: localStorage.getItem("inn.site") ?? __SITE__,
    apiBase: localStorage.getItem("inn.driveApi") ?? undefined,
  },
});
// For trying things in the console while developing. Not in the built app.
if (import.meta.env.DEV) Object.assign(window, { ask: engine.request });

export type RequestName = keyof EngineRequests;
export type RequestInput<K extends RequestName> = Parameters<EngineRequests[K]>[0];
export type RequestResult<K extends RequestName> = Awaited<ReturnType<EngineRequests[K]>>;
type Changed = EngineEvents["changed"]["what"];

/** Asks the engine to do something. Fails with an `EngineError`; show it with `describeError`. */
export const ask: Engine["request"] = engine.request;

/** Listens to an engine event while the component is on screen. */
export function useEngineEvent<K extends keyof EngineEvents>(
  name: K,
  listener: (data: EngineEvents[K]) => void,
): void {
  const latest = useRef(listener);
  latest.current = listener;
  useEffect(() => engine.on(name, (data) => latest.current(data)), [name]);
}

export type Query<T> = {
  data: T | undefined;
  error: EngineError | undefined;
  isLoading: boolean;
  reload: () => Promise<void>;
};

/**
 * Reads from the engine, and again whenever one of `watch` changes. Pass `null` as the input to
 * wait. Old data stays visible while newer data loads, but never data for another input.
 */
export function useQuery<K extends RequestName>(
  name: K,
  input: RequestInput<K> | null,
  watch: readonly Changed[] = [],
): Query<RequestResult<K>> {
  const key = input === null ? null : `${name}:${JSON.stringify(input ?? null)}`;
  const [state, setState] = useState<{
    key: string | null;
    data?: RequestResult<K>;
    error?: EngineError;
  }>({ key: null });
  const run = useRef(0);
  const latest = useRef(input);
  latest.current = input;

  const reload = useCallback(async () => {
    if (key === null) return;
    run.current += 1;
    const mine = run.current;
    try {
      const request = engine.request as (name: string, input: unknown) => Promise<unknown>;
      const data = (await request(name, latest.current)) as RequestResult<K>;
      if (mine === run.current) setState({ key, data });
    } catch (error) {
      if (mine === run.current) setState({ key, error: toError(error) });
    }
  }, [key, name]);

  useEffect(() => {
    void reload();
    return () => {
      run.current += 1;
    };
  }, [reload]);
  useEngineEvent("changed", ({ what }) => {
    if (watch.includes(what)) void reload();
  });

  const mine = state.key === key;
  return {
    data: mine ? state.data : undefined,
    error: mine ? state.error : undefined,
    isLoading: key !== null && !mine,
    reload,
  };
}

export const toError = (error: unknown): EngineError =>
  error instanceof EngineError
    ? error
    : new EngineError("INTERNAL", error instanceof Error ? error.message : String(error));

const urls = new Map<string, Promise<string>>();
const readyUrls = new Map<string, Set<(url: string) => void>>();

/** An address for a stored picture. It stays valid until the app closes. */
export function pictureUrl(hash: string): Promise<string> {
  let url = urls.get(hash);
  if (!url) {
    url = engine.request("files.get", { hash }).then((file) => {
      const objectUrl = URL.createObjectURL(file);
      for (const notify of readyUrls.get(hash) ?? []) notify(objectUrl);
      return objectUrl;
    });
    url.catch(() => urls.delete(hash));
    urls.set(hash, url);
  }
  return url;
}

export function usePicture(hash: string | null | undefined): string | undefined {
  const [loaded, setLoaded] = useState<{ hash: string; url: string }>();
  // A picture that hadn't synced yet is asked for again when pictures arrive.
  useEngineEvent("changed", ({ what }) => {
    if (what !== "pictures" || !hash || loaded?.hash === hash) return;
    // Still not here is nothing new: the first try reported it.
    pictureUrl(hash).then(
      (url) => setLoaded({ hash, url }),
      () => undefined,
    );
  });
  useEffect(() => {
    if (!hash) return;
    let wanted = true;
    const onUrl = (url: string) => wanted && setLoaded({ hash, url });
    let listeners = readyUrls.get(hash);
    if (!listeners) {
      listeners = new Set();
      readyUrls.set(hash, listeners);
    }
    listeners.add(onUrl);
    pictureUrl(hash).then(onUrl, (error) => {
      if (wanted) console.error("Couldn't load picture", hash, error);
    });
    return () => {
      wanted = false;
      listeners.delete(onUrl);
      if (listeners.size === 0) readyUrls.delete(hash);
    };
  }, [hash]);
  return loaded && loaded.hash === hash ? loaded.url : undefined;
}

const wide = window.matchMedia("(min-width: 768px)");
/** True on desktop-sized windows, where lists and stories sit side by side. */
export function useIsWide(): boolean {
  return useSyncExternalStore(
    (listener) => {
      wide.addEventListener("change", listener);
      return () => wide.removeEventListener("change", listener);
    },
    () => wide.matches,
  );
}
