import rpgToolsCode from "@thelazyinn/addon-rpg-tools/main.js?raw";
import rpgTools from "@thelazyinn/addon-rpg-tools/manifest.json";
import type { BundledAddon } from "@thelazyinn/core";

/** Built as single files first (`pnpm build` in packages/addons), and run closed off like any other. */
export const BUNDLED_ADDONS: readonly BundledAddon[] = [{ manifest: rpgTools, main: rpgToolsCode }];
