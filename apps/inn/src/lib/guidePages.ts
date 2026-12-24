/** The pages of the online guide that the app links to. A test checks that each one exists. */
export const GUIDE_PAGES = [
  "appearance",
  "backups-and-devices",
  "characters-and-personas",
  "connecting-ai",
  "dictation",
  "discover",
  "getting-started",
  "importing-cards-and-presets",
  "lorebooks",
  "memory",
  "models",
  "pictures",
  "presets",
  "reading-aloud",
  "story-panel",
  "sync",
  "troubleshooting",
  "usage",
  "using-addons",
  "writing-a-story",
] as const;
export type GuidePage = (typeof GUIDE_PAGES)[number];
