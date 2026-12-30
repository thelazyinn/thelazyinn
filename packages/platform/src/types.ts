export type RuntimeTarget = "web" | "electron" | "capacitor";

export type PlatformErrorCode =
  | "DB_IN_USE"
  | "DB_CLOSED"
  | "DB_ERROR"
  | "DB_CHECK_FAILED"
  | "STORAGE_UNAVAILABLE"
  | "STORAGE_FULL"
  | "VAULT_LOCKED"
  | "WRONG_PASSPHRASE"
  | "SECRET_NOT_FOUND"
  | "ORIGIN_MISMATCH"
  | "REDIRECT_BLOCKED"
  | "INSECURE_ADDRESS"
  | "NETWORK_ERROR"
  | "BAD_SYNC_CODE"
  | "BAD_SECRET";

export type SqlValue = string | number | null;
export type SqlStatement = { sql: string; params?: readonly SqlValue[] };
export type SqlRow = Record<string, SqlValue>;
export type DbName = "main" | "work";
export type PromoteReason = "setup" | "migration" | "restore" | "sync";

export type SafetyCopy = { id: string; reason: string; createdAt: number; bytes: number };

export type DatabaseBridge = {
  open(options?: { takeOver?: boolean }): Promise<{ persistent: boolean }>;
  onReleaseRequested(handler: () => Promise<void>): () => void;
  onClosed(listener: () => void): () => void;

  query(db: DbName, sql: string, params?: readonly SqlValue[]): Promise<SqlRow[]>;
  batch(
    db: DbName,
    statements: readonly SqlStatement[],
    options?: { erase?: boolean },
  ): Promise<void>;

  createWork(from: "empty" | "main"): Promise<void>;
  promoteWork(reason: PromoteReason): Promise<void>;
  discardWork(): Promise<void>;

  listSafetyCopies(): Promise<SafetyCopy[]>;
  restoreSafetyCopy(id: string): Promise<void>;
  deleteSafetyCopy(id: string): Promise<void>;
};

export type StoredFile = { hash: string; bytes: number; modifiedAt: number };

export type FileStore = {
  put(bytes: Blob): Promise<string>;
  get(hash: string): Promise<Blob | undefined>;
  delete(hash: string): Promise<void>;
  list(): Promise<StoredFile[]>;
};

export type SavedKey = {
  secret: string;
  origin: string;
  headerName: string;
  headerPrefix?: string;
  /** For an S3 bucket: `secret` signs each request and is never sent. */
  s3?: { accessKeyId: string; region: string };
  /**
   * For an OAuth service (Google Drive): `secret` is the refresh token; `accessToken` is renewed
   * inside the device layer through `tokenUrl` and never sent to the page.
   */
  oauth?: {
    tokenUrl: string;
    accessToken?: string;
    expiresAt?: number;
  };
};
export type VaultStatus = "no-passphrase" | "locked" | "unlocked";

export type VaultBridge = {
  saveSecret(connectionId: string, key: SavedKey): Promise<void>;
  hasSecret(connectionId: string): Promise<boolean>;
  deleteSecret(connectionId: string): Promise<void>;
  /** Moves a saved key from `from` to `to` without exposing it to the caller. */
  renameSecret(from: string, to: string): Promise<void>;
  status(): Promise<VaultStatus>;
  unlock(passphrase: string): Promise<void>;
  /** Whether this is the passphrase that locks the saved keys. False when none is set. */
  verifyPassphrase(passphrase: string): Promise<boolean>;
  setPassphrase(passphrase: string | null): Promise<void>;
  reset(): Promise<void>;
};

export type StreamFetchRequest = {
  url: string;
  connectionId?: string;
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  /** The body may be bytes, and the reply keeps its bytes. For pictures and sound. */
  bytes?: boolean;
  signal?: AbortSignal;
};

/** A request to the storage sync keeps its files in. Bytes go and come back whole. */
export type StorageFetchRequest = {
  url: string;
  connectionId?: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "PROPFIND" | "MKCOL";
  headers?: Record<string, string>;
  body?: Uint8Array;
  signal?: AbortSignal;
};

export type AddonFetchRequest = {
  addonId: string;
  url: string;
  allowed: readonly string[];
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD";
  headers?: Record<string, string>;
  secretHeaders?: Record<string, string>;
  body?: string | Uint8Array;
  signal?: AbortSignal;
};

export type AddonSecretsBridge = {
  set(addonId: string, name: string, value: string, host: string): Promise<void>;
  list(addonId: string): Promise<{ name: string; host: string }[]>;
  delete(addonId: string, name?: string): Promise<void>;
};

export type PermissionAnswer = "granted" | "denied" | "unsupported" | "unknown";

export type DesktopTitleBar = "mac" | "windows" | "none";

export type DesktopTitleBarTheme = {
  mode: "light" | "dark";
  backgroundColor?: string;
  symbolColor?: string;
};

export type UpdateInfo = {
  version: string;
  url: string;
  mode?: "auto-restart" | "open-installer" | "android-apk" | "external";
  assetUrl?: string;
  assetName?: string;
  sha256?: string;
  checksumUrl?: string;
};

export type UpdateProgress = {
  stage: "downloading" | "verifying" | "ready" | "opened" | "error";
  percent?: number;
  message?: string;
};

/**
 * The sync code and what needs it. Encryption happens in the device layer: the code is the one
 * secret that can be read back, because the user has to type it on another device.
 */
export type SyncBridge = {
  /** Makes a new code and saves it. */
  create(relay?: string): Promise<void>;
  /**
   * Opens the file another device left in storage, and saves the code in it. `null` when it has
   * no passphrase. Throws WRONG_PASSPHRASE when it isn't opened.
   */
  joinWrapped(wrapped: Uint8Array, passphrase: string | null): Promise<void>;
  /**
   * The file that lets another device join, for storage: this device's code, locked with a
   * passphrase. With `null` it is open to whoever can read that storage.
   */
  wrap(passphrase: string | null, rounds?: number): Promise<Uint8Array>;
  /**
   * Opens a locked code only to check the passphrase, and says whether it is this device's code.
   * Throws WRONG_PASSPHRASE for a wrong passphrase.
   */
  checkWrapped(wrapped: Uint8Array, passphrase: string | null): Promise<{ isOwn: boolean }>;
  /**
   * Makes a new code and sets it aside, locked with the passphrase, for a move to a new code that
   * a crash can't leave half done. The code in use is not touched until `commitRotation`.
   */
  stageRotation(passphrase: string | null, relay?: string, rounds?: number): Promise<Uint8Array>;
  /** The open file for the code that is set aside, so that nobody has to keep a copy of it. */
  wrapStaged(): Promise<Uint8Array>;
  /** Whether a code is set aside. */
  hasRotation(): Promise<boolean>;
  /** Makes the set-aside code the code in use. */
  commitRotation(): Promise<void>;
  /** Drops a set-aside code that was never moved to. */
  cancelRotation(): Promise<void>;
  leave(): Promise<void>;
  status(): Promise<"none" | "ready" | "locked">;
  seal(path: string, bytes: Uint8Array): Promise<Uint8Array>;
  open(path: string, bytes: Uint8Array): Promise<Uint8Array>;
  fileName(fingerprint: string): Promise<string>;
  space(): Promise<string>;
  roomId(): Promise<string>;
  /** The relay's address that the code ends with, or "". */
  relay(): Promise<string>;
  /**
   * Seals a saved key or addon secret under the sync code, to travel with the synced data. The
   * name is the secret's own for an addon, and ignored for a connection. Null when there is none.
   */
  sealSecret(kind: SyncedSecretKind, id: string, name: string): Promise<string | null>;
  /** Saves a secret sealed on another device. Throws VAULT_LOCKED when the vault is locked. */
  openSecret(kind: SyncedSecretKind, id: string, name: string, sealed: string): Promise<void>;
};

export type SyncedSecretKind = "connection" | "addon";

export type DriveAuthRequest = {
  /** Base address of the stateless sign-in helper, e.g. `https://thelazyinn.app`. */
  helperUrl: string;
  /** Origin of the Drive API the saved token is bound to, e.g. `https://www.googleapis.com`. */
  apiOrigin: string;
  /** Vault slot to write the resulting refresh/access token into. */
  connectionId: string;
};

export type MenuCommand =
  | "newStory"
  | "newCharacter"
  | "settings"
  | "stories"
  | "library"
  | "discover"
  | "addons"
  | "storyList"
  | "storyDetails"
  | "search";

export type PlatformBridge = {
  target: RuntimeTarget;
  /** Which phone app this is. */
  phone?: "android" | "ios";
  db: DatabaseBridge;
  files: FileStore;
  vault: VaultBridge;
  streamFetch(request: StreamFetchRequest): Promise<Response>;
  storageFetch(request: StorageFetchRequest): Promise<Response>;
  /** Signs into Google Drive in the device layer and saves the token under `connectionId`. */
  driveAuth(request: DriveAuthRequest): Promise<void>;
  addonFetch(request: AddonFetchRequest): Promise<Response>;
  addonSecrets: AddonSecretsBridge;
  sync: SyncBridge;
  keepRunning(): Promise<() => Promise<void>>;
  notify(note: { title: string; body?: string; chatId?: string }): Promise<void>;
  notifications(options?: { ask?: boolean }): Promise<PermissionAnswer>;
  onNotificationOpened(listener: (chatId: string) => void): () => void;
  pickFiles(options: {
    accept: readonly string[];
    multiple?: boolean;
  }): Promise<{ name: string; content: Blob }[]>;
  saveFile(file: { name: string; content: Blob }): Promise<"saved" | "cancelled" | "unknown">;
  freeSpace(): Promise<number | undefined>;
  desktop?: {
    titleBar: DesktopTitleBar;
    setCloseToTray(on: boolean): Promise<void>;
    checkForUpdate(): Promise<UpdateInfo | null>;
    installUpdate(update: UpdateInfo): Promise<"ready" | "opened">;
    quitAndInstall(): Promise<void>;
    onUpdateProgress(listener: (progress: UpdateProgress) => void): () => void;
    openExternal(url: string): Promise<void>;
    isFullScreen(): Promise<boolean>;
    onFullScreenChange(listener: (fullScreen: boolean) => void): () => void;
    setTitleBarTheme(theme: DesktopTitleBarTheme): Promise<void>;
    /** What someone chose in the menu bar of a Mac. */
    onMenuCommand(listener: (command: MenuCommand) => void): () => void;
  };
  /** The device's own tap effects, where the app can reach them. */
  haptics?: {
    /** `pattern` is milliseconds on, off, on… as `navigator.vibrate` takes them. */
    play(pattern: readonly number[]): Promise<void>;
  };
  /** Asks the screen for at most this many frames a second, or gives it back with null. */
  limitFrameRate?(rate: number | null): Promise<void>;
  android?: {
    installApk(options: {
      url: string;
      fileName: string;
      sha256?: string;
      checksumUrl?: string;
    }): Promise<"installing" | "permission-requested">;
    onUpdateProgress(listener: (progress: UpdateProgress) => void): () => void;
  };
};
