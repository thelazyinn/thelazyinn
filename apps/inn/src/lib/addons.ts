import moodTrackerCode from "@thelazyinn/addon-mood-tracker/main.js?raw";
import moodTracker from "@thelazyinn/addon-mood-tracker/manifest.json";
import moodStyle from "@thelazyinn/addon-mood-tracker/mood.css?raw";
import moodFrame from "@thelazyinn/addon-mood-tracker/mood.js?raw";
import type { BundledAddon } from "@thelazyinn/core";

/** Built as single files first (`pnpm build` in packages/addons), and run closed off like any other. */
export const BUNDLED_ADDONS: readonly BundledAddon[] = [
  {
    manifest: moodTracker,
    main: moodTrackerCode,
    frames: { mood: { js: moodFrame, css: moodStyle, wasm: false } },
    // It asks the user's own AI once more for every reply.
    isOffAtFirst: true,
  },
];
