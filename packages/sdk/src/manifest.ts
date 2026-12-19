/** Follows semver. Until 1.0, a minor version may break addons. */
export const SDK_API_VERSION = "0.4.1" as const;

export const PERMISSIONS = [
  "story.read",
  "story.write",
  "chat.control",
  "chat.look",
  "prompt",
  "ai",
  "library.read",
  "library.write",
  "network",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const SLOTS = ["memory", "catalog", "image", "sync"] as const;
export type Slot = (typeof SLOTS)[number];

export const WORKS_IN = ["story", "page"] as const;
export type WorksIn = (typeof WORKS_IN)[number];

/** `manifest.json` in the addon's package. */
export interface Manifest {
  id: string;
  name: string;
  version: string;
  sdkVersion: string;
  stateVersion?: number;
  description?: string;
  author?: string;
  homepage?: string;
  license?: string;
  icon?: string;
  /** Where it works. An addon without "story" never appears in a story. */
  worksIn: WorksIn[];
  permissions?: Permission[];
  hosts?: string[];
  tools?: { name: string; label: string; description: string }[];
  /** Styles for the app's own chat, as a CSS file. Needs `chat.look`. Reaches only the chat. */
  chatCss?: string;
  /** Font files from the package, for `Look.font`. `chatCss` can use them by name too. */
  fonts?: { name: string; file: string }[];
  /**
   * Its own drawings. Each runs in a closed-off frame, with any CSS it likes. `file` is one
   * ES module whose default export comes from `defineFrame`.
   */
  frames?: { id: string; file: string; css?: string; wasm?: boolean }[];
  slots?: Slot[];
  /** Other addons it reads from or calls. Installed together unless `optional`. */
  requires?: { id: string; version: string; optional?: boolean }[];
}
