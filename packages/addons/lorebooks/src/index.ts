import { defineAddon, SDK_API_VERSION } from "@thelazyinn/sdk";

export const lorebooksAddon = defineAddon({
  manifest: {
    id: "thelazyinn.lorebooks",
    name: "Lorebooks",
    version: "0.1.0",
    sdkVersion: SDK_API_VERSION,
    description: "Standalone and card-embedded World Info with preTurn keyword injection",
  },
  register: () => {},
});
