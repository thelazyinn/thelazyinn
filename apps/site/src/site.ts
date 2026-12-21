import app from "../../inn/package.json";

export const SITE = {
  name: "The Lazy Inn",
  version: app.version,
  url: "https://thelazyinn.app",
  download: "/download",
  repo: "https://github.com/thelazyinn/thelazyinn",
  releases: "https://github.com/thelazyinn/thelazyinn/releases",
  web: "https://web.thelazyinn.app",
  sdk: "https://github.com/thelazyinn/thelazyinn/tree/main/packages/sdk",
} as const;

export const RELEASE_TAG = `v${SITE.version}`;
export const RELEASE_URL = `${SITE.releases}/tag/${RELEASE_TAG}`;
export const releaseAsset = (file: string): string =>
  `${SITE.releases}/download/${RELEASE_TAG}/${file}`;

export const NAV = [
  { label: "Features", href: "/features", icon: "blocks" },
  { label: "Docs", href: "/docs", icon: "page" },
  { label: "Changelog", href: "/changelog", icon: "list" },
  { label: "GitHub", href: SITE.repo, icon: "branch" },
] as const;

export const FOOTER = [
  { label: "Features", href: "/features" },
  { label: "Docs", href: "/docs" },
  { label: "Changelog", href: "/changelog" },
  { label: "Download", href: SITE.download },
  { label: "Privacy", href: "/privacy" },
  { label: "Terms", href: "/terms" },
  { label: "GitHub", href: SITE.repo },
] as const;
