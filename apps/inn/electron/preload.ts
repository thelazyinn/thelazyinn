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
]);

const api: DesktopApi = {
  invoke(channel, ...args) {
    if (!allowed.has(channel)) return Promise.reject(new Error(`Unknown request: ${channel}`));
    return ipcRenderer.invoke(channel, ...args);
  },
  onFetchEvent(listener) {
    ipcRenderer.on("fetch:event", (_event, data: DesktopFetchEvent) => listener(data));
  },
  onDbClosed(listener) {
    ipcRenderer.on("db:closed", () => listener());
  },
};

contextBridge.exposeInMainWorld("lazyinnDesktop", api);
