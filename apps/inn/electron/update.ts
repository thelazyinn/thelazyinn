export type UpdateInfo = { version: string; url: string };

const RELEASE_HOSTS = new Set(["github.com", "www.github.com"]);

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

type Release = { tag_name?: unknown; html_url?: unknown; draft?: unknown; prerelease?: unknown };

export function repoPath(repositoryUrl: string): string {
  const match = /github\.com[/:]([^/]+\/[^/.]+)(?:\.git)?\/?$/.exec(repositoryUrl);
  if (!match?.[1]) throw new Error("The repository address is not a GitHub one");
  return match[1];
}

/** Asks GitHub once for the release list. Sends nothing about the user or the install. */
export async function checkForUpdate(
  repositoryUrl: string,
  current: string,
  fetcher: typeof fetch = fetch,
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
  let best: UpdateInfo | null = null;
  for (const release of releases) {
    if (release.draft === true || typeof release.tag_name !== "string") continue;
    if (typeof release.html_url !== "string" || !parse(release.tag_name)) continue;
    const version = release.tag_name.replace(/^v/, "");
    if (!isNewer(version, current)) continue;
    if (best && !isNewer(version, best.version)) continue;
    best = { version, url: checkReleaseUrl(release.html_url) };
  }
  return best;
}
