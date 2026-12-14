import { Unzlib } from "fflate";

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export function isPng(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && SIGNATURE.every((b, i) => bytes[i] === b);
}

type Chunk = { type: string; start: number; end: number; data: Uint8Array };

function* chunks(png: Uint8Array): Generator<Chunk> {
  if (!isPng(png)) throw new Error("Not a PNG file");
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let offset = 8;
  while (offset + 12 <= png.length) {
    const length = view.getUint32(offset);
    const end = offset + 12 + length;
    if (end > png.length) throw new Error("The PNG file is cut short");
    const type = String.fromCharCode(...png.subarray(offset + 4, offset + 8));
    yield { type, start: offset, end, data: png.subarray(offset + 8, offset + 8 + length) };
    offset = end;
    if (type === "IEND") return;
  }
  if (offset < png.length) throw new Error("The PNG file is cut short");
}

/** The most one text chunk may unpack to. Real cards are far smaller. */
export const PNG_TEXT_LIMIT = 16 * 1024 * 1024;

function inflate(data: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  let total = 0;
  const stream = new Unzlib((chunk) => {
    total += chunk.length;
    if (total > PNG_TEXT_LIMIT) throw new Error("A text chunk in the PNG is too large");
    parts.push(chunk);
  });
  stream.push(data, true);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const latin1 = new TextDecoder("latin1");
const utf8 = new TextDecoder();

/**
 * The text chunks of a PNG (tEXt, zTXt and iTXt), keyword to text. The first of each keyword
 * wins. With `only`, other keywords are skipped without unpacking them.
 */
export function readPngText(png: Uint8Array, only?: ReadonlySet<string>): Map<string, string> {
  const out = new Map<string, string>();
  for (const { type, data } of chunks(png)) {
    if (type !== "tEXt" && type !== "zTXt" && type !== "iTXt") continue;
    const sep = data.indexOf(0);
    if (sep <= 0) continue;
    const keyword = latin1.decode(data.subarray(0, sep));
    if (out.has(keyword) || (only && !only.has(keyword))) continue;
    try {
      if (type === "tEXt") {
        // Card tools write UTF-8 here even though PNG says Latin-1.
        out.set(keyword, utf8.decode(data.subarray(sep + 1)));
      } else if (type === "zTXt") {
        out.set(keyword, utf8.decode(inflate(data.subarray(sep + 2))));
      } else {
        const compressed = data[sep + 1] === 1;
        let p = sep + 3;
        while (p < data.length && data[p] !== 0) p += 1;
        p += 1;
        while (p < data.length && data[p] !== 0) p += 1;
        const text = data.subarray(p + 1);
        out.set(keyword, utf8.decode(compressed ? inflate(text) : text));
      }
    } catch {
      // A damaged chunk is skipped; another chunk may still hold the card.
    }
  }
  return out;
}

function textChunk(keyword: string, value: string): Uint8Array {
  const body = new Uint8Array([
    ...new TextEncoder().encode(`${keyword}\0`),
    ...new TextEncoder().encode(value),
  ]);
  const out = new Uint8Array(12 + body.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, body.length);
  out.set(new TextEncoder().encode("tEXt"), 4);
  out.set(body, 8);
  view.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
  return out;
}

/** A copy of the PNG with these text chunks set, replacing any text chunk with the same keyword. */
export function writePngText(png: Uint8Array, entries: Record<string, string>): Uint8Array {
  const replace = new Set(Object.keys(entries));
  const parts: Uint8Array[] = [png.subarray(0, 8)];
  let ended = false;
  for (const chunk of chunks(png)) {
    if (chunk.type === "IEND") {
      for (const [k, v] of Object.entries(entries)) parts.push(textChunk(k, v));
      parts.push(png.subarray(chunk.start, chunk.end));
      ended = true;
      break;
    }
    if (chunk.type === "tEXt" || chunk.type === "zTXt" || chunk.type === "iTXt") {
      const sep = chunk.data.indexOf(0);
      if (sep > 0 && replace.has(latin1.decode(chunk.data.subarray(0, sep)))) continue;
    }
    parts.push(png.subarray(chunk.start, chunk.end));
  }
  if (!ended) throw new Error("The PNG file has no end");
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
