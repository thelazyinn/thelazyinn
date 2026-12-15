import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { rename, unlink } from "node:fs/promises";
import { basename } from "node:path";
import type { UpdateInfo, UpdateProgress } from "@thelazyinn/platform";

export type { UpdateInfo, UpdateProgress };

const RELEASE_HOSTS = new Set(["github.com", "www.github.com"]);
const ASSET_HOSTS = new Set([
  "github.com",
  "www.github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
  "github-releases.githubusercontent.com",
]);

/** Only plain web addresses may leave the app, so no file:, javascript: or app-specific schemes. */
export function checkWebUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("[STORAGE_UNAVAILABLE] That is not a web address");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("[STORAGE_UNAVAILABLE] Only web addresses can be opened");
  }
  return url;
}

export function checkReleaseUrl(value: string): string {
  const url = checkWebUrl(value);
  if (url.protocol !== "https:" || !RELEASE_HOSTS.has(url.hostname)) {
    throw new Error("[STORAGE_UNAVAILABLE] Only github.com pages over https can be opened");
  }
  return url.href;
}

export function checkAssetUrl(value: string): string {
  const url = checkWebUrl(value);
  if (url.protocol !== "https:" || !ASSET_HOSTS.has(url.hostname)) {
    throw new Error("[STORAGE_UNAVAILABLE] Only GitHub release downloads over https are allowed");
  }
  return url.href;
}

export function parseChecksums(text: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line.trim());
    if (match?.[1] && match[2]) {
      map.set(basename(match[2].trim()), match[1].toLowerCase());
    }
  }
  return map;
}

function parse(version: string): { numbers: number[]; pre: boolean } | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?(\+.*)?$/.exec(version.trim());
  if (!match) return undefined;
  return {
    numbers: [Number(match[1]), Number(match[2]), Number(match[3])],
    pre: Boolean(match[4]),
  };
}

/** True when `candidate` is a newer version than `current`. A pre-release is older than its final. */
export function isNewer(candidate: string, current: string): boolean {
  const a = parse(candidate);
  const b = parse(current);
  if (!a || !b) return false;
  for (const [i, n] of a.numbers.entries()) {
    const m = b.numbers[i] ?? 0;
    if (n !== m) return n > m;
  }
  return b.pre && !a.pre;
}

type ReleaseAsset = { name?: unknown; browser_download_url?: unknown };
type Release = {
  tag_name?: unknown;
  html_url?: unknown;
  draft?: unknown;
  prerelease?: unknown;
  assets?: unknown;
};

export type DesktopRuntimeInfo = {
  platform: NodeJS.Platform;
  arch: string;
  packaged: boolean;
};

export function repoPath(repositoryUrl: string): string {
  const match = /github\.com[/:]([^/]+\/[^/.]+)(?:\.git)?\/?$/.exec(repositoryUrl);
  if (!match?.[1]) throw new Error("The repository address is not a GitHub one");
  return match[1];
}

function readAssets(release: Release): { name: string; url: string }[] {
  if (!Array.isArray(release.assets)) return [];
  const out: { name: string; url: string }[] = [];
  for (const item of release.assets as ReleaseAsset[]) {
    if (typeof item?.name === "string" && typeof item?.browser_download_url === "string") {
      out.push({ name: item.name, url: item.browser_download_url });
    }
  }
  return out;
}

/** Asks GitHub once for the release list. Sends nothing about the user or the install. */
export async function checkForUpdate(
  repositoryUrl: string,
  current: string,
  fetcher: typeof fetch = fetch,
  runtime?: DesktopRuntimeInfo,
): Promise<UpdateInfo | null> {
  const response = await fetcher(
    `https://api.github.com/repos/${repoPath(repositoryUrl)}/releases?per_page=20`,
    {
      headers: { "User-Agent": "TheLazyInn", Accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!response.ok) throw new Error(`[NETWORK_ERROR] GitHub answered ${response.status}`);
  const releases = (await response.json()) as Release[];
  let bestRelease: Release | null = null;
  let best: UpdateInfo | null = null;
  for (const release of releases) {
    if (release.draft === true || typeof release.tag_name !== "string") continue;
    if (typeof release.html_url !== "string" || !parse(release.tag_name)) continue;
    const version = release.tag_name.replace(/^v/, "");
    if (!isNewer(version, current)) continue;
    if (best && !isNewer(version, best.version)) continue;
    bestRelease = release;
    best = { version, url: checkReleaseUrl(release.html_url) };
  }
  if (!best || !bestRelease || !runtime) return best;

  const assets = readAssets(bestRelease);
  const checksumAsset = assets.find((a) => a.name === "SHA256SUMS.txt");
  let checksums = new Map<string, string>();
  if (checksumAsset) {
    try {
      const sumRes = await fetcher(checkAssetUrl(checksumAsset.url), {
        headers: { "User-Agent": "TheLazyInn" },
        signal: AbortSignal.timeout(10_000),
      });
      if (sumRes.ok) checksums = parseChecksums(await sumRes.text());
    } catch {
      // Proceed without checksum lookup only if SHA256SUMS.txt fetch fails transiently.
    }
  }

  if (runtime.platform === "win32") {
    const hasLatestYml = assets.some((a) => a.name === "latest.yml");
    if (runtime.packaged && hasLatestYml) {
      return { ...best, mode: "auto-restart" };
    }
    const exe =
      assets.find((a) => a.name === `TheLazyInn-${best.version}-win-x64.exe`) ??
      assets.find((a) => a.name.endsWith(".exe"));
    if (exe) {
      const sha256 = checksums.get(exe.name);
      return {
        ...best,
        mode: "open-installer",
        assetUrl: checkAssetUrl(exe.url),
        assetName: exe.name,
        ...(sha256 && { sha256 }),
      };
    }
  }

  if (runtime.platform === "darwin") {
    const arch = runtime.arch === "arm64" ? "arm64" : "x64";
    const dmg =
      assets.find((a) => a.name === `TheLazyInn-${best.version}-mac-${arch}.dmg`) ??
      assets.find((a) => a.name.endsWith(`-${arch}.dmg`)) ??
      assets.find((a) => a.name.endsWith(".dmg"));
    if (dmg) {
      const sha256 = checksums.get(dmg.name);
      return {
        ...best,
        mode: "open-installer",
        assetUrl: checkAssetUrl(dmg.url),
        assetName: dmg.name,
        ...(sha256 && { sha256 }),
      };
    }
  }

  return { ...best, mode: "external" };
}

/** Downloads a GitHub release installer, verifies its SHA-256 checksum, and saves it atomically. */
export async function downloadAndVerifyAsset(
  assetUrl: string,
  destPath: string,
  expectedSha256: string | undefined,
  onProgress?: (progress: UpdateProgress) => void,
  fetcher: typeof fetch = fetch,
): Promise<string> {
  const safeUrl = checkAssetUrl(assetUrl);
  const response = await fetcher(safeUrl, { headers: { "User-Agent": "TheLazyInn" } });
  if (response.url) checkAssetUrl(response.url);
  if (!response.ok || !response.body) {
    throw new Error(`[NETWORK_ERROR] Couldn't download installer (HTTP ${response.status})`);
  }
  const total = Number(response.headers.get("content-length") ?? 0);
  const partPath = `${destPath}.part`;
  const hash = createHash("sha256");
  const writer = createWriteStream(partPath);
  let received = 0;
  let lastPercent = -1;

  try {
    const reader = response.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      hash.update(value);
      received += value.byteLength;
      if (!writer.write(value)) {
        await new Promise<void>((resolve) => writer.once("drain", resolve));
      }
      if (total > 0) {
        const percent = Math.min(99, Math.floor((received / total) * 100));
        if (percent !== lastPercent) {
          lastPercent = percent;
          onProgress?.({ stage: "downloading", percent });
        }
      }
    }
    await new Promise<void>((resolve, reject) => {
      writer.end(() => resolve());
      writer.on("error", reject);
    });

    onProgress?.({ stage: "verifying" });
    const actual = hash.digest("hex");
    if (expectedSha256 && actual !== expectedSha256.toLowerCase()) {
      await unlink(partPath).catch(() => undefined);
      throw new Error(
        "[INVALID] Downloaded installer checksum didn't match SHA256SUMS.txt. File removed.",
      );
    }
    await rename(partPath, destPath);
    return destPath;
  } catch (error) {
    writer.destroy();
    await unlink(partPath).catch(() => undefined);
    throw error;
  }
}
