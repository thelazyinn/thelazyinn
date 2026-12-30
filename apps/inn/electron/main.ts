import { writeFile } from "node:fs/promises";
import { basename, dirname, join, normalize, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  freeSpaceAt,
  nodeAddonFetch,
  nodeDriveAuth,
  nodeFileStore,
  nodeStorageFetch,
  nodeStreamFetch,
  nodeVault,
} from "@thelazyinn/node-host";
import type {
  DesktopTitleBarTheme,
  DriveAuthRequest,
  MenuCommand,
  UpdateInfo,
  UpdateProgress,
} from "@thelazyinn/platform";
import {
  type AddonFetchRequest,
  createSyncBridge,
  errorText,
  type StorageFetchRequest,
  type StreamFetchRequest,
} from "@thelazyinn/platform";
import type { DesktopFetchEvent, DesktopFetchRequest } from "@thelazyinn/platform/electron";
import {
  app,
  BrowserWindow,
  dialog,
  type IpcMainInvokeEvent,
  ipcMain,
  Menu,
  Notification,
  nativeImage,
  net,
  powerSaveBlocker,
  protocol,
  session,
  shell,
  systemPreferences,
  Tray,
  type UtilityProcess,
  utilityProcess,
} from "electron";
import electronUpdater from "electron-updater";
import rootPackage from "../../../package.json";
import { menuTemplate } from "./menu.js";
import { closeAction, trayWanted } from "./tray.js";
import { checkForUpdate, checkReleaseUrl, checkWebUrl, downloadAndVerifyAsset } from "./update.js";
import { normalizeHexColor, windowChromeOptions, windowsOverlayOptions } from "./window.js";

const here = dirname(fileURLToPath(import.meta.url));
const APP_ORIGIN = "app://inn";
const devUrl = process.env.LAZYINN_DEV_URL;
const appOrigin = devUrl ? originOf(devUrl) : APP_ORIGIN;

/** Node gives "null" as the origin of custom schemes like app://, so build it by hand. */
function originOf(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return "";
  }
}

if (process.env.LAZYINN_USER_DATA) app.setPath("userData", process.env.LAZYINN_USER_DATA);

protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true },
  },
]);

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

const dataDir = join(app.getPath("userData"), "data");
const files = nodeFileStore(join(dataDir, "files"));
const vault = nodeVault(join(dataDir, "vault"));
const sync = createSyncBridge(vault);
let mainWindow: BrowserWindow | undefined;
let tray: Tray | undefined;
let closeToTray = false;
let stopping = false;

/** The database lives in its own helper process so a long write never freezes the window. */
class DbHelper {
  private child: UtilityProcess | undefined;
  private next = 1;
  private pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >();

  private start(): UtilityProcess {
    if (this.child) return this.child;
    const child = utilityProcess.fork(join(here, "db-helper.js"), [join(dataDir, "db")], {
      serviceName: "Lazy Inn database",
      stdio: "inherit",
    });
    child.on("message", (reply: { id: number; ok: boolean; value?: unknown; message?: string }) => {
      const waiter = this.pending.get(reply.id);
      if (!waiter) return;
      this.pending.delete(reply.id);
      if (reply.ok) waiter.resolve(reply.value);
      else waiter.reject(new Error(reply.message));
    });
    child.on("exit", () => {
      this.child = undefined;
      for (const waiter of this.pending.values()) {
        waiter.reject(new Error("[DB_CLOSED] The database helper stopped"));
      }
      this.pending.clear();
      mainWindow?.webContents.send("db:closed");
    });
    this.child = child;
    return child;
  }

  call(op: string, args: unknown[]): Promise<unknown> {
    const child = op === "open" ? this.start() : this.child;
    if (!child) return Promise.reject(new Error("[DB_CLOSED] The database is not open"));
    return new Promise((resolve, reject) => {
      const id = this.next;
      this.next += 1;
      this.pending.set(id, { resolve, reject });
      child.postMessage({ id, op, args });
    });
  }

  async stop(): Promise<void> {
    if (!this.child) return;
    try {
      await this.call("close", []);
    } finally {
      this.child?.kill();
    }
  }
}

const db = new DbHelper();
const DB_OPS = new Set([
  "open",
  "query",
  "batch",
  "createWork",
  "promoteWork",
  "discardWork",
  "listSafetyCopies",
  "restoreSafetyCopy",
  "deleteSafetyCopy",
]);

type Handler = (event: IpcMainInvokeEvent, ...args: never[]) => unknown;

/** Every request must come from the app's own page, and its errors keep their code. */
function handle(channel: string, handler: Handler): void {
  ipcMain.handle(channel, async (event, ...args) => {
    const from = event.senderFrame?.url;
    if (!from || originOf(from) !== appOrigin) {
      throw new Error("[STORAGE_UNAVAILABLE] Requests are only taken from the app itself");
    }
    try {
      return await handler(event, ...(args as never[]));
    } catch (error) {
      throw new Error(errorText(error, "STORAGE_UNAVAILABLE"));
    }
  });
}

function pick<T extends object>(target: T, allowed: readonly string[], op: string) {
  if (!allowed.includes(op)) throw new Error(`Unknown request: ${op}`);
  const fn = (target as Record<string, unknown>)[op] as (...args: unknown[]) => unknown;
  return fn.bind(target);
}

const SYNC_OPS = [
  "create",
  "joinWrapped",
  "wrap",
  "checkWrapped",
  "stageRotation",
  "wrapStaged",
  "hasRotation",
  "commitRotation",
  "cancelRotation",
  "leave",
  "status",
  "seal",
  "open",
  "fileName",
  "space",
  "roomId",
  "relay",
  "sealSecret",
  "openSecret",
];

const VAULT_OPS = [
  "saveSecret",
  "hasSecret",
  "deleteSecret",
  "renameSecret",
  "status",
  "unlock",
  "verifyPassphrase",
  "setPassphrase",
  "reset",
];
/** Requests and keep-awake blocks, each with the page that asked, so they end with that page. */
const fetches = new Map<string, { controller: AbortController; owner: number }>();
const blockers = new Map<number, number>();

/** When a page crashes, reloads or closes, nobody can save its replies any more: stop them. */
function releasePage(owner: number): void {
  for (const [id, entry] of fetches) {
    if (entry.owner !== owner) continue;
    entry.controller.abort();
    fetches.delete(id);
  }
  for (const [blocker, by] of blockers) {
    if (by !== owner) continue;
    powerSaveBlocker.stop(blocker);
    blockers.delete(blocker);
  }
}

function registerHandlers(): void {
  handle("db", (_e, op: string, ...args: unknown[]) => {
    if (!DB_OPS.has(op)) throw new Error(`Unknown request: ${op}`);
    return db.call(op, args);
  });
  handle("files", async (_e, op: string, arg: unknown) => {
    switch (op) {
      case "put":
        return files.put(new Blob([arg as Uint8Array<ArrayBuffer>]));
      case "get": {
        const blob = await files.get(arg as string);
        return blob ? new Uint8Array(await blob.arrayBuffer()) : undefined;
      }
      case "delete":
        return files.delete(arg as string);
      case "list":
        return files.list();
      default:
        throw new Error(`Unknown request: ${op}`);
    }
  });
  handle("vault", (_e, op: string, ...args: unknown[]) => pick(vault, VAULT_OPS, op)(...args));
  handle("sync", (_e, op: string, ...args: unknown[]) => pick(sync, SYNC_OPS, op)(...args));
  handle("sync:driveAuth", async (event, request: DriveAuthRequest) => {
    const controller = new AbortController();
    const id = `drive-auth-${Date.now()}-${Math.random()}`;
    fetches.set(id, { controller, owner: event.sender.id });
    try {
      await nodeDriveAuth(
        request,
        vault,
        (url) => shell.openExternal(checkWebUrl(url).href),
        controller.signal,
      );
    } finally {
      fetches.delete(id);
    }
  });
  handle("addonSecrets", (_e, op: string, ...args: unknown[]) => {
    const map: Record<string, string> = {
      set: "setAddonSecret",
      list: "listAddonSecrets",
      delete: "deleteAddonSecret",
    };
    const name = map[op];
    if (!name) throw new Error(`Unknown request: ${op}`);
    return pick(vault, Object.values(map), name)(...args);
  });
  handle("fetch:start", (event, request: DesktopFetchRequest) => {
    const controller = new AbortController();
    fetches.set(request.id, { controller, owner: event.sender.id });
    const send = (data: DesktopFetchEvent) => {
      if (event.sender.isDestroyed()) controller.abort();
      else event.sender.send("fetch:event", data);
    };
    const { id, kind, ...rest } = request;
    const withSignal = { ...rest, signal: controller.signal };
    const run =
      kind === "addon"
        ? nodeAddonFetch(withSignal as unknown as AddonFetchRequest, vault)
        : kind === "storage"
          ? nodeStorageFetch(withSignal as unknown as StorageFetchRequest, vault)
          : nodeStreamFetch(withSignal as unknown as StreamFetchRequest, vault);
    void (async () => {
      try {
        const response = await run;
        send({
          id,
          type: "head",
          status: response.status,
          statusText: response.statusText,
          headers: [...response.headers.entries()],
        });
        const reader = response.body?.getReader();
        for (;;) {
          if (controller.signal.aborted) {
            await reader?.cancel();
            break;
          }
          const next = await reader?.read();
          if (!next || next.done) break;
          send({ id, type: "chunk", bytes: next.value });
        }
        send({ id, type: "end" });
      } catch (error) {
        const name = (error as Error).name === "AbortError" ? "AbortError" : "Error";
        send({ id, type: "error", error: { name, message: errorText(error, "NETWORK_ERROR") } });
      } finally {
        fetches.delete(id);
      }
    })();
    return true;
  });
  handle("fetch:abort", (event, id: string) => {
    const entry = fetches.get(id);
    if (entry?.owner !== event.sender.id) return;
    entry.controller.abort();
    fetches.delete(id);
  });
  handle("keepRunning", (event, op: string, id?: number) => {
    if (op === "start") {
      const blocker = powerSaveBlocker.start("prevent-app-suspension");
      blockers.set(blocker, event.sender.id);
      return blocker;
    }
    if (op === "stop" && id !== undefined && blockers.has(id)) {
      powerSaveBlocker.stop(id);
      blockers.delete(id);
    }
    return undefined;
  });
  handle("notify", (_e, note: { title: string; body?: string; chatId?: string }) => {
    if (!Notification.isSupported()) return;
    const shown = new Notification({ title: note.title, body: note.body ?? "" });
    shown.on("click", () => openChat(note.chatId));
    shown.show();
  });
  handle("desktop:setCloseToTray", (_e, on: boolean) => {
    closeToTray = on === true;
    syncTray();
  });
  const sendUpdateProgress = (progress: UpdateProgress) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("update:progress", progress);
    }
  };
  let winUpdaterReady = false;

  handle("desktop:checkForUpdate", () =>
    checkForUpdate(rootPackage.repository.url, app.getVersion(), fetch, {
      platform: process.platform,
      arch: process.arch,
      packaged: app.isPackaged,
    }),
  );
  handle("desktop:installUpdate", async (_e, update: UpdateInfo) => {
    if (update.mode === "auto-restart" && process.platform === "win32" && app.isPackaged) {
      const { autoUpdater } = electronUpdater;
      autoUpdater.autoDownload = false;
      autoUpdater.autoInstallOnAppQuit = true;
      autoUpdater.removeAllListeners("download-progress");
      autoUpdater.on("download-progress", (info) => {
        sendUpdateProgress({
          stage: "downloading",
          percent: Math.min(99, Math.round(info.percent)),
        });
      });
      await autoUpdater.checkForUpdates();
      await autoUpdater.downloadUpdate();
      winUpdaterReady = true;
      sendUpdateProgress({ stage: "ready", percent: 100 });
      return "ready";
    }
    if (!update.assetUrl || !update.assetName) {
      await shell.openExternal(checkReleaseUrl(update.url));
      return "opened";
    }
    const safeName = basename(update.assetName);
    const dest = join(app.getPath("downloads"), safeName);
    const savedPath = await downloadAndVerifyAsset(
      update.assetUrl,
      dest,
      update.sha256,
      sendUpdateProgress,
    );
    const openError = await shell.openPath(savedPath);
    if (openError) throw new Error(`[STORAGE_UNAVAILABLE] Couldn't open ${safeName}: ${openError}`);
    sendUpdateProgress({ stage: "opened", percent: 100, message: safeName });
    return "opened";
  });
  handle("desktop:quitAndInstall", async () => {
    if (winUpdaterReady && process.platform === "win32" && app.isPackaged) {
      if (!(await mayLeave())) return;
      stopping = true;
      for (const entry of fetches.values()) entry.controller.abort();
      await db.stop();
      electronUpdater.autoUpdater.quitAndInstall(false, true);
    }
  });
  handle("desktop:openExternal", (_e, url: string) => shell.openExternal(checkReleaseUrl(url)));
  handle("desktop:getFullScreen", () => mainWindow?.isFullScreen() ?? false);
  handle("desktop:setTitleBarTheme", (_e, theme: DesktopTitleBarTheme) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const bg = normalizeHexColor(theme?.backgroundColor);
    if (bg) mainWindow.setBackgroundColor(bg);
    if (process.platform === "win32") {
      mainWindow.setTitleBarOverlay(
        windowsOverlayOptions({
          mode: theme?.mode === "light" ? "light" : "dark",
          symbolColor: theme?.symbolColor,
        }),
      );
    }
  });
  handle("notifications", () => (Notification.isSupported() ? "granted" : "unsupported"));
  handle("saveFile", async (_e, name: string, bytes: Uint8Array) => {
    const options = { defaultPath: name };
    const answer = mainWindow
      ? await dialog.showSaveDialog(mainWindow, options)
      : await dialog.showSaveDialog(options);
    if (answer.canceled || !answer.filePath) return "cancelled";
    await writeFile(answer.filePath, bytes);
    return "saved";
  });
  handle("freeSpace", () => freeSpaceAt(dataDir));
}

function serveApp(): void {
  const root = join(here, "..", "dist");
  protocol.handle("app", (request) => {
    const url = new URL(request.url);
    if (url.host !== "inn") return new Response("Not found", { status: 404 });
    const path = normalize(join(root, decodeURIComponent(url.pathname)));
    const inside = relative(root, path);
    if (inside.startsWith("..") || inside.includes(`..${sep}`)) {
      return new Response("Not found", { status: 404 });
    }
    const target = inside === "" || !/\.[a-z0-9]+$/i.test(inside) ? join(root, "index.html") : path;
    return net.fetch(pathToFileURL(target).href);
  });
}

function lockDown(): void {
  // Only the microphone, for dictation, and only for the app's own page, never an addon's frame.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback, details) => {
    const isOurs =
      permission === "media" &&
      details.isMainFrame &&
      originOf(details.requestingUrl) === appOrigin &&
      "mediaTypes" in details &&
      details.mediaTypes?.length === 1 &&
      details.mediaTypes[0] === "audio";
    if (!isOurs) callback(false);
    else if (process.platform !== "darwin") callback(true);
    else
      void systemPreferences.askForMediaAccess("microphone").then(callback, () => callback(false));
  });
  session.defaultSession.setPermissionCheckHandler(
    (_wc, permission, origin, details) =>
      permission === "media" &&
      details.isMainFrame &&
      details.mediaType === "audio" &&
      originOf(origin) === appOrigin,
  );
  app.on("web-contents-created", (_event, contents) => {
    const owner = contents.id;
    contents.on("render-process-gone", () => releasePage(owner));
    contents.on("destroyed", () => releasePage(owner));
    contents.on("did-start-navigation", (details) => {
      if (details.isMainFrame && !details.isSameDocument) releasePage(owner);
    });
    contents.on("will-navigate", (event, url) => {
      if (originOf(url) !== appOrigin) event.preventDefault();
    });
    contents.on("will-attach-webview", (event) => event.preventDefault());
    contents.setWindowOpenHandler(({ url }) => {
      try {
        void shell.openExternal(checkWebUrl(url).href);
      } catch {
        // Not a web address: nothing is opened.
      }
      return { action: "deny" };
    });
  });
}

const SAVE_WITHIN = 3000;

/** Lets sync save the last change before the page goes. Without internet, quitting still works. */
async function saveBeforeLeaving(): Promise<void> {
  const contents = mainWindow?.webContents;
  if (!contents || contents.isLoading() || contents.isCrashed()) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const enough = new Promise<void>((done) => {
    timer = setTimeout(done, SAVE_WITHIN);
  });
  const saved = contents.executeJavaScript("window.lazyinnSaveNow?.()").catch(() => undefined);
  await Promise.race([saved, enough]);
  clearTimeout(timer);
}

const ANSWER_WITHIN = 1000;
let asking: Promise<boolean> | undefined;

/** Asks before unsaved changes in an editor are lost. A page that doesn't answer can be left. */
async function mayLeave(): Promise<boolean> {
  if (closing?.isAgreed) return true;
  asking ??= askToLeave().finally(() => {
    asking = undefined;
  });
  return asking;
}

async function askToLeave(): Promise<boolean> {
  const window = mainWindow;
  if (!window || window.webContents.isLoading() || window.webContents.isCrashed()) return true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const enough = new Promise<boolean>((done) => {
    timer = setTimeout(() => done(false), ANSWER_WITHIN);
  });
  const hasDrafts = window.webContents
    .executeJavaScript("window.lazyinnHasDrafts?.() === true")
    .catch(() => false);
  const isUnsaved = await Promise.race([hasDrafts, enough]);
  clearTimeout(timer);
  if (!isUnsaved || window.isDestroyed()) return true;
  window.show();
  // Electron never answers a question whose window is gone.
  const isGone = new Promise<{ response: number }>((done) => {
    window.once("closed", () => done({ response: 1 }));
  });
  const question = dialog.showMessageBox(window, {
    type: "question",
    message: "Leave without saving?",
    detail: "Your changes will be lost.",
    buttons: ["Stay", "Leave"],
    defaultId: 0,
    cancelId: 0,
  });
  const { response } = await Promise.race([question, isGone]);
  return response === 1;
}

/** The closing that is under way. Opening the hidden window again ends it. */
let closing: { isAgreed: boolean } | undefined;

async function closeWindow(): Promise<void> {
  const mine = { isAgreed: false };
  closing = mine;
  if ((await mayLeave()) && closing === mine) {
    mine.isAgreed = true;
    mainWindow?.hide();
    await saveBeforeLeaving();
    if (closing === mine) mainWindow?.destroy();
  }
  if (closing === mine) closing = undefined;
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 360,
    minHeight: 500,
    title: "The Lazy Inn",
    backgroundColor: "#1c1917",
    show: false,
    ...windowChromeOptions(process.platform),
    webPreferences: {
      preload: join(here, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      backgroundThrottling: false,
    },
  });
  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.on("enter-full-screen", () => {
    mainWindow?.webContents.send("window:fullscreen", true);
  });
  mainWindow.on("leave-full-screen", () => {
    mainWindow?.webContents.send("window:fullscreen", false);
  });
  mainWindow.on("close", (event) => {
    const action = closeAction({
      quitting: stopping,
      replyRunning: blockers.size > 0,
      closeToTray,
    });
    if (action === "close" && stopping) return;
    event.preventDefault();
    if (action !== "close") {
      mainWindow?.hide();
      addTray();
    } else if (!closing) void closeWindow();
  });
  // The person was asked already, and a page that holds on would keep the app from quitting.
  mainWindow.webContents.on("will-prevent-unload", (event) => {
    if (stopping) event.preventDefault();
  });
  mainWindow.on("closed", () => {
    mainWindow = undefined;
    if (process.platform === "darwin" && !stopping) void db.stop();
  });
  void mainWindow.loadURL(devUrl ?? `${APP_ORIGIN}/`);
}

function showWindow(): void {
  if (!mainWindow) {
    createWindow();
    return;
  }
  if (!mainWindow.isVisible()) closing = undefined;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  syncTray();
}

function syncTray(): void {
  const wanted = trayWanted({
    replyRunning: blockers.size > 0,
    closeToTray,
    windowVisible: mainWindow?.isVisible() === true,
  });
  if (!wanted) removeTray();
}

/** Shows the window and tells the page which story to open, after a new window has loaded. */
function openChat(chatId: string | undefined): void {
  const fresh = !mainWindow;
  showWindow();
  if (!chatId || !mainWindow) return;
  const contents = mainWindow.webContents;
  const send = () => contents.send("notification:opened", chatId);
  if (fresh || contents.isLoading()) contents.once("did-finish-load", send);
  else send();
}

/** Does what was chosen in the menu bar, also when the window was closed. */
function runCommand(command: MenuCommand): void {
  const fresh = !mainWindow;
  showWindow();
  if (!mainWindow) return;
  const contents = mainWindow.webContents;
  const send = () => contents.send("menu:command", command);
  if (fresh || contents.isLoading()) contents.once("did-finish-load", send);
  else send();
}

function trayIcon() {
  const file = app.isPackaged
    ? join(process.resourcesPath, "tray.png")
    : join(here, "..", "build-resources", "tray.png");
  const image = nativeImage.createFromPath(file);
  return process.platform === "darwin" ? image.resize({ width: 16, height: 16 }) : image;
}

function addTray(): void {
  if (tray) return;
  tray = new Tray(trayIcon());
  tray.setToolTip("The Lazy Inn");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Open", click: showWindow },
      { label: "Quit", click: () => app.quit() },
    ]),
  );
  tray.on("click", showWindow);
}

function removeTray(): void {
  tray?.destroy();
  tray = undefined;
}

app.on("second-instance", showWindow);

app.on("activate", () => {
  if (app.isReady()) showWindow();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", (event) => {
  if (stopping) return;
  event.preventDefault();
  void quit();
});

async function quit(): Promise<void> {
  if (!(await mayLeave()) || stopping) return;
  stopping = true;
  mainWindow?.hide();
  try {
    await saveBeforeLeaving();
    for (const entry of fetches.values()) entry.controller.abort();
    await db.stop();
  } finally {
    app.quit();
  }
}

void app.whenReady().then(() => {
  lockDown();
  serveApp();
  registerHandlers();
  if (process.platform === "darwin") {
    const open = (url: string) => void shell.openExternal(url);
    Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(runCommand, open)));
  }
  createWindow();
});
