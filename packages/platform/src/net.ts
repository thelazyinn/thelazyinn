import { PlatformError } from "./errors.js";

export type AddressKind = "loopback" | "home" | "public";

function parseIpv4(host: string): number[] | undefined {
  const parts = host.split(".");
  if (parts.length !== 4) return undefined;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : Number.NaN));
  return nums.every((n) => n >= 0 && n <= 255) ? nums : undefined;
}

/** Classifies a literal IP address. Returns undefined for names. */
export function classifyIp(address: string): AddressKind | undefined {
  const host = address.replace(/^\[|\]$/g, "").toLowerCase();
  const v4 = parseIpv4(host.startsWith("::ffff:") ? host.slice(7) : host);
  if (v4) {
    const [a = 0, b = 0] = v4;
    if (a === 127) return "loopback";
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return "home";
    if (a === 169 && b === 254) return "home";
    return "public";
  }
  if (!host.includes(":")) return undefined;
  if (host === "::1") return "loopback";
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

/** Adds a saved key to request headers, after checking the origin it was saved for. */
export function applySavedKey(
  url: string,
  headers: Record<string, string>,
  key: { secret: string; origin: string; headerName: string; headerPrefix?: string },
): Record<string, string> {
  if (originOf(url) !== key.origin) {
    throw new PlatformError(
      "ORIGIN_MISMATCH",
      `This key was saved for ${key.origin} and is never sent to ${originOf(url)}`,
    );
  }
  const out: Record<string, string> = {};
  const name = key.headerName.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() !== name) out[k] = v;
  }
  out[key.headerName] = `${key.headerPrefix ?? ""}${key.secret}`;
  return out;
}
