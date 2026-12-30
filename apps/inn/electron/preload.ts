import type { MenuCommand, UpdateProgress } from "@thelazyinn/platform";
import type { DesktopApi, DesktopFetchEvent } from "@thelazyinn/platform/electron";
import { contextBridge, ipcRenderer } from "electron";
import { titleBarKind } from "./window.js";

const allowed = new Set([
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
]);

const opened: string[] = [];
let openedListener: ((chatId: string) => void) | undefined;
ipcRenderer.on("notification:opened", (_event, chatId: string) => {
  if (openedListener) openedListener(chatId);
  else opened.push(chatId);
});

const commands: MenuCommand[] = [];
let commandListener: ((command: MenuCommand) => void) | undefined;
ipcRenderer.on("menu:command", (_event, command: MenuCommand) => {
  if (commandListener) commandListener(command);
  else commands.push(command);
});

const api: DesktopApi = {
  titleBar: titleBarKind(process.platform),
  invoke(channel, ...args) {
    if (!allowed.has(channel)) return Promise.reject(new Error(`Unknown request: ${channel}`));
    return ipcRenderer.invoke(channel, ...args);
  },
  onFetchEvent(listener) {
    ipcRenderer.on("fetch:event", (_event, data: DesktopFetchEvent) => listener(data));
  },
  onNotificationOpened(listener) {
    openedListener = listener;
    for (const chatId of opened.splice(0)) listener(chatId);
  },
  onDbClosed(listener) {
    ipcRenderer.on("db:closed", () => listener());
  },
  onUpdateProgress(listener) {
    const handler = (_event: unknown, progress: UpdateProgress) => listener(progress);
    ipcRenderer.on("update:progress", handler);
    return () => ipcRenderer.removeListener("update:progress", handler);
  },
  onFullScreenChange(listener) {
    const handler = (_event: unknown, fullScreen: boolean) => listener(fullScreen);
    ipcRenderer.on("window:fullscreen", handler);
    return () => ipcRenderer.removeListener("window:fullscreen", handler);
  },
  onMenuCommand(listener) {
    commandListener = listener;
    for (const command of commands.splice(0)) listener(command);
    return () => {
      commandListener = undefined;
    };
  },
};

contextBridge.exposeInMainWorld("lazyinnDesktop", api);
