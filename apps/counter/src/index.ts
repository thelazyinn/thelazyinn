/**
 * Adds up anonymous totals. It keeps numbers and a few fixed words, and refuses anything else, so
 * nothing about a person can be stored even by mistake. Internet addresses are never read.
 */
type Point = { blobs: string[]; doubles: number[] };
export type Env = {
  COUNTS: { writeDataPoint(point: Point): void };
  /** Shared with the sign-in helper, so that nobody else can add sign-ins. */
  HELPER_KEY?: string;
};

const STORAGES = ["drive", "webdav", "s3", "addon"];
const CHANGES = ["0", "1-10", "11-100", "101-1000", "1000+"];
const APPS = ["android", "desktop", "web"];
const SYSTEMS = ["android", "ios", "mac", "windows", "linux", "other"];
const MAX_DEVICES = 9;
const MAX_WEIGHT = 100;
const MAX_BODY = 500;

const isOneOf = (value: unknown, allowed: string[]): value is string =>
  typeof value === "string" && allowed.includes(value);
const isCount = (value: unknown, most: number): value is number =>
  Number.isInteger(value) && (value as number) >= 1 && (value as number) <= most;

/** An app's daily report as a point, or nothing when it holds anything unexpected. */
export function reportPoint(body: Record<string, unknown>): Point | undefined {
  const { storage, devices, changes, version, app, system, ...rest } = body;
  if (Object.keys(rest).length > 0) return undefined;
  if (!isOneOf(storage, STORAGES) || !isOneOf(changes, CHANGES)) return undefined;
  if (!isOneOf(app, APPS) || !isOneOf(system, SYSTEMS)) return undefined;
  if (!isCount(devices, MAX_DEVICES)) return undefined;
  if (typeof version !== "string" || !/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(version)) return undefined;
  return { blobs: ["report", storage, changes, app, system, version], doubles: [1, devices] };
}

/** A sign-in, or a renewed one. `weight` is how many this one stands for. */
export function signInPoint(body: Record<string, unknown>): Point | undefined {
  const { kind, weight, ...rest } = body;
  if (Object.keys(rest).length > 0) return undefined;
  if (!isOneOf(kind, ["sign-in", "renewal"]) || !isCount(weight, MAX_WEIGHT)) return undefined;
  return { blobs: [kind], doubles: [weight] };
}

/** The text of a request, or nothing once it is longer than any that is expected. */
async function readShort(request: Request): Promise<string | undefined> {
  const reader = request.body?.getReader();
  if (!reader) return undefined;
  const decoder = new TextDecoder();
  let text = "";
  for (let size = 0; ; ) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.length;
    if (size > MAX_BODY) {
      await reader.cancel();
      return undefined;
    }
    text += decoder.decode(value, { stream: true });
  }
}

const HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST",
  "access-control-allow-headers": "content-type",
  "cache-control": "no-store",
};
const reply = (status: number) => new Response(null, { status, headers: HEADERS });

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") return reply(204);
    const { pathname } = new URL(request.url);
    const isSignIn = pathname === "/sign-in";
    if (request.method !== "POST" || (!isSignIn && pathname !== "/report")) return reply(404);
    if (
      isSignIn &&
      (!env.HELPER_KEY || request.headers.get("authorization") !== `Bearer ${env.HELPER_KEY}`)
    ) {
      return reply(403);
    }
    const text = await readShort(request);
    if (text === undefined) return reply(400);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return reply(400);
    }
    if (!body || typeof body !== "object") return reply(400);
    const point = (isSignIn ? signInPoint : reportPoint)(body as Record<string, unknown>);
    if (!point) return reply(400);
    env.COUNTS.writeDataPoint(point);
    return reply(204);
  },
};
