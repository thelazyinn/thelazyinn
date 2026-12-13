import type { PlatformBridge } from "@thelazyinn/platform";
import { createDesktopPlatform, type DesktopApi } from "@thelazyinn/platform/electron";
import { createWebPlatform } from "@thelazyinn/platform/web";

declare global {
  interface Window {
    lazyinnDesktop?: DesktopApi;
    Capacitor?: { isNativePlatform(): boolean };
  }
}

export function isWebBuild(): boolean {
  return !window.lazyinnDesktop && !window.Capacitor?.isNativePlatform();
}

/** Picks the device layer for where the app is running. */
export function choosePlatform(): PlatformBridge {
  if (window.lazyinnDesktop) return createDesktopPlatform(window.lazyinnDesktop);
  return createWebPlatform({
    createDbWorker: () =>
      new Worker(new URL("./db-worker.ts", import.meta.url), { type: "module", name: "database" }),
  });
}
