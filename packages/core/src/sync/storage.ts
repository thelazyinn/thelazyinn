/**
 * Where this device keeps the synced copy. The address stays in the database, on the device; the
 * password or secret key goes into the vault and is only ever added to requests by the device
 * layer.
 */
import { originOf, type PlatformBridge, PlatformError, toBase64 } from "@thelazyinn/platform";
import { StorageError, type SyncStorage } from "knapsync";
import { DRIVE_API_URL, DRIVE_UPLOAD_URL, driveStorage } from "knapsync/drive";
import { bucketUrl, s3Storage } from "knapsync/s3";
import { type HttpFetch, webdavStorage } from "knapsync/webdav";
import type { Store } from "../db/store.js";
import { EngineError, type EngineErrorCode } from "../engine/errors.js";

export const DEFAULT_SITE_URL = "https://thelazyinn.app";

export type DriveEndpoints = {
  /** Base URL of the stateless sign-in helper (default `https://thelazyinn.app`). */
  helperUrl?: string;
  /** Base URL of the Drive API origin, e.g. `https://www.googleapis.com` (overridden in tests). */
  apiBase?: string;
};

export type StorageConfig =
  /** `account` is the address signed in with. It is only shown, and stays on this device. */
  | { kind: "drive"; account?: string }
  | { kind: "webdav"; url: string; name: string }
  | { kind: "s3"; endpoint: string; bucket: string; region: string; accessKeyId: string }
  | { kind: "addon"; addonId: string; providerId: string; name: string };

/** `password` is the secret access key for S3. Drive signs in via OAuth; addons keep their own secrets. */
export type StorageInput =
  | { kind: "drive" }
  | { kind: "addon"; addonId: string; providerId: string; name?: string }
  | (Extract<StorageConfig, { kind: "webdav" | "s3" }> & { password: string });

export type AddonStorageLookup = (addonId: string, providerId: string) => SyncStorage | undefined;

export type SavedStorage = StorageConfig & {
  /** The password was refused. It is not tried again until the user asks. */
  isRefused?: boolean;
};

/** The vault's name for the password, and for one being tried. */
export const STORAGE_SECRET = "sync-storage";
const TRIED_SECRET = "sync-storage-try";

const FOLDER = "lazyinn-sync";
const KEY = "syncStorage";

export async function savedStorage(store: Store): Promise<SavedStorage | undefined> {
  const [row] = await store.all<{ valueJson: string }>(
    "SELECT valueJson FROM device_settings WHERE key = ?",
    [KEY],
  );
  return row && (JSON.parse(row.valueJson) as SavedStorage);
}

export async function saveStorage(store: Store, saved: SavedStorage | undefined): Promise<void> {
  await store.batch([
    saved
      ? {
          sql: `INSERT INTO device_settings (key, valueJson, updatedAt) VALUES (?, ?, ?)
                ON CONFLICT (key) DO UPDATE SET valueJson = excluded.valueJson, updatedAt = excluded.updatedAt`,
          params: [KEY, JSON.stringify(saved), store.now()],
        }
      : { sql: "DELETE FROM device_settings WHERE key = ?", params: [KEY] },
  ]);
}

const folderUrl = (url: string) => `${url.replace(/\/+$/, "")}/${FOLDER}/`;

function driveUrls(endpoints?: DriveEndpoints) {
  const base = endpoints?.apiBase?.replace(/\/+$/, "");
  const apiUrl = base ? `${base}/drive/v3` : DRIVE_API_URL;
  const uploadUrl = base ? `${base}/upload/drive/v3` : DRIVE_UPLOAD_URL;
  return {
    helperUrl: (endpoints?.helperUrl?.trim() || DEFAULT_SITE_URL).replace(/\/+$/, ""),
    apiOrigin: originOf(apiUrl),
    apiUrl,
    uploadUrl,
  };
}

export function buildStorage(
  platform: PlatformBridge,
  config: StorageConfig,
  connectionId = STORAGE_SECRET,
  drive?: DriveEndpoints,
  addonStorage?: AddonStorageLookup,
): SyncStorage {
  if (config.kind === "addon") {
    const found = addonStorage?.(config.addonId, config.providerId);
    if (!found) {
      throw new EngineError("INVALID", `The sync addon "${config.name}" isn't running`);
    }
    return found;
  }
  const fetch: HttpFetch = (url, request) =>
    platform.storageFetch({
      url,
      connectionId,
      method: request.method as "GET",
      headers: request.headers,
      body: request.body,
      signal: request.signal,
    });
  if (config.kind === "drive") {
    const { apiUrl, uploadUrl } = driveUrls(drive);
    return driveStorage({ apiUrl, uploadUrl, prefix: `${FOLDER}/`, fetch });
  }
  if (config.kind === "webdav") return webdavStorage({ url: folderUrl(config.url), fetch });
  const { endpoint, bucket, region } = config;
  return s3Storage({ endpoint, bucket, region, prefix: `${FOLDER}/`, fetch });
}

function secretFor({ password, ...config }: Extract<StorageInput, { kind: "webdav" | "s3" }>) {
  if (config.kind === "webdav") {
    return {
      origin: originOf(config.url),
      headerName: "authorization",
      headerPrefix: "Basic ",
      secret: toBase64(new TextEncoder().encode(`${config.name}:${password}`)),
    };
  }
  return {
    origin: originOf(bucketUrl(config.endpoint, config.bucket)),
    headerName: "authorization",
    secret: password,
    s3: { accessKeyId: config.accessKeyId, region: config.region },
  };
}

const CODES: Record<StorageError["code"], EngineErrorCode> = {
  offline: "OFFLINE_OR_BLOCKED",
  busy: "RATE_LIMITED",
  denied: "KEY_REFUSED",
  full: "STORAGE_FULL",
  other: "PROVIDER_ERROR",
};

export function storageFailure(error: unknown): unknown {
  if (!(error instanceof StorageError)) return error;
  // An address the app refuses, or locked keys, say it better than "couldn't be reached".
  if (error.cause instanceof PlatformError && error.cause.code !== "NETWORK_ERROR") {
    return error.cause;
  }
  return new EngineError(CODES[error.code], error.message, {
    providerMessage: error.message,
    cause: error,
  });
}

/** Which Google account this device signed in with, or nothing when Google doesn't say. */
export async function driveAccount(
  platform: PlatformBridge,
  drive?: DriveEndpoints,
): Promise<string | undefined> {
  try {
    const response = await platform.storageFetch({
      url: `${driveUrls(drive).apiUrl}/about?fields=user(emailAddress)`,
      connectionId: STORAGE_SECRET,
      method: "GET",
    });
    if (response.status !== 200) return undefined;
    const found = (await response.json()) as {
      user?: { emailAddress?: string };
    };
    return found.user?.emailAddress;
  } catch {
    // Only a name on a screen. What is wrong with the storage shows in the status.
    return undefined;
  }
}

/** Writes, lists, reads back and deletes a small file, so a mistake shows now. */
async function tryStorage(storage: SyncStorage): Promise<void> {
  const folder = `check-${crypto.randomUUID()}/`;
  const path = `${folder}file`;
  await storage.write(path, new Uint8Array([1, 2, 3]));
  const listed = await storage.list(folder);
  const found = await storage.read(path);
  await storage.delete(path);
  // WebDAV keeps the folder, which would pile up.
  await storage.delete(folder);
  if (!listed.some((entry) => entry.path === path) || !found || found === "same") {
    throw new StorageError("other", "A test file was saved but couldn't be read back");
  }
}

function checked(
  input: Extract<StorageInput, { kind: "webdav" | "s3" }>,
): Extract<StorageInput, { kind: "webdav" | "s3" }> {
  const bad = (message: string) => new EngineError("INVALID", message);
  if (!input.password) throw bad("Enter the password");
  if (input.kind === "webdav") {
    const url = input.url.trim();
    if (!URL.canParse(url)) throw bad("That isn't a web address");
    if (!input.name.trim()) throw bad("Enter the user name");
    return { ...input, url, name: input.name.trim() };
  }
  const endpoint = input.endpoint.trim();
  if (!URL.canParse(endpoint)) throw bad("That isn't a web address");
  const bucket = input.bucket.trim();
  const accessKeyId = input.accessKeyId.trim();
  if (!bucket || !accessKeyId) throw bad("Enter the bucket and the access key");
  return { ...input, endpoint, bucket, accessKeyId, region: input.region.trim() || "auto" };
}

/** Tries the details and, when they work, keeps them. */
export async function connectStorage(
  platform: PlatformBridge,
  store: Store,
  given: StorageInput,
  drive?: DriveEndpoints,
  addonStorage?: AddonStorageLookup,
  /** Runs once the new storage works, while the old one can still be read. */
  beforeSwitch: () => Promise<void> = async () => {},
): Promise<void> {
  if (given.kind === "addon") {
    const config: StorageConfig = {
      kind: "addon",
      addonId: given.addonId,
      providerId: given.providerId,
      name: given.name?.trim() || given.providerId,
    };
    const storage = buildStorage(platform, config, STORAGE_SECRET, drive, addonStorage);
    try {
      await tryStorage(storage);
    } catch (error) {
      throw storageFailure(error);
    }
    await beforeSwitch();
    await platform.vault.deleteSecret(STORAGE_SECRET).catch(() => undefined);
    await saveStorage(store, config);
    return;
  }
  if (given.kind === "drive") {
    const { helperUrl, apiOrigin } = driveUrls(drive);
    // First, because a browser only opens the sign-in window right after a press.
    await platform.driveAuth({ helperUrl, apiOrigin, connectionId: TRIED_SECRET });
    try {
      await tryStorage(buildStorage(platform, { kind: "drive" }, TRIED_SECRET, drive));
    } catch (error) {
      await platform.vault.deleteSecret(TRIED_SECRET).catch(() => undefined);
      throw storageFailure(error);
    }
    await beforeSwitch();
    await platform.vault.renameSecret(TRIED_SECRET, STORAGE_SECRET);
    await saveStorage(store, { kind: "drive" });
    return;
  }
  const input = checked(given);
  const { password: _, ...config } = input;
  const secret = secretFor(input);
  await platform.vault.saveSecret(TRIED_SECRET, secret);
  try {
    await tryStorage(buildStorage(platform, config, TRIED_SECRET));
  } catch (error) {
    throw storageFailure(error);
  } finally {
    await platform.vault.deleteSecret(TRIED_SECRET);
  }
  await beforeSwitch();
  await platform.vault.saveSecret(STORAGE_SECRET, secret);
  await saveStorage(store, config);
}

export async function forgetStorage(platform: PlatformBridge, store: Store): Promise<void> {
  if (!(await savedStorage(store))) return;
  await platform.vault.deleteSecret(STORAGE_SECRET);
  await saveStorage(store, undefined);
}
