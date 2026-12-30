# AGENTS.md — `@thelazyinn/site`

Package-specific rules for `apps/site`.

Every page shares the paper inn's colours and type. Where a rule below names the landing page, it also covers `/features`, `/download` and `/changelog`; `DESIGN.md` has the details.

## Hard Rules
- **Static files only (one narrow exception):** every page is static with no login, no analytics, no cookies, and no third-party scripts, fonts or pictures loaded from another address. `localStorage` may hold the docs' light or dark choice and nothing else. The only server code allowed is `api/drive/*`, a stateless Google Drive OAuth helper that keeps no data, cookies, or logs.
- **Works without JavaScript:** every page reads fully with scripts off. Scripts only add the download button's system check, the docs' light and dark button, and the landing page's rooms, which are plain sections with pictures without them.
- **One look:** the site has its own colours and doesn't follow the app's eight looks. They live in `art/draw.mjs`, `src/landing/paper.css` and, for the docs, the top of `src/styles/docs.css`. Only the docs have a light and a dark mode.
- **Words are page text:** never put words inside a picture. Art is drawn by hand or by code and bundled with the site: no third-party script or CDN, and no emoji or Unicode glyphs as icons (the docs use `Icon.astro`). The landing page's art is drawn in code, then baked into pictures by `art/bake.mjs`: change the drawing and bake again, never edit the pictures.
- **Honest copy:** list only what is built and tested. A menu or footer link goes in `src/site.ts` only once the page it points to exists. No Windows download until Windows has been tested.
- **Calm motion:** scrolling is never taken over, and `prefers-reduced-motion` is respected. On the landing page scrolling only walks between rooms; things inside a room move when somebody touches them.
- **Quiet until touched:** no sound before a visitor's first click, and a mute button in reach. Sounds are made in code, never downloaded.
- **Browser purity:** nothing here imports from `node:*` at runtime in the browser, and the SDK, core and app packages are never imported.
- **No tracking on the site:** leave Vercel Web Analytics and Speed Insights off. The sign-in helper in `api/drive` may add to the anonymous totals in `apps/counter`, and nothing else is counted. What is counted is listed on the privacy page; change both together.

## Design Rules
Read `DESIGN.md` before adding a section or a component. The short version:
- **No eyebrows or section numbers** above headings. A heading stands alone.
- **No card grids** of equal icon, heading and text boxes, and no box inside a box.
- **Keep the docs easy to read:** a few paper touches in the header, menu and notes, and nothing behind the text.
- **Type:** Caprasimo for headings, Nunito Sans for everything else. In the docs, only the page title, h2 and the menu's group names are Caprasimo.
- **Brand name:** write `The&nbsp;Lazy&nbsp;Inn` inside `translate="no"`. Use curly quotes and `…`.
