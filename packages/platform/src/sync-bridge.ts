import {
  CodeError,
  type Keys,
  keysFromCode,
  newCode,
  PassphraseError,
  parseCode,
  unwrapCode,
  wrapCode,
} from "knapsync";
import { fromBase64, toBase64 } from "./bytes.js";
import { PlatformError } from "./errors.js";
import type { SavedKey, SyncBridge } from "./types.js";
import type { VaultCore } from "./vault-core.js";

const secretPath = (kind: string, id: string, name: string) =>
  `secret/${kind}/${id}/${kind === "addon" ? name : ""}`;

const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0;

/** What travels of a saved key: where it goes and how it is sent, never an S3 or OAuth login. */
function travellingKey(key: SavedKey) {
  const { secret, origin, headerName, headerPrefix } = key;
  return { secret, origin, headerName, ...(headerPrefix !== undefined && { headerPrefix }) };
}

function readKey(value: unknown): SavedKey {
  const found = value as Partial<SavedKey> | null;
  if (!found || !isText(found.secret) || !isText(found.origin) || !isText(found.headerName)) {
    throw new PlatformError("BAD_SECRET", "A synced key is not in a form this app knows");
  }
  const { secret, origin, headerName, headerPrefix } = found;
  if (!URL.canParse(origin)) throw new PlatformError("BAD_SECRET", "A synced key has no address");
  return {
    secret,
    origin,
    headerName,
    ...(typeof headerPrefix === "string" && { headerPrefix }),
  };
}

/** What only the device layer and tests may do: handle the sync code itself. */
export type SyncCodeAccess = {
  /** Saves a code as typed. */
  join(code: string): Promise<void>;
  showCode(): Promise<string>;
};

/** The `sync` part of the bridge, for whichever layer holds the vault. */
export function createSyncBridge(vault: VaultCore): SyncBridge & SyncCodeAccess {
  let cached: { code: string; keys: Promise<Keys> } | undefined;
  const keys = async () => {
    const code = await vault.readSyncCode();
    if (cached?.code !== code) cached = { code, keys: keysFromCode(code) };
    return cached.keys;
  };
  const join = async (typed: string) => {
    let code: string;
    try {
      ({ code } = await parseCode(typed));
    } catch (cause) {
      if (!(cause instanceof CodeError)) throw cause;
      throw new PlatformError("BAD_SYNC_CODE", cause.message, { cause });
    }
    await vault.setSyncCode(code);
  };
  /** Opening a locked file is slow on purpose, so checking it and then joining does it once. */
  let opened: { id: string; code: string } | undefined;
  const unwrap = async (wrapped: Uint8Array, passphrase: string | null, isLast = false) => {
    const text = new TextEncoder().encode(`${passphrase === null} ${passphrase} `);
    const both = new Uint8Array([...text, ...wrapped]);
    const id = toBase64(new Uint8Array(await crypto.subtle.digest("SHA-256", both)));
    const known = opened?.id === id ? opened.code : undefined;
    opened = undefined;
    if (known) return known;
    try {
      const code = await unwrapCode(wrapped, passphrase);
      if (!isLast) opened = { id, code };
      return code;
    } catch (cause) {
      if (!(cause instanceof PassphraseError)) throw cause;
      throw new PlatformError("WRONG_PASSPHRASE", cause.message, { cause });
    }
  };
  return {
    async create(relay) {
      await vault.setSyncCode(await newCode(relay));
    },
    join,
    async joinWrapped(wrapped, passphrase) {
      await join(await unwrap(wrapped, passphrase, true));
    },
    wrap: async (passphrase, rounds) => wrapCode(await vault.readSyncCode(), passphrase, rounds),
    async checkWrapped(wrapped, passphrase) {
      const code = await unwrap(wrapped, passphrase);
      const own = (await vault.syncStatus()) === "ready" ? await vault.readSyncCode() : undefined;
      return { isOwn: code === own };
    },
    async stageRotation(passphrase, relay, rounds) {
      const code = await newCode(relay);
      await vault.setNextSyncCode(code);
      return wrapCode(code, passphrase, rounds);
    },
    async wrapStaged() {
      const code = await vault.readNextSyncCode();
      if (!code) throw new PlatformError("SECRET_NOT_FOUND", "Sync has no new code to move to");
      return wrapCode(code, null);
    },
    hasRotation: async () => (await vault.readNextSyncCode()) !== undefined,
    commitRotation: () => vault.commitNextSyncCode(),
    cancelRotation: () => vault.setNextSyncCode(null),
    leave: () => vault.setSyncCode(null),
    status: () => vault.syncStatus(),
    showCode: () => vault.readSyncCode(),
    seal: async (path, bytes) => (await keys()).seal(path, bytes),
    open: async (path, bytes) => {
      if (path.startsWith("secret/")) {
        throw new PlatformError("BAD_SECRET", "Synced secrets are opened only by the device layer");
      }
      return (await keys()).open(path, bytes);
    },
    fileName: async (fingerprint) => (await keys()).fileName(fingerprint),
    space: async () => (await keys()).space(),
    roomId: async () => (await keys()).roomId(),
    relay: async () => (await keys()).relay(),
    async sealSecret(kind, id, name) {
      let value: unknown;
      if (kind === "connection") {
        if (!(await vault.hasSecret(id))) return null;
        const key = await vault.readKey(id);
        if (key.s3 || key.oauth) return null;
        value = travellingKey(key);
      } else {
        if (!(await vault.listAddonSecrets(id)).some((secret) => secret.name === name)) {
          return null;
        }
        value = await vault.readAddonSecret(id, name);
      }
      const bytes = new TextEncoder().encode(JSON.stringify(value));
      return toBase64(await (await keys()).seal(secretPath(kind, id, name), bytes));
    },
    async openSecret(kind, id, name, sealed) {
      let value: unknown;
      try {
        const bytes = await (await keys()).open(secretPath(kind, id, name), fromBase64(sealed));
        value = JSON.parse(new TextDecoder().decode(bytes));
      } catch (cause) {
        if (cause instanceof PlatformError) throw cause;
        throw new PlatformError("BAD_SECRET", "A synced secret couldn't be opened", { cause });
      }
      if (kind === "connection") {
        await vault.saveSecret(id, readKey(value));
        return;
      }
      const { value: secret, host } = (value ?? {}) as { value?: unknown; host?: unknown };
      if (!isText(secret) || !isText(host)) {
        throw new PlatformError(
          "BAD_SECRET",
          "A synced addon secret is not in a form this app knows",
        );
      }
      await vault.setAddonSecret(id, name, secret, host);
    },
  };
}
