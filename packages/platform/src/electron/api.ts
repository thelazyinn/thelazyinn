import type { DesktopTitleBar, MenuCommand, StreamFetchRequest, UpdateProgress } from "../types.js";

/** One event of a streamed response sent from the main process to the window. */
export type DesktopFetchEvent =
  | { id: string; type: "head"; status: number; statusText: string; headers: [string, string][] }
  | { id: string; type: "chunk"; bytes: Uint8Array }
  | { id: string; type: "end" }
  | { id: string; type: "error"; error: { code?: string; name: string; message: string } };

export type DesktopFetchRequest = Omit<StreamFetchRequest, "signal"> & {
  id: string;
  kind: "stream" | "addon" | "storage";
} & Record<string, unknown>;

/**
 * What the desktop preload script puts on `window.lazyinnDesktop`. Every call is a named
 * request to the main process; the window never sees keys or the file system.
 */
export type DesktopApi = {
  titleBar?: DesktopTitleBar;
  invoke(channel: string, ...args: unknown[]): Promise<unknown>;
  onFetchEvent(listener: (event: DesktopFetchEvent) => void): void;
  onDbClosed(listener: () => void): void;
  /** Calls back with each story a clicked notification asked for, including ones from before. */
  onNotificationOpened(listener: (chatId: string) => void): void;
  onUpdateProgress?(listener: (progress: UpdateProgress) => void): () => void;
  onFullScreenChange?(listener: (fullScreen: boolean) => void): () => void;
  onMenuCommand?(listener: (command: MenuCommand) => void): () => void;
};

export const DESKTOP_CHANNELS = [
  "db",
  "files",
  "vault",
  "addonSecrets",
  "sync",
  "sync:driveAuth",
  "fetch:start",
  "fetch:abort",
  "keepRunning",
  "notify",
  "notifications",
  "saveFile",
  "freeSpace",
  "desktop:setCloseToTray",
  "desktop:checkForUpdate",
  "desktop:installUpdate",
  "desktop:quitAndInstall",
  "desktop:openExternal",
  "desktop:getFullScreen",
  "desktop:setTitleBarTheme",
] as const;
export type DesktopChannel = (typeof DESKTOP_CHANNELS)[number];
