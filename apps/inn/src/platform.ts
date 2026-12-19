import { Capacitor, CapacitorHttp, registerPlugin } from "@capacitor/core";
import type { PlatformBridge } from "@thelazyinn/platform";
import { type CapacitorPlugins, createCapacitorPlatform } from "@thelazyinn/platform/capacitor";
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
  if (Capacitor.isNativePlatform()) {
    // By name, so the plugins' own web versions stay out of every build.
    return createCapacitorPlatform({
      sqlite: registerPlugin<CapacitorPlugins["sqlite"]>("CapacitorSQLite"),
      filesystem: registerPlugin<CapacitorPlugins["filesystem"]>("Filesystem"),
      stream: registerPlugin<CapacitorPlugins["stream"]>("StreamHttp"),
      foreground: registerPlugin<CapacitorPlugins["foreground"]>("ForegroundService"),
      notifications: registerPlugin<CapacitorPlugins["notifications"]>("LocalNotifications"),
      updater: registerPlugin<NonNullable<CapacitorPlugins["updater"]>>("InnUpdater"),
      request: registerPlugin<NonNullable<CapacitorPlugins["request"]>>("InnRequest"),
      haptics: registerPlugin<NonNullable<CapacitorPlugins["haptics"]>>("Haptics"),
      http: CapacitorHttp,
      convertFileSrc: (uri) => Capacitor.convertFileSrc(uri),
    });
  }
  return createWebPlatform({
    createDbWorker: () =>
      new Worker(new URL("./db-worker.ts", import.meta.url), { type: "module", name: "database" }),
  });
}
