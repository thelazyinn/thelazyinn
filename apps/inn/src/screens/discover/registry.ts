import { EngineError } from "@thelazyinn/core";
import repository from "../../../../../package.json";
import { checkAddress, fetchBytes, LIMITS, MISMATCH, sha256Hex } from "../addons/download";

export type RegistryKind = "character" | "preset" | "theme" | "lorebook" | "addon";
export type RegistryItem = {
  id: string;
  kind: RegistryKind;
  name: string;
  author: string;
  summary: string;
  tags: string[];
  version: string;
  license: string;
  file: string;
  sha256: string;
  size: number;
  thumbnail?: string;
  thumbnailSha256?: string;
};
export type Registry = {
  schemaVersion: "lazyinn-registry/v1";
  updatedAt: string;
  items: RegistryItem[];
};

const KINDS: readonly string[] = ["character", "preset", "theme", "lorebook", "addon"];
const repo =
  /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(repository.repository.url)?.[1] ?? "";
export const DEFAULT_REGISTRY = `https://raw.githubusercontent.com/${repo}/main/registry/index.json`;
export const POLICY_URL = `https://github.com/${repo}/blob/main/docs/content-policy.md`;

export function registryAddress(): string {
  if (import.meta.env.DEV) {
    return (
      localStorage.getItem("registryUrl") || import.meta.env.VITE_REGISTRY_URL || DEFAULT_REGISTRY
    );
  }
  return DEFAULT_REGISTRY;
}

const bad = (message: string) => new EngineError("INVALID", message);
const text = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= max;
const SAFE_PATH = /^(?!\/)(?!.*\.\.)[\w./-]{1,200}$/;

function readItem(raw: unknown): RegistryItem | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  if (
    !text(r.id, 100) ||
    !text(r.kind, 20) ||
    !KINDS.includes(r.kind) ||
    !text(r.name, 120) ||
    !text(r.version, 40) ||
    !text(r.file, 200) ||
    !SAFE_PATH.test(r.file) ||
    !text(r.sha256, 64) ||
    !/^[0-9a-f]{64}$/i.test(r.sha256) ||
    typeof r.size !== "number" ||
    r.size <= 0
  ) {
    return undefined;
  }
  const thumbnail =
    text(r.thumbnail, 200) &&
    SAFE_PATH.test(r.thumbnail) &&
    text(r.thumbnailSha256, 64) &&
    /^[0-9a-f]{64}$/i.test(r.thumbnailSha256)
      ? { thumbnail: r.thumbnail, thumbnailSha256: r.thumbnailSha256.toLowerCase() }
      : {};
  return {
    id: r.id,
    kind: r.kind as RegistryKind,
    name: r.name,
    author: typeof r.author === "string" ? r.author.slice(0, 120) : "",
    summary: typeof r.summary === "string" ? r.summary.slice(0, 500) : "",
    tags: Array.isArray(r.tags)
      ? r.tags
          .filter((t): t is string => typeof t === "string")
          .slice(0, 10)
          .map((t) => t.slice(0, 40))
      : [],
    version: r.version,
    license: typeof r.license === "string" ? r.license.slice(0, 60) : "",
    file: r.file,
    sha256: r.sha256.toLowerCase(),
    size: r.size,
    ...thumbnail,
  };
}

/** Reads a registry file. Items that aren't right are left out; a wrong file is refused. */
export function parseRegistry(raw: unknown): Registry {
  const r = raw as { schemaVersion?: unknown; updatedAt?: unknown; items?: unknown } | null;
  if (r?.schemaVersion !== "lazyinn-registry/v1" || !Array.isArray(r.items)) {
    throw bad("This isn't a registry the app understands. Update the app, then try again.");
  }
  return {
    schemaVersion: "lazyinn-registry/v1",
    updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : "",
    items: r.items.flatMap((item) => readItem(item) ?? []),
  };
}

export function resolveFile(base: string, path: string): URL {
  const url = new URL(path, base);
  const root = new URL(".", base);
  if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname)) {
    throw bad("The registry points outside itself, so it wasn't used");
  }
  return url;
}

const isLocal = import.meta.env.DEV;

export async function fetchRegistry(address: string): Promise<Registry> {
  const bytes = await fetchBytes(checkAddress(address, isLocal), LIMITS.registry);
  try {
    return parseRegistry(JSON.parse(new TextDecoder().decode(bytes)));
  } catch (error) {
    if (error instanceof EngineError) throw error;
    throw bad("The registry file is damaged. Try again later.");
  }
}

/** The file of an item, only if it is the size and has the fingerprint that was published. */
export async function fetchItemFile(
  address: string,
  item: RegistryItem,
): Promise<Uint8Array<ArrayBuffer>> {
  const limit = item.kind === "addon" ? LIMITS.addon : LIMITS.other;
  if (item.size > limit) throw bad("This item is larger than the app allows, so it wasn't used");
  const bytes = await fetchBytes(
    checkAddress(resolveFile(address, item.file).href, isLocal),
    limit,
  );
  if (bytes.length !== item.size || (await sha256Hex(bytes)) !== item.sha256) throw bad(MISMATCH);
  return bytes;
}

const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};
const thumbs = new Map<string, Promise<string | undefined>>();

/** A thumbnail as a local Blob, checked by hash. */
export async function thumbnailBlob(
  address: string,
  item: RegistryItem,
): Promise<Blob | undefined> {
  const { thumbnail, thumbnailSha256 } = item;
  const mime = MIME[thumbnail?.split(".").pop()?.toLowerCase() ?? ""];
  if (!thumbnail || !thumbnailSha256 || !mime) return undefined;
  try {
    const bytes = await fetchBytes(
      checkAddress(resolveFile(address, thumbnail).href, isLocal),
      1024 ** 2,
    );
    if ((await sha256Hex(bytes)) !== thumbnailSha256) return undefined;
    return new Blob([bytes], { type: mime });
  } catch {
    return undefined;
  }
}

/** A thumbnail as a local picture. Fetched as bytes and checked by hash; anything else is dropped. */
export function thumbnailUrl(address: string, item: RegistryItem): Promise<string | undefined> {
  const { thumbnail, thumbnailSha256 } = item;
  const mime = MIME[thumbnail?.split(".").pop()?.toLowerCase() ?? ""];
  if (!thumbnail || !thumbnailSha256 || !mime) return Promise.resolve(undefined);
  const key = `${address}\n${thumbnail}`;
  let url = thumbs.get(key);
  if (!url) {
    url = thumbnailBlob(address, item).then((blob) =>
      blob ? URL.createObjectURL(blob) : undefined,
    );
    thumbs.set(key, url);
  }
  return url;
}

export function isNewer(have: string, offered: string): boolean {
  const parts = (v: string) => v.split("-")[0]?.split(".").map(Number) ?? [];
  const a = parts(have);
  const b = parts(offered);
  for (let i = 0; i < 3; i += 1) {
    if ((b[i] ?? 0) !== (a[i] ?? 0)) return (b[i] ?? 0) > (a[i] ?? 0);
  }
  return false;
}

export function matches(item: RegistryItem, query: string): boolean {
  const q = query.trim().toLowerCase();
  return (
    !q ||
    [item.name, item.author, item.summary, ...item.tags].some((t) => t.toLowerCase().includes(q))
  );
}

const ADDED = "registryAdded";
export function addedVersions(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(ADDED) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}
export function markAdded(id: string, version: string): void {
  localStorage.setItem(ADDED, JSON.stringify({ ...addedVersions(), [id]: version }));
}
