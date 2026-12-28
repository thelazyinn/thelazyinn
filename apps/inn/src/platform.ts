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

export const isIosApp = (): boolean => Capacitor.getPlatform() === "ios";
export const isAndroidApp = (): boolean => Capacitor.getPlatform() === "android";

/** Picks the device layer for where the app is running. */
export function choosePlatform(): PlatformBridge {
  if (window.lazyinnDesktop) return createDesktopPlatform(window.lazyinnDesktop);
  if (Capacitor.isNativePlatform()) {
    // By name, so the plugins' own web versions stay out of every build.
    const isIos = Capacitor.getPlatform() === "ios";
    return createCapacitorPlatform(
      {
        sqlite: registerPlugin<CapacitorPlugins["sqlite"]>("CapacitorSQLite"),
        filesystem: registerPlugin<CapacitorPlugins["filesystem"]>("Filesystem"),
        stream: registerPlugin<CapacitorPlugins["stream"]>("StreamHttp"),
        foreground: registerPlugin<CapacitorPlugins["foreground"]>("ForegroundService"),
        notifications: registerPlugin<CapacitorPlugins["notifications"]>("LocalNotifications"),
        request: registerPlugin<NonNullable<CapacitorPlugins["request"]>>("InnRequest"),
        haptics: registerPlugin<NonNullable<CapacitorPlugins["haptics"]>>("Haptics"),
        ...(isIos
          ? { reply: registerPlugin<NonNullable<CapacitorPlugins["reply"]>>("InnReply") }
          : {
              updater: registerPlugin<NonNullable<CapacitorPlugins["updater"]>>("InnUpdater"),
              display: registerPlugin<NonNullable<CapacitorPlugins["display"]>>("InnDisplay"),
            }),
        http: CapacitorHttp,
        convertFileSrc: (uri) => Capacitor.convertFileSrc(uri),
      },
      isIos ? "ios" : "android",
    );
  }
  return createWebPlatform({
    createDbWorker: () =>
      new Worker(new URL("./db-worker.ts", import.meta.url), { type: "module", name: "database" }),
  });
}
