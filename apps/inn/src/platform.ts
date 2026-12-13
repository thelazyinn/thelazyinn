import { Capacitor, registerPlugin } from "@capacitor/core";
import type { PlatformBridge } from "@thelazyinn/platform";
import { createCapacitorPlatform, type InnPlugin } from "@thelazyinn/platform/capacitor";
import { createDesktopPlatform, type DesktopApi } from "@thelazyinn/platform/electron";
import { createWebPlatform } from "@thelazyinn/platform/web";

declare global {
  interface Window {
    lazyinnDesktop?: DesktopApi;
  }
}

export function isWebBuild(): boolean {
  return !window.lazyinnDesktop && !Capacitor.isNativePlatform();
}

/** Picks the device layer for where the app is running. */
export function choosePlatform(): PlatformBridge {
  if (window.lazyinnDesktop) return createDesktopPlatform(window.lazyinnDesktop);
  if (Capacitor.isNativePlatform())
    return createCapacitorPlatform(registerPlugin<InnPlugin>("LazyInn"));
  return createWebPlatform({
    createDbWorker: () =>
      new Worker(new URL("./db-worker.ts", import.meta.url), { type: "module", name: "database" }),
  });
}
