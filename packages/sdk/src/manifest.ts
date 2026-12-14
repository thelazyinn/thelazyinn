/** Follows semver. Until 1.0, a minor version may break addons. */
export const SDK_API_VERSION = "0.2.0" as const;

/**
 * What an addon may ask for besides the tools, slots and panel its manifest lists.
 *
 * - `chat:read`: read each story you open, and its characters
 * - `chat:write`: add messages to the open story, marked with the addon's name
 * - `prompt`: change what the AI is told, choose who speaks, or stop a reply
 * - `ai:helper`, `ai:main`: ask the helper or main model, which can cost money
 * - `lorebooks:*`, `presets:*`: read, or change and delete
 * - `network`: connect to the sites in `hosts`
 */
export const ADDON_PERMISSIONS = [
  "chat:read",
  "chat:write",
  "prompt",
  "ai:helper",
  "ai:main",
  "lorebooks:read",
  "lorebooks:write",
  "presets:read",
  "presets:write",
  "network",
] as const;
export type AddonPermission = (typeof ADDON_PERMISSIONS)[number];

export const ADDON_SLOTS = ["memory", "catalog"] as const;
export type AddonSlot = (typeof ADDON_SLOTS)[number];

/** `manifest.json` in the addon's package. */
export interface AddonManifest {
  /** Matches `^[a-z0-9][a-z0-9.-]{1,63}$`. `thelazyinn.` is reserved. */
  readonly id: string;
  readonly name: string;
  readonly version: string;
  /** The SDK versions it works with, such as `^0.2.0`. */
  readonly sdkVersion: string;
  /** Raise this when saved state changes shape, and register `inn.state.onUpgrade`. */
  readonly stateVersion?: number;
  readonly description?: string;
  readonly author?: string;
  readonly homepage?: string;
  readonly license?: string;
  /** `lucide:<name>`, `emoji:<char>` or `asset:<path>`. */
  readonly icon?: string;
  readonly permissions?: readonly AddonPermission[];
  /** `api.example.com` or `*.example.com`. Only `https`. Needs `network`. */
  readonly hosts?: readonly string[];
  /** Every tool the AI can call. A tool that isn't listed can't be registered. */
  readonly tools?: readonly {
    readonly name: string;
    readonly label: string;
    readonly description: string;
  }[];
  readonly slots?: readonly AddonSlot[];
  /** Only with `panel.js`. */
  readonly panel?: { readonly title: string; readonly fitsPhone: boolean };
}
