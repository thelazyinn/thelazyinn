import { signS3 } from "knapsync/s3";
import { PlatformError } from "./errors.js";
import type { SavedKey, StorageFetchRequest } from "./types.js";

export type AddressKind = "loopback" | "home" | "public";

function parseIpv4(host: string): number[] | undefined {
  const parts = host.split(".");
  if (parts.length !== 4) return undefined;
  const nums = parts.map((p) => (/^(0|[1-9]\d{0,2})$/.test(p) ? Number(p) : Number.NaN));
  return nums.every((n) => n >= 0 && n <= 255) ? nums : undefined;
}

/** The IPv4 address inside an IPv4-mapped or NAT64 IPv6 address, written either way. */
function mappedIpv4(host: string): string | undefined {
  const tail =
    /^(?:0{0,4}:){0,4}:?(?:0{0,4}:)?ffff:(.+)$/.exec(host)?.[1] ??
    /^64:ff9b::(.+)$/.exec(host)?.[1];
  if (!tail) return undefined;
  if (parseIpv4(tail)) return tail;
  const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
  if (!hex) return undefined;
  const hi = Number.parseInt(hex[1] as string, 16);
  const lo = Number.parseInt(hex[2] as string, 16);
  return [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".");
}

/** Classifies a literal IP address. Returns undefined for names. */
export function classifyIp(address: string): AddressKind | undefined {
  const host = address.replace(/^\[|\]$/g, "").toLowerCase();
  const v4 = parseIpv4(mappedIpv4(host) ?? host);
  if (v4) {
    const [a = 0, b = 0] = v4;
    if (a === 127 || a === 0) return "loopback";
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return "home";
    if (a === 169 && b === 254) return "home";
    if (a === 100 && b >= 64 && b <= 127) return "home";
    return "public";
  }
  if (!host.includes(":")) return undefined;
  if (host === "::1" || host === "::" || /^(0{1,4}:){7}0{0,3}[01]$/.test(host)) return "loopback";
  if (/^f[cd][0-9a-f]{2}:/.test(host) || /^fe[89ab][0-9a-f]:/.test(host)) return "home";
  return "public";
}

/** Classifies a URL host before name lookup. Names other than localhost and *.local count as public. */
export function classifyHost(hostname: string): AddressKind {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  const ip = classifyIp(host);
  if (ip) return ip;
  if (host === "localhost" || host.endsWith(".localhost")) return "loopback";
  if (host.endsWith(".local") || host.endsWith(".home.arpa")) return "home";
  return "public";
}

export function originOf(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch (cause) {
    throw new PlatformError("NETWORK_ERROR", `Not a valid address: ${url}`, { cause });
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new PlatformError(
      "INSECURE_ADDRESS",
      `Only http and https addresses are allowed: ${url}`,
    );
  }
  return parsed.origin;
}

/**
 * Plain http is allowed only for this device and the home network (Decision #59).
 * `resolved` is the address actually connected to, when the device layer knows it.
 */
export function checkPlainHttp(url: string, resolved?: string): void {
  const parsed = new URL(url);
  if (parsed.protocol === "https:") return;
  const kind = resolved ? (classifyIp(resolved) ?? "public") : classifyHost(parsed.hostname);
  if (kind === "public") {
    throw new PlatformError(
      "INSECURE_ADDRESS",
      `Plain http is only allowed on this device and the home network: ${parsed.host}`,
    );
  }
}

function checkOrigin(url: string, key: SavedKey): void {
  if (originOf(url) !== key.origin) {
    throw new PlatformError(
      "ORIGIN_MISMATCH",
      `This key was saved for ${key.origin} and is never sent to ${originOf(url)}`,
    );
  }
}

/** Adds a saved key to request headers, after checking the origin it was saved for. */
export function applySavedKey(
  url: string,
  headers: Record<string, string>,
  key: SavedKey,
): Record<string, string> {
  checkOrigin(url, key);
  if (key.s3 || key.oauth) {
    throw new PlatformError("ORIGIN_MISMATCH", "This key belongs to the sync storage");
  }
  const out: Record<string, string> = {};
  const name = key.headerName.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() !== name) out[k] = v;
  }
  out[key.headerName] = `${key.headerPrefix ?? ""}${key.secret}`;
  return out;
}

/** The headers of a storage request with its saved key: added, or used to sign. */
export async function authorizeStorage(
  request: StorageFetchRequest,
  key: SavedKey,
): Promise<Record<string, string>> {
  const headers = request.headers ?? {};
  if (!key.s3) return applySavedKey(request.url, headers, key);
  checkOrigin(request.url, key);
  return signS3({ ...request, headers }, { ...key.s3, secretAccessKey: key.secret });
}
