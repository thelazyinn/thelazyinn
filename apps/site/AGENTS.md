# AGENTS.md — `@thelazyinn/site`

Package-specific rules for `apps/site`.

## Hard Rules
- **Static files only (one narrow exception):** every page is static with no login, no analytics, no cookies, and no third-party scripts, fonts or pictures loaded from another address. `localStorage` may hold the visitor's chosen look and nothing else. The only server code allowed is `api/drive/*`, a stateless Google Drive OAuth helper that keeps no data, cookies, or logs.
- **Works without JavaScript:** every page reads fully with scripts off. Scripts only add the download button's system check, the look picker, the slider, the story paths and the reading-style buttons.
- **Same look as the app:** use the `--inn-*` colour names and the eight looks from `packages/core/src/themes/palettes.json`. Never copy colour values by hand.
- **Words are page text:** never put words inside a picture. Illustrations are built from HTML and SVG so they stay sharp and change with the look. Art is drawn by hand or by code and bundled with the site: no third-party script or CDN, and no emoji or Unicode glyphs as icons (use `Icon.astro`).
- **Honest copy:** list only what is built and tested. A menu or footer link goes in `src/site.ts` only once the page it points to exists. No Windows download until Windows has been tested.
- **Calm motion:** scrolling is never taken over, and `prefers-reduced-motion` is respected.
- **Browser purity:** nothing here imports from `node:*` at runtime in the browser, and the SDK, core and app packages are never imported (only the palette JSON is read at build time).
- **No tracking on the site:** leave Vercel Web Analytics and Speed Insights off. The sign-in helper in `api/drive` may add to the anonymous totals in `apps/counter`, and nothing else is counted. What is counted is listed on the privacy page; change both together.

## Design Rules
`DESIGN.md` holds the tokens, type roles and the inn scene. Before adding a section or a component, read it. The short version:
- **No eyebrows or section numbers** above headings. A heading stands alone.
- **No card grids** of equal icon, heading and text boxes, and no box inside a box. Vary the layout from section to section.
- **No app-window chrome** (title bar, traffic-light dots). App pieces are plain pages with a storybook title.
- **Dark only:** there is no light mode. Looks change the night's colours, nothing more.
- **Subtle motion only:** windows lighting, twinkling stars, pointer and scroll parallax in the hero, fade-up reveals, section reactions driven by `--p` and `--s`. Never call `scrollIntoView` from scroll handlers: it cancels the browser's smooth scroll. Everything is skipped under `prefers-reduced-motion`, and pages read fully without the script.
- **Type:** Lora for the story and headings, Plus Jakarta Sans for interface text. Body is at least 1rem, headings use `text-wrap: balance`.
- **Brand name:** write `The&nbsp;Lazy&nbsp;Inn` inside `translate="no"`. Use curly quotes and `…`.
- **Page colour:** the script in `Base.astro` keeps `<meta name="theme-color">` in step with the chosen look.
- **Art has no frame:** scenes fade into the page background with masks. No hard-edged blocks of art.
