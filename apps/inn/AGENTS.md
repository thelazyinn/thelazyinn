# AGENTS.md — `@thelazyinn/inn`

Package-specific rules for `apps/inn`.

## Hard Rules
- **Calm Chat-First Responsive Shell:**
  - Mobile (`< 768px`): 4 bottom tabs outside chat (**Stories**, **Library**, **Discover**, **Settings**); an open story has the whole screen, with bottom sheets for controls and addons.
  - Desktop (`>= 1024px`): Collapsible left rail/chat list + centered 65–75ch story canvas + **closed-by-default** pinnable right drawer (`Cmd+\`), `Cmd+B` Zen mode, `Cmd+,` Settings.
- **Visual Consistency:** Preserve the 8 OKLCH palettes, dual-engine typography, `react-markdown` prose with coloured dialogue, 2:3 character portraits, and 1:1 circular persona avatars.
- **Addons never run in the page:** Their code runs in closed-off frames. Draw only the plain data they send, through `AddonView`, in the places listed in `AddonPlace`. Never render addon text as HTML, and never load a picture from an address an addon gives.
- **One way to the engine:** Screens use `ask`, `useQuery` and `useEngineEvent` from `src/lib/engine.ts`, and show failures through `attempt` or `describeError`. No direct database calls.
- **Zero Node imports in `src/`:** Everything under `apps/inn/src` runs inside a browser/WebView. Native capabilities route exclusively through `@thelazyinn/platform`.
