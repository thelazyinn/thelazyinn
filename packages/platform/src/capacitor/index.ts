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
import { createFileVault } from "../file-vault.js";
import { createPageBridge } from "../page-bridge.js";
import type { PermissionAnswer, PlatformBridge, UpdateProgress } from "../types.js";
import { pickFilesWithInput } from "../web/dom.js";
import { createCapacitorDbFiles } from "./database.js";
import {
  type ConvertFileSrc,
  createCapacitorFileStore,
  createCapacitorPrivateFiles,
  writeInPieces,
} from "./files.js";
import {
  createAddonSend,
  createStorageSend,
  createStreamSend,
  type InnRequestPlugin,
} from "./net.js";

export { createCapacitorDbFiles, type InnRequestPlugin };

/** The part of `@capawesome/capacitor-haptics` the app uses. */
type Tap = { type: "TICK" | "CLICK"; scale: number; delay: number };

export type HapticsPlugin = {
  playAndroidComposition(options: { primitives: Tap[] }): Promise<void>;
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
  convertFileSrc: ConvertFileSrc;
};

/** The drawable in `apps/inn/android/app/src/main/res/drawable`. */
const ICON = "ic_stat_inn";
const WORKING = { id: "working", name: "Writing replies", importance: 2 };
const REPLIES = { id: "replies", name: "Finished replies", importance: 3 as const };
/** Android's FOREGROUND_SERVICE_TYPE_DATA_SYNC, which the plugin's own list leaves out. */
const DATA_SYNC = 1 as ServiceType;

/** The Android bridge: the shared rules from this package over ready-made Capacitor plugins. */
export function createCapacitorPlatform(plugins: CapacitorPlugins): PlatformBridge {
  const { filesystem, foreground, notifications, convertFileSrc } = plugins;
  const host = new DbHostCore(createCapacitorDbFiles(plugins.sqlite, filesystem));
  let keeping = 0;
  let lastNote = 1;

  async function permission(ask: boolean): Promise<PermissionAnswer> {
    const { display } = ask
      ? await notifications.requestPermissions()
      : await notifications.checkPermissions();
    return display === "granted" || display === "denied" ? display : "unknown";
  }

  return {
    target: "capacitor",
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
    files: createCapacitorFileStore(filesystem, convertFileSrc),
    ...createPageBridge(createFileVault(createCapacitorPrivateFiles(filesystem, convertFileSrc)), {
      stream: createStreamSend(plugins.stream),
      addon: createAddonSend(plugins.http),
      bytes: createAddonSend(plugins.http),
      storage: createStorageSend(plugins.request),
    }),
    async keepRunning() {
      keeping += 1;
      if (keeping === 1) {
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
        if (keeping === 0) await foreground.stopForegroundService();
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
      await notifications.createChannel(REPLIES);
      lastNote += 1;
      await notifications.schedule({
        notifications: [
          {
            id: lastNote,
            title,
            body: body ?? "",
            smallIcon: ICON,
            channelId: REPLIES.id,
            extra: chatId ? { chatId } : undefined,
          },
        ],
      });
    },
    notifications: (options) => permission(options?.ask ?? false),
    pickFiles: (options) => pickFilesWithInput(options),
    /** Android lets an app add files to Documents without asking. */
    async saveFile({ name, content }) {
      const bytes = new Uint8Array(await content.arrayBuffer());
      await writeInPieces(filesystem, `The Lazy Inn/${name}`, "DOCUMENTS" as Directory, bytes);
      return "saved";
    },
    freeSpace: async () => undefined,
    ...(plugins.haptics && {
      haptics: {
        play: (pattern) =>
          plugins.haptics?.playAndroidComposition({ primitives: tapsFor(pattern) }) ??
          Promise.resolve(),
      },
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
