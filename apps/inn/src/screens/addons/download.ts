import { EngineError } from "@thelazyinn/core";

export const LIMITS = { addon: 5 * 1024 ** 2, registry: 1024 ** 2, other: 25 * 1024 ** 2 };

const bad = (message: string) => new EngineError("INVALID", message);

/** Https only. While developing, this device's own addresses may use plain http too. */
export function checkAddress(text: string, allowLocal = false): URL {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    throw bad("That isn't a web address. Paste the whole link, starting with https://");
  }
  const isLocal =
    allowLocal &&
    url.protocol === "http:" &&
    /^(localhost|127\.0\.0\.1|.+\.localhost)$/.test(url.hostname);
  if (url.protocol !== "https:" && !isLocal)
    throw bad("Only https links work. Ask the author for a secure link.");
  if (url.username || url.password)
    throw bad("Links with a name or password in them aren't allowed");
  return url;
}

export async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Downloads at most `limit` bytes, with no cookies and no redirects. */
export async function fetchBytes(url: URL, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  let response: Response;
  try {
    response = await fetch(url, {
      redirect: "error",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "";
    throw new EngineError(
      "INVALID",
      /redirect/i.test(message)
        ? "The link sends you on to another address. Use the direct address of the file."
        : `Couldn't reach ${url.host}. Check your internet. In a browser, some servers don't allow this; the desktop app can reach them.`,
      { cause },
    );
  }
  if (!response.ok)
    throw bad(`${url.host} answered with an error (${response.status}). Check the link.`);
  const tooBig = bad(
    `That file is bigger than ${Math.round(limit / 1024 ** 2)} MB, so it wasn't used`,
  );
  if (Number(response.headers.get("content-length")) > limit) throw tooBig;
  const reader = response.body?.getReader();
  if (!reader) throw bad("The server sent nothing");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw tooBig;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}

export const MISMATCH =
  "The download doesn't match what was published, so it was not used. Try again later.";
