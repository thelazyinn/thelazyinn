import type { DesktopApi, DesktopFetchEvent } from "@thelazyinn/platform/electron";
import { contextBridge, ipcRenderer } from "electron";

const allowed = new Set([
  "db",
  "files",
  "vault",
  "addonSecrets",
  "fetch:start",
  "fetch:abort",
  "keepRunning",
  "notify",
  "notifications",
  "saveFile",
  "freeSpace",
  "desktop:setCloseToTray",
  "desktop:checkForUpdate",
  "desktop:openExternal",
]);

const opened: string[] = [];
let openedListener: ((chatId: string) => void) | undefined;
ipcRenderer.on("notification:opened", (_event, chatId: string) => {
  if (openedListener) openedListener(chatId);
  else opened.push(chatId);
});

const api: DesktopApi = {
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
};

contextBridge.exposeInMainWorld("lazyinnDesktop", api);
