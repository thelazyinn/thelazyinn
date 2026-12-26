import type { CapacitorHttp } from "@capacitor/core";
import type { Directory, FilesystemPlugin } from "@capacitor/filesystem";
import type { LocalNotificationsPlugin } from "@capacitor/local-notifications";
import type { CapacitorSQLitePlugin } from "@capacitor-community/sqlite";
import type {
  ForegroundServicePlugin,
  ServiceType,
} from "@capawesome-team/capacitor-android-foreground-service";
import type { StreamHttpPlugin } from "capacitor-stream-http";
import { DbHostCore } from "../db-host.js";
import { PlatformError } from "../errors.js";
import { createFileVault } from "../file-vault.js";
import { checkPlainHttp, originOf } from "../net.js";
import { createPkce, exchangeDriveCode } from "../oauth.js";
import { createPageBridge } from "../page-bridge.js";
import type { PermissionAnswer, PlatformBridge, UpdateProgress } from "../types.js";
import { pickFilesWithInput } from "../web/dom.js";
import { createCapacitorDbFiles } from "./database.js";
import {
  type ConvertFileSrc,
  createCapacitorFileStore,
  createCapacitorPrivateFiles,
  DATA,
  IOS_DATA,
  writeInPieces,
} from "./files.js";
import {
  createAddonSend,
  createBytesSend,
  createStorageSend,
  createStreamSend,
  type InnRequestPlugin,
} from "./net.js";

export { createCapacitorDbFiles, type InnRequestPlugin };

/** The part of `@capawesome/capacitor-haptics` the app uses. */
type Tap = { type: "TICK" | "CLICK"; scale: number; delay: number };

export type HapticsPlugin = {
  playAndroidComposition(options: { primitives: Tap[] }): Promise<void>;
  /** The iPhone's way. `time` is in milliseconds from the start. */
  playPattern?(options: {
    events: { type: "TRANSIENT"; time: number; intensity: number; sharpness: number }[];
  }): Promise<void>;
};

/** How long a pulse would run the motor picks how strong its tap is. */
function tapsFor(pattern: readonly number[]): Tap[] {
  return pattern.flatMap((on, index): Tap[] => {
    if (index % 2 === 1) return [];
    const delay = pattern[index - 1] ?? 0;
    return on >= 10
      ? [{ type: "CLICK", scale: Math.min(1, 0.55 + (on - 10) * 0.08), delay }]
      : [{ type: "TICK", scale: Math.min(1, 0.25 + on * 0.08), delay }];
  });
}

function eventsFor(pattern: readonly number[]) {
  let time = 0;
  return tapsFor(pattern).map(({ type, scale }, index) => {
    const event = {
      type: "TRANSIENT" as const,
      time,
      intensity: scale,
      sharpness: type === "TICK" ? 0.7 : 0.4,
    };
    time += (pattern[index * 2] ?? 0) + (pattern[index * 2 + 1] ?? 0);
    return event;
  });
}

/** Keeps the iPhone app going for a while after the person leaves it during a reply. */
export type InnReplyPlugin = { begin(): Promise<void>; end(): Promise<void> };

export type InnDisplayPlugin = {
  /** 0 leaves it to Android again. */
  setFrameRate(options: { rate: number }): Promise<void>;
};

export type InnUpdaterPlugin = {
  installApk(options: {
    url: string;
    fileName: string;
    sha256?: string;
    checksumUrl?: string;
  }): Promise<{ status: "installing" | "permission-requested" }>;
  addListener(
    event: "progress",
    listener: (progress: UpdateProgress) => void,
  ): Promise<{ remove: () => Promise<void> }>;
};

export type CapacitorPlugins = {
  sqlite: CapacitorSQLitePlugin;
  filesystem: FilesystemPlugin;
  stream: StreamHttpPlugin;
  http: typeof CapacitorHttp;
  foreground: ForegroundServicePlugin;
  notifications: LocalNotificationsPlugin;
  updater?: InnUpdaterPlugin;
  request?: InnRequestPlugin;
  haptics?: HapticsPlugin;
  display?: InnDisplayPlugin;
  reply?: InnReplyPlugin;
  convertFileSrc: ConvertFileSrc;
};

/** The drawable in `apps/inn/android/app/src/main/res/drawable`. */
const ICON = "ic_stat_inn";
const WORKING = { id: "working", name: "Writing replies", importance: 2 };
const REPLIES = { id: "replies", name: "Finished replies", importance: 3 as const };
/** Android's FOREGROUND_SERVICE_TYPE_DATA_SYNC, which the plugin's own list leaves out. */
const DATA_SYNC = 1 as ServiceType;

/** The phone bridge: the shared rules from this package over ready-made Capacitor plugins. */
export function createCapacitorPlatform(
  plugins: CapacitorPlugins,
  phone: "android" | "ios" = "android",
): PlatformBridge {
  const isIos = phone === "ios";
  const data = isIos ? IOS_DATA : DATA;
  const { filesystem, foreground, notifications, convertFileSrc } = plugins;
  const host = new DbHostCore(createCapacitorDbFiles(plugins.sqlite, filesystem));
  const vault = createFileVault(createCapacitorPrivateFiles(filesystem, convertFileSrc, data));
  const storageSend = createStorageSend(plugins.request);
  // The page's own events don't come while a VPN is on.
  for (const name of ["online", "offline"] as const) {
    void plugins.request?.addListener?.(name, () => window.dispatchEvent(new Event(name)));
  }
  let keeping = 0;
  // A page that crashed during a reply never said it was done.
  if (isIos) void plugins.reply?.end();
  let lastNote = 1;

  async function permission(ask: boolean): Promise<PermissionAnswer> {
    const { display } = ask
      ? await notifications.requestPermissions()
      : await notifications.checkPermissions();
    return display === "granted" || display === "denied" ? display : "unknown";
  }

  return {
    target: "capacitor",
    phone,
    db: {
      async open() {
        await host.open();
        return { persistent: true };
      },
      onReleaseRequested: () => () => {},
      onClosed: () => () => {},
      query: (db, sql, params) => host.query(db, sql, params),
      batch: (db, statements, options) => host.batch(db, statements, options),
      createWork: (from) => host.createWork(from),
      promoteWork: (reason) => host.promoteWork(reason),
      discardWork: () => host.discardWork(),
      listSafetyCopies: () => host.listSafetyCopies(),
      restoreSafetyCopy: (id) => host.restoreSafetyCopy(id),
      deleteSafetyCopy: (id) => host.deleteSafetyCopy(id),
    },
    files: createCapacitorFileStore(filesystem, convertFileSrc, data),
    ...createPageBridge(vault, {
      stream: createStreamSend(plugins.stream),
      // Capacitor's own requests on iOS keep a copy on disk and turn error texts into base64.
      addon: isIos ? storageSend : createAddonSend(plugins.http),
      bytes: createBytesSend(plugins.request, createAddonSend(plugins.http)),
      storage: storageSend,
    }),
    async driveAuth(request) {
      const plugin = plugins.request;
      if (!plugin?.openBrowser || !plugin?.addListener) {
        throw new PlatformError(
          "STORAGE_UNAVAILABLE",
          "This build can't open Google Drive sign-in",
        );
      }
      const helperOrigin = originOf(request.helperUrl);
      const apiOrigin = originOf(request.apiOrigin);
      checkPlainHttp(helperOrigin);
      checkPlainHttp(apiOrigin);
      const { state, verifier, challenge } = await createPkce();
      const startUrl = new URL(`${helperOrigin}/api/drive/start`);
      startUrl.searchParams.set("mode", "android");
      startUrl.searchParams.set("state", state);
      startUrl.searchParams.set("code_challenge", challenge);
      const code = await new Promise<string>((resolve, reject) => {
        let handle: { remove: () => Promise<void> } | undefined;
        let settled = false;
        const done = (fn: () => void) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          void handle?.remove();
          fn();
        };
        const timer = setTimeout(
          () =>
            done(() =>
              reject(new PlatformError("NETWORK_ERROR", "Google Drive sign-in timed out")),
            ),
          5 * 60 * 1000,
        );
        void plugin
          .addListener?.("redirect", ({ url }) => {
            try {
              const parsed = new URL(url);
              if (parsed.searchParams.get("state") !== state) return;
              const gotError = parsed.searchParams.get("error");
              const gotCode = parsed.searchParams.get("code");
              if (gotError || !gotCode) {
                done(() =>
                  reject(
                    new PlatformError(
                      "NETWORK_ERROR",
                      gotError === "access_denied"
                        ? "Google Drive sign-in was cancelled"
                        : "Google Drive sign-in didn't return a code",
                    ),
                  ),
                );
                return;
              }
              done(() => resolve(gotCode));
            } catch {
              // Ignore unrelated intents.
            }
          })
          .then((h) => {
            handle = h;
            return plugin.openBrowser?.({ url: startUrl.href });
          })
          .catch((error: unknown) =>
            done(() =>
              reject(
                error instanceof PlatformError
                  ? error
                  : new PlatformError("NETWORK_ERROR", (error as Error).message, { cause: error }),
              ),
            ),
          );
      });
      const saved = await exchangeDriveCode({
        helperUrl: helperOrigin,
        apiOrigin,
        code,
        verifier,
        send: (url, init) => storageSend(url, { ...init, redirect: "error" }),
      });
      await vault.saveSecret(request.connectionId, saved);
    },
    async keepRunning() {
      keeping += 1;
      if (keeping === 1 && isIos) await plugins.reply?.begin();
      else if (keeping === 1) {
        await foreground.createNotificationChannel(WORKING);
        await foreground.startForegroundService({
          id: 1,
          title: "Writing a reply",
          body: "",
          smallIcon: ICON,
          notificationChannelId: WORKING.id,
          serviceType: DATA_SYNC,
          silent: true,
        });
      }
      let held = true;
      return async () => {
        if (!held) return;
        held = false;
        keeping -= 1;
        if (keeping === 0)
          await (isIos ? plugins.reply?.end() : foreground.stopForegroundService());
      };
    },
    onNotificationOpened(listener) {
      const handle = notifications.addListener("localNotificationActionPerformed", (action) => {
        const chatId = (action.notification.extra as { chatId?: unknown } | undefined)?.chatId;
        if (typeof chatId === "string") listener(chatId);
      });
      return () => void handle.then((h) => h.remove());
    },
    async notify({ title, body, chatId }) {
      if ((await permission(false)) !== "granted") return;
      if (!isIos) await notifications.createChannel(REPLIES);
      lastNote += 1;
      await notifications.schedule({
        notifications: [
          {
            id: lastNote,
            title,
            body: body ?? "",
            ...(!isIos && { smallIcon: ICON, channelId: REPLIES.id }),
            extra: chatId ? { chatId } : undefined,
          },
        ],
      });
    },
    notifications: (options) => permission(options?.ask ?? false),
    pickFiles: (options) => pickFilesWithInput(options),
    /**
     * Android lets an app add files to Documents without asking. An iPhone app has a Documents
     * folder of its own, which the Files app shows under the app's name.
     */
    async saveFile({ name, content }) {
      const bytes = new Uint8Array(await content.arrayBuffer());
      const path = isIos ? name : `The Lazy Inn/${name}`;
      await writeInPieces(filesystem, path, "DOCUMENTS" as Directory, bytes);
      return "saved";
    },
    freeSpace: async () => undefined,
    ...(plugins.haptics && {
      haptics: {
        async play(pattern) {
          if (isIos) await plugins.haptics?.playPattern?.({ events: eventsFor(pattern) });
          else await plugins.haptics?.playAndroidComposition({ primitives: tapsFor(pattern) });
        },
      },
    }),
    ...(plugins.display && {
      limitFrameRate: async (rate) => plugins.display?.setFrameRate({ rate: rate ?? 0 }),
    }),
    ...(plugins.updater && {
      android: {
        async installApk(options) {
          const result = await plugins.updater?.installApk(options);
          return result?.status ?? "installing";
        },
        onUpdateProgress(listener) {
          const handle = plugins.updater?.addListener("progress", listener);
          return () => void handle?.then((h) => h.remove());
        },
      },
    }),
  };
}
