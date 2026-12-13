import { describe, expect, it } from "vitest";
import {
  checkForUpdate,
  checkReleaseUrl,
  checkWebUrl,
  isNewer,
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
  });
});
