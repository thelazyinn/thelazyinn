/** Addons that ship inside the app. Only these may run without the user approving them. */
export const BUNDLED_ADDON_IDS: readonly string[] = ["thelazyinn.rpg-tools"];

/** Addons that shipped with the app until it could do their work itself. */
export const RETIRED_ADDON_IDS: readonly string[] = [
  "thelazyinn.lorebooks",
  "thelazyinn.preset-smith",
];
