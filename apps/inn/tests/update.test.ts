import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkAssetUrl,
  checkForUpdate,
  checkReleaseUrl,
  checkWebUrl,
  downloadAndVerifyAsset,
  isNewer,
  parseChecksums,
  repoPath,
} from "../electron/update.js";

const repo = "https://github.com/thelazyinn/thelazyinn.git";
const answer =
  (body: unknown, status = 200) =>
  async () =>
    new Response(JSON.stringify(body), { status });

describe("update check", () => {
  it("compares versions", () => {
    expect(isNewer("0.2.0", "0.1.0")).toBe(true);
    expect(isNewer("0.1.0", "0.1.0")).toBe(false);
    expect(isNewer("0.1.0-beta.1", "0.1.0")).toBe(false);
    expect(isNewer("0.1.0", "0.1.0-beta.1")).toBe(true);
    expect(isNewer("junk", "0.1.0")).toBe(false);
  });

  it("finds the repository path", () => {
    expect(repoPath(repo)).toBe("thelazyinn/thelazyinn");
    expect(() => repoPath("https://example.com/a/b")).toThrow();
  });

  it("returns the newest release and skips drafts", async () => {
    const found = await checkForUpdate(
      repo,
      "0.1.0",
      answer([
        { tag_name: "v0.9.0", html_url: "https://github.com/a/b/releases/tag/v0.9.0", draft: true },
        { tag_name: "v0.2.0", html_url: "https://github.com/a/b/releases/tag/v0.2.0" },
        { tag_name: "v0.3.0", html_url: "https://github.com/a/b/releases/tag/v0.3.0" },
      ]),
    );
    expect(found).toEqual({ version: "0.3.0", url: "https://github.com/a/b/releases/tag/v0.3.0" });
  });

  it("returns null when nothing is newer and fails loudly on errors", async () => {
    expect(await checkForUpdate(repo, "0.3.0", answer([]))).toBeNull();
    await expect(checkForUpdate(repo, "0.1.0", answer({}, 403))).rejects.toThrow("NETWORK_ERROR");
  });

  it("rejects a release page that is not on github.com", async () => {
    await expect(
      checkForUpdate(
        repo,
        "0.1.0",
        answer([{ tag_name: "v0.2.0", html_url: "https://evil.test/x" }]),
      ),
    ).rejects.toThrow("github.com");
  });

  it("only opens web addresses", () => {
    expect(checkWebUrl("http://localhost:1234/").hostname).toBe("localhost");
    for (const bad of ["file:///etc/passwd", "javascript:alert(1)", "vscode://x", "nope"]) {
      expect(() => checkWebUrl(bad)).toThrow();
    }
    expect(checkReleaseUrl("https://github.com/a/b/releases")).toContain("github.com");
    expect(() => checkReleaseUrl("http://github.com/a")).toThrow();
    expect(() => checkReleaseUrl("https://github.com.evil.test/a")).toThrow();
    expect(checkAssetUrl("https://objects.githubusercontent.com/file.dmg")).toContain(
      "githubusercontent.com",
    );
    expect(() => checkAssetUrl("https://evil.example/file.dmg")).toThrow();
  });

  it("parses SHA256SUMS.txt and selects platform update mode", async () => {
    const hash = "a".repeat(64);
    const map = parseChecksums(`${hash}  TheLazyInn-0.2.0-mac-arm64.dmg\n`);
    expect(map.get("TheLazyInn-0.2.0-mac-arm64.dmg")).toBe(hash);

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("SHA256SUMS.txt")) {
        return new Response(`${hash}  TheLazyInn-0.2.0-mac-arm64.dmg\n`, { status: 200 });
      }
      return new Response(
        JSON.stringify([
          {
            tag_name: "v0.2.0",
            html_url: "https://github.com/thelazyinn/thelazyinn/releases/tag/v0.2.0",
            assets: [
              {
                name: "TheLazyInn-0.2.0-mac-arm64.dmg",
                browser_download_url:
                  "https://github.com/thelazyinn/thelazyinn/releases/download/v0.2.0/TheLazyInn-0.2.0-mac-arm64.dmg",
              },
              {
                name: "latest.yml",
                browser_download_url:
                  "https://github.com/thelazyinn/thelazyinn/releases/download/v0.2.0/latest.yml",
              },
              {
                name: "SHA256SUMS.txt",
                browser_download_url:
                  "https://github.com/thelazyinn/thelazyinn/releases/download/v0.2.0/SHA256SUMS.txt",
              },
            ],
          },
        ]),
        { status: 200 },
      );
    };

    const mac = await checkForUpdate(repo, "0.1.0", mockFetch, {
      platform: "darwin",
      arch: "arm64",
      packaged: true,
    });
    expect(mac?.mode).toBe("open-installer");
    expect(mac?.assetName).toBe("TheLazyInn-0.2.0-mac-arm64.dmg");
    expect(mac?.sha256).toBe(hash);

    const win = await checkForUpdate(repo, "0.1.0", mockFetch, {
      platform: "win32",
      arch: "x64",
      packaged: true,
    });
    expect(win?.mode).toBe("auto-restart");
  });

  it("verifies SHA-256 on downloaded installer and deletes mismatched files", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lazyinn-update-"));
    try {
      const payload = new TextEncoder().encode("installer-bytes");
      const goodHash = createHash("sha256").update(payload).digest("hex");
      const fakeFetch: typeof fetch = async () =>
        new Response(payload, {
          status: 200,
          headers: { "content-length": String(payload.byteLength) },
        });
      const okDest = join(dir, "ok.dmg");
      await downloadAndVerifyAsset(
        "https://github.com/thelazyinn/thelazyinn/releases/download/v0.2.0/ok.dmg",
        okDest,
        goodHash,
        undefined,
        fakeFetch,
      );
      expect(readFileSync(okDest).toString()).toBe("installer-bytes");

      const badDest = join(dir, "bad.dmg");
      await expect(
        downloadAndVerifyAsset(
          "https://github.com/thelazyinn/thelazyinn/releases/download/v0.2.0/bad.dmg",
          badDest,
          "0".repeat(64),
          undefined,
          fakeFetch,
        ),
      ).rejects.toThrow("checksum");
      expect(existsSync(badDest)).toBe(false);
      expect(existsSync(`${badDest}.part`)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
