# `@thelazyinn/addon-preset-smith`

Bundled first-party **Preset Smith** addon for **THE LAZY INN**.

## What it does
- An Addons page (`inn.pages.add`, `worksIn: ["page"]`) takes a SillyTavern or NemoEngine preset `.json` and converts it, with no AI, into a `lazyinn-preset/v1` preset: prompts and their order become blocks, optional prompts become switches, history stays in place, post-history instructions go after it, and character markers become template variables.
- Macros that have no match here are removed and listed. Anything else left out is listed too.
- The result is checked with `inn.library.presets.validate` and saved through `inn.library.presets.save`.
- "Tidy up with AI" (optional, uses your main model and can cost money) asks for a better-grouped preset, checks it, and retries up to twice. If it fails, the plain conversion is kept.

Built strictly against `@thelazyinn/sdk`. Entry: `src/index.ts`; conversion: `src/convert.ts`.
