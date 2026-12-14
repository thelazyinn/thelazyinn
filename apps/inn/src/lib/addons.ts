import lorebooksCode from "@thelazyinn/addon-lorebooks/main.js?raw";
import lorebooks from "@thelazyinn/addon-lorebooks/manifest.json";
import presetSmithCode from "@thelazyinn/addon-preset-smith/main.js?raw";
import presetSmith from "@thelazyinn/addon-preset-smith/manifest.json";
import rpgToolsCode from "@thelazyinn/addon-rpg-tools/main.js?raw";
import rpgTools from "@thelazyinn/addon-rpg-tools/manifest.json";
import type { BundledAddon } from "@thelazyinn/core";

/** Built as single files first (`pnpm build` in packages/addons), and run closed off like any other. */
export const BUNDLED_ADDONS: readonly BundledAddon[] = [
  { manifest: lorebooks, main: lorebooksCode },
  { manifest: rpgTools, main: rpgToolsCode },
  { manifest: presetSmith, main: presetSmithCode },
];
