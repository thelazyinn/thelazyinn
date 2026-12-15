export const SITE = {
  name: "The Lazy Inn",
  url: "https://thelazyinn.app",
  repo: "https://github.com/thelazyinn/thelazyinn",
  releases: "https://github.com/thelazyinn/thelazyinn/releases",
  web: "https://web.thelazyinn.app",
  sdk: "https://github.com/thelazyinn/thelazyinn/tree/main/packages/sdk",
} as const;

export const NAV = [
  { label: "Features", href: "/features", icon: "blocks" },
  { label: "GitHub", href: SITE.repo, icon: "branch" },
] as const;

export const FOOTER = [
  { label: "Features", href: "/features" },
  { label: "Download", href: SITE.releases },
  { label: "GitHub", href: SITE.repo },
] as const;
