import { defineAddon, SDK_API_VERSION } from "@thelazyinn/sdk";

export const presetSmithAddon = defineAddon({
  manifest: {
    id: "thelazyinn.preset-smith",
    name: "Preset Smith",
    version: "0.1.0",
    sdkVersion: SDK_API_VERSION,
    description: "Skill and helper agent for converting SillyTavern presets into lazyinn-preset/v1",
  },
  register: () => {},
});
