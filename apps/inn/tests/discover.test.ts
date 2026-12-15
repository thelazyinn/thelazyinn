import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readPackage } from "../../../packages/core/src/addons/package";
import { checkAddress, sha256Hex } from "../src/screens/addons/download";
import {
  DEFAULT_REGISTRY,
  fetchItemFile,
  isNewer,
  matches,
  parseRegistry,
  type RegistryItem,
  resolveFile,
} from "../src/screens/discover/registry";

const good = {
  id: "a",
  kind: "character",
  name: "A",
  author: "me",
  summary: "s",
  tags: ["cozy"],
  version: "1.0.0",
  license: "CC0-1.0",
  file: "files/a.json",
  sha256: "a".repeat(64),
  size: 3,
};
const base = "https://example.com/registry/index.json";

afterEach(() => vi.unstubAllGlobals());

describe("registry", () => {
  it("points at this repository's registry folder by default", () => {
    expect(DEFAULT_REGISTRY).toMatch(
      /^https:\/\/raw\.githubusercontent\.com\/[\w.-]+\/[\w.-]+\/main\/registry\/index\.json$/,
    );
  });

  it("keeps good items and drops bad ones", () => {
    const registry = parseRegistry({
      schemaVersion: "lazyinn-registry/v1",
      items: [
        good,
        { ...good, id: "b", file: "../escape.json" },
        { ...good, id: "c", sha256: "zz" },
      ],
    });
    expect(registry.items.map((i) => i.id)).toEqual(["a"]);
    expect(() => parseRegistry({ schemaVersion: "other", items: [] })).toThrow();
  });

  it("keeps files inside the registry's own folder", () => {
    expect(resolveFile(base, "files/a.json").href).toBe(
      "https://example.com/registry/files/a.json",
    );
    expect(() => resolveFile(base, "https://evil.example/x.json")).toThrow();
    expect(() => resolveFile(base, "../other.json")).toThrow();
  });

  it("compares versions and searches", () => {
    expect(isNewer("1.0.0", "1.0.1")).toBe(true);
    expect(isNewer("1.2.0", "1.10.0")).toBe(true);
    expect(isNewer("2.0.0", "1.9.9")).toBe(false);
    const item = parseRegistry({ schemaVersion: "lazyinn-registry/v1", items: [good] })
      .items[0] as RegistryItem;
    expect(matches(item, "COZY")).toBe(true);
    expect(matches(item, "dragon")).toBe(false);
  });

  it("uses a file only when its size and hash match, and refuses otherwise", async () => {
    const bytes = new TextEncoder().encode("abc");
    const item = { ...good, sha256: await sha256Hex(bytes) } as RegistryItem;
    const answer = (body: Uint8Array) => vi.fn(async () => new Response(new Blob([body])));
    vi.stubGlobal("fetch", answer(bytes));
    expect(await fetchItemFile(base, item)).toEqual(bytes);
    vi.stubGlobal("fetch", answer(new TextEncoder().encode("abd")));
    await expect(fetchItemFile(base, item)).rejects.toThrow(/doesn't match/);
  });

  it("only allows https links without a password", () => {
    expect(() => checkAddress("http://example.com/a.zip")).toThrow();
    expect(() => checkAddress("https://user:pw@example.com/a.zip")).toThrow();
    expect(() => checkAddress("nonsense")).toThrow();
    expect(checkAddress("https://example.com/a.zip").host).toBe("example.com");
  });

  it("ships a valid registry index with thumbnails and SDK 0.3 addon manifests", () => {
    const root = resolve(import.meta.dirname, "../../..");
    const raw = JSON.parse(readFileSync(resolve(root, "registry/index.json"), "utf8"));
    const registry = parseRegistry(raw);
    expect(registry.items.length).toBeGreaterThanOrEqual(6);
    for (const item of registry.items) {
      expect(item.thumbnail).toBeTruthy();
      expect(item.thumbnailSha256).toMatch(/^[0-9a-f]{64}$/);
    }
    const addon = registry.items.find((item) => item.kind === "addon");
    expect(addon).toBeDefined();
    if (!addon) throw new Error("expected addon item");
    const bytes = new Uint8Array(readFileSync(resolve(root, "registry", addon.file)));
    const unpacked = readPackage(bytes);
    expect(unpacked.manifest.worksIn.length).toBeGreaterThan(0);
    expect(unpacked.manifest.sdkVersion).toContain("0.3");
  });
});
