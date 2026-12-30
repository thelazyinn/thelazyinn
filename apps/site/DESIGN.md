# Design: the inn of many windows

The site is one inn at night, and it is dark only: there is no light mode. Visitors can still pick any of the eight looks, which change the colours of the night. Every lit window shows a different story, because the app can hold any kind of story. Warm, quiet, storybook. It is not a dashboard and not a template.

## The paper inn

The landing page, `/features`, `/download` and `/changelog` are a paper pop-up book, drawn with thick ink lines like the app's own small drawings. It has one full-colour look and doesn't follow the eight looks. Privacy, Terms and the docs still have the older night look, and everything after this section is about them.

- **Eight rooms, one night.** Front door, hallway, common room, library, supper table, studio, bedroom, morning. Scrolling walks through a door cut in the page. Each room shows one part of the app through household things, never app screenshots or invented characters.
- **Things to touch.** Every room has something to pick up and put where it belongs, and something to tap. Nothing inside a room is driven by scrolling. A held thing follows the hand, but turns and settles twelve times a second, like stop-motion.
- **Type.** Caprasimo for headings, Nunito Sans for everything else.
- **Paper tags hint, they don't instruct.** "Someone dropped this", not "Drag the coat". They come out one at a time, are pinned to their thing so they move and grow with it, and stay away once it is used.
- **Signs on the door frame.** "Go in" and "Go back" do what scrolling does. Furniture stands up only after you have stepped inside.
- **Words arrive with the pencil.** A speech bubble is written letter by letter in time with its sound. No writing sound without writing.
- **The bookshelf.** The last room holds every feature, one book for each group, with the words in `src/data/features.ts`. A book opens as a spread over the room and has its own address.
- **Plainer pages** (`/download`, `/changelog`) use the same paper, colours and wallpaper with one still picture, and no canvas.
- **Light to run.** No live SVG filters or CSS animations: paper, shadows and wobble are baked into pictures, one canvas draws them, a resting room redraws six times a second, and it stops when hidden or left alone. Check idle CPU after changing the engine.
- **For everybody.** Every thing is a real button, and Enter does what dragging does. Reduced motion cuts between rooms. Without scripts, each room is a section with a still picture.
- **Files.** `art/draw.mjs` (drawings), `art/bake.mjs` (makes the pictures, needs Chrome), `src/landing/rooms.ts` (what things do and say), `inn.ts` (the engine), `sound.ts`, `landing.css`.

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

## Motion

Quiet and slow, never taking over scrolling.
- Blocks fade up once as they scroll into view (`.reveal`, added by the script, so the page reads fine without it).
- Interactions use short ease-out transitions. Never `transition: all`.
- `prefers-reduced-motion` turns it all off (the `alive` class is never added).

## Web basics

`viewport-fit=cover` and safe-area insets, `touch-action: manipulation` on controls, visible `:focus-visible`, `scroll-margin-top` on anchors, preloaded fonts, a `theme-color` that follows the look, forced-colors support.
