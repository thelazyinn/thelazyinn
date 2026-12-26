# AGENTS.md — `@thelazyinn/inn`

Package-specific rules for `apps/inn`.

## Hard Rules
- **Calm Chat-First Responsive Shell:**
  - Mobile (`< 768px`): 5 bottom tabs outside chat (**Stories**, **Library**, **Discover**, **Addons**, **Settings**); an open story has the whole screen, with swipe-to-dismiss bottom sheets (`@base-ui/react/drawer`) for controls and addons.
  - Desktop (`>= 1024px`): Left nav rail (`LazyInnIcon` at top, Settings pinned to bottom) + collapsible story list (`Cmd+B`) + centered story canvas + **closed-by-default** docked right drawer (`Cmd+\`), `Cmd+K` quick switcher, `Cmd+,` Settings.
- **Visual Identity & Craft Guardrails (Anti-AI-Slop):**
  - The rules below are the short version of the design language. With tracker access, also read its Design language page before changing a screen.
  - **Tokens only (no hard-coded colors or Tailwind `dark:`):** All colors come from `--inn-*` / `--color-*` tokens in `src/index.css` (mode switching uses `:root[data-mode="light"]`, not `.dark`). Colour never carries meaning alone.
  - **Concentric nested corners:** `outer radius = inner radius + padding` (e.g. `rounded-2xl` 16px + `p-2` 8px → `rounded-lg` 8px; `rounded-xl` 12px + `p-1` 4px → `rounded-lg` 8px).
  - **Accessible states & controls:** Don't nest `<button>` inside `<button>` (use sibling controls or stretched links); design empty, loading, failed, and long-text states; reuse existing `Sheet`, `Menu`, `Field`, `Button`, `IconButton`, and `ModelPicker` primitives.
  - Preserve the brand lockup (`LazyInnIcon` + `LazyInnWordmark`), 8 OKLCH palettes with OKLAB-derived tonal surfaces (`color-mix(in oklab, ...)` — not `in oklch` with neutrals), dual-engine typography (independent UI font/density + Story reading font/size), 3 selectable chat styles (**Bubbles**, **Novel**, **Tavern Script**), GFM `RichMarkdown` prose with coloured dialogue, 2:3 `Portrait` thumbnails for characters, and 1:1 circular `Avatar` tokens for personas.
  - **Sizing discipline:** Always use explicit `Button` (`xs`/`sm`/`md`/`lg`) and `IconButton` (`xs`/`sm`/`md`) size tiers; keep Lucide stroke width at `1.75`; pair `tabular-nums` on every dynamic counter/timestamp and `min-w-0` on truncated flex children.
  - **Text sizes:** use `text-tiny`, `text-xs`, `text-label`, `text-sm`, `text-lead`, `text-base`, `text-xl` and `text-display`, never pixels, so they follow the device and the density. Fixed column widths are in `rem`. Smaller controls for a mouse use `pointer-fine:`, not `md:`, because tablets are wide too.
  - **Surface & motion restraint:** Prefer tonal surfaces and hairline dividers over card-in-card nesting or pill-soup; no purple/neon gradients, no `transition-all`, no `h-screen` (use `h-dvh`), no transparent glass over scrolling prose; respect `prefers-reduced-motion` and Forced Colors Mode.
- **Sync is shown in every build** (`SHOW_SYNC` in `src/lib/sync.ts`). `LAZYINN_SYNC=0 pnpm build` hides it. A delete prompt for something that syncs sets `isShared`.
- **Addons never run in the page:** Their code runs in closed-off frames. Draw only the plain data they send, through `AddonView`, in the places `PartSlot` marks (`AddonDraw.tsx`). Never render addon text as HTML, and never load a picture from an address an addon gives.
- **One way to the engine:** Screens use `ask`, `useQuery` and `useEngineEvent` from `src/lib/engine.ts`, and show failures through `attempt` or `describeError`. No direct database calls.
- **Zero Node imports in `src/`:** Everything under `apps/inn/src` runs inside a browser/WebView. Native capabilities route exclusively through `@thelazyinn/platform`.
