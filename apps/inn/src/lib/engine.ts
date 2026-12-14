import {
  createEngine,
  type Engine,
  EngineError,
  type EngineEvents,
  type EngineRequests,
  frameSandbox,
} from "@thelazyinn/core";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { choosePlatform } from "../platform";
import { BUNDLED_ADDONS } from "./addons";

export const platform = choosePlatform();
export const engine: Engine = createEngine({
  platform,
  appVersion: __APP_VERSION__,
  bundledAddons: BUNDLED_ADDONS,
  // Addons stay off on Android until the attack tests have passed there.
  ...(platform.target !== "capacitor" && { sandbox: frameSandbox }),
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

/** An address for a stored picture. It stays valid until the app closes. */
export function pictureUrl(hash: string): Promise<string> {
  let url = urls.get(hash);
  if (!url) {
    url = engine.request("files.get", { hash }).then((file) => URL.createObjectURL(file));
    url.catch(() => urls.delete(hash));
    urls.set(hash, url);
  }
  return url;
}

export function usePicture(hash: string | null | undefined): string | undefined {
  const [loaded, setLoaded] = useState<{ hash: string; url: string }>();
  useEffect(() => {
    if (!hash) return;
    let wanted = true;
    pictureUrl(hash).then(
      (url) => wanted && setLoaded({ hash, url }),
      () => undefined,
    );
    return () => {
      wanted = false;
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
