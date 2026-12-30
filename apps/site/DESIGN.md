# Design: the inn of many windows

The site is one inn at night, and it is dark only: there is no light mode. Visitors can still pick any of the eight looks, which change the colours of the night. Every lit window shows a different story, because the app can hold any kind of story. Warm, quiet, storybook. It is not a dashboard and not a template.

## Colour

Colours come from the app's eight looks (`packages/core/src/themes/palettes.json`) through `src/data/themes.ts`. Any element can wear a look with `data-theme` and `data-mode`. Use the `--inn-*` names and `color-mix(in oklab, …)` for tints. Never paste a colour value.

Scene colours (`--lamp`, `--sky-top`, `--wall`, `--roof` and friends) are derived from the same palette, so the inn changes with the look.

## Type

| Role | Font | Notes |
| :--- | :--- | :--- |
| Display (h1) | Literata, upright | `clamp(2.75rem, 8.4vw, 6rem)`, tracking -0.035em |
| Headings (h2) | Literata, italic | `text-wrap: balance` |
| Story text, body | Literata | 1.0625rem, line height 1.65 (light) or 1.72 (dark) |
| Interface text, buttons, labels | Nunito Sans | 0.8125rem and up |

Measure stays between 45 and 75 characters. Numbers use `tabular-nums`.

## Shapes and surfaces

- Radii: `--r-sm`, `--r-md`, `--r-lg`.
- Shadows have an offset and a blur. No glow halos, no blur or glass effects, no gradient text.
- Paper grain on the page background (an inline SVG noise).
- App pieces are `.page` (a plain page with a `.story-title`) or `.sheet`. They are never windows.

## Layout

Sections change shape: a split with text and a page, a flipped split, a pinned notice board, rule-separated rows (`.terms`), three type-led columns. The hero scene runs the full width and the chat page overlaps its ground.

## Bloom and grain

- A fixed grain layer (`body::after`, the inline noise, `overlay` blend) sits over the whole page.
- Soft glows (`.bloom` sections, the hero horizon, lit windows, the moon, the primary button) use `--bloom`, which is the look's primary mixed with the lamp colour.
- A faint glow follows the pointer (`.aura`), on devices with a pointer only.

## Art and the page

The art has no frame. The inn has no sky or ground block: stars and the moon live in the hero (`Sky.astro`), and the scene fades out at its edges with a mask, so it melts into the page.

## Motion

Quiet and slow, never taking over scrolling.
- The hero windows light up in sequence once the house is on screen (`.lit`, set by an observer), then flicker very slightly.
- Stars twinkle and the chimney smoke drifts.
- Hero layers (stars, moon, hills, inn, pines, ground) move a few pixels with the pointer and with scroll (`--mx`, `--my`, `--sc`, set on `[data-hero]`, read by `.px` and `.sky-layer`).
- Each section gets `--p` (0 to 1 as it crosses the screen) and `--s` (how settled it is). Pieces react: bloom drifts, pages float a little, key tags slide in, notes drop and straighten, signs slide, the data arrow draws, role icons turn, the door glows. A thin lamp-coloured line under the header shows how far down the page you are.
- Blocks fade up once as they scroll into view (`.reveal`, added by the script, so the page reads fine without it).
- Interactions use short ease-out transitions. Never `transition: all`.
- `prefers-reduced-motion` turns it all off (the `alive` class is never added).

## Artwork

Drawn in SVG by hand or code and bundled: `InnScene`, `StoryWindows`, `DoorScene`, `Win` (one lit window per story: train, tower, ship, lens, boat, key), `Ornament`, `ServiceGrid` key tags and `Icon`. Each scene defines the `#lamp-glow` gradient, so keep only one scene with that id per page.

## Inn touches

The app is called an inn, so small hotel and motel details carry the theme, always drawn in code and never as words inside a picture: a door-hanger tag on the last-call door, fireflies drifting in the grass, a faint old-hotel wallpaper behind the notice board, notes that look like guest-book pages (ruled lines, margin, hand-drawn underline), a room key in the section dividers, key-tag shapes for AI services, and a corkboard for pinned notes.

## Web basics

`viewport-fit=cover` and safe-area insets, `touch-action: manipulation` on controls, visible `:focus-visible`, `scroll-margin-top` on anchors, preloaded fonts, a `theme-color` that follows the look, forced-colors support.
