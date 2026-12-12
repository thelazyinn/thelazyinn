import type { LazyInnAPI } from "./api.js";

export const SDK_API_VERSION = "0.1.0" as const;

/**
 * "chat:read" is required for inn.chats reads, turn hooks, prompt injectors, slot components that
 * receive a message, and "turn:delta" / "turn:completed" events.
 *
 * It is not required for swappable slot providers, which receive chat data through the slot they
 * declare in capabilities.slots once the user selects them, or for tools and slash commands, which
 * receive participant details but no stored messages.
 */
export type AddonPermission =
  | "ai:utility"
  | "ai:primary"
  | "presets:write"
  | "lorebooks:write"
  | "chat:read"
  | "chat:write"
  | "secrets:read"
  | "network";

export type SwappableSlotKind = "stt" | "tts" | "image" | "memory" | "sync" | "catalog";

export type UIMountSlot =
  | "chat.overlay"
  | "chat.background"
  | "chat.composer.above"
  | "chat.drawer"
  | "chat.header.actions"
  | "chat.message.actions"
  | "chat.message.footer"
  | "settings.section";

export interface AddonManifest {
  /** Reverse-DNS or scoped ID matching ^[a-z0-9][a-z0-9.-]{1,63}$. */
  readonly id: string;
  readonly name: string;
  readonly version: string;
  /** Compatible SDK semver range or exact version, e.g. "^0.1.0". */
  readonly sdkVersion: string;
  readonly description?: string;
  readonly author?: string;
  readonly homepage?: string;
  readonly license?: string;
  /** Format: "emoji:<char>" | "lucide:<name>" | "asset:<relative-path>". */
  readonly icon?: string;
  /** Relative path to single-file CJS bundle for external addons (defaults to "main.js"). */
  readonly main?: string;
  /** Optional relative path to external addon CSS file auto-mounted on enable. */
  readonly styles?: string;
  /** Static capability declarations shown at install time and enforced at runtime by Core. */
  readonly capabilities?: {
    readonly permissions?: readonly AddonPermission[];
    readonly slots?: readonly SwappableSlotKind[];
    readonly uiMounts?: readonly UIMountSlot[];
    readonly providesTools?: boolean;
    readonly providesHooks?: boolean;
  };
}

export type Disposable = () => void;
export type CleanupFn = () => void | Promise<void>;

export type AddonEntrypoint = (
  inn: LazyInnAPI,
) => void | CleanupFn | Promise<void> | Promise<CleanupFn | undefined>;

export interface AddonDefinition {
  readonly manifest: AddonManifest;
  readonly register: AddonEntrypoint;
}

/** Define a typed addon descriptor with its manifest and registration entrypoint. */
export function defineAddon(definition: AddonDefinition): AddonDefinition {
  return definition;
}
