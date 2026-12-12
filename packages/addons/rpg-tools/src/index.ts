import { defineAddon, SDK_API_VERSION } from "@thelazyinn/sdk";

export const rpgToolsAddon = defineAddon({
  manifest: {
    id: "thelazyinn.rpg-tools",
    name: "RPG Dice & Tracker",
    version: "0.1.0",
    sdkVersion: SDK_API_VERSION,
    description: "Inline pi-agent-core dice & state tools with branch-anchored swipe rollback",
  },
  register: () => {},
});
