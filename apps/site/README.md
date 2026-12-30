# `@thelazyinn/site`

The Lazy Inn website. Plain static files built with [Astro](https://astro.build): no server, no login, no tracking, no cookies.

## Pages

- `/` is the landing page, a paper inn you walk through by scrolling.
- `/features` is the same inn, starting at the bookshelf in the last room. Each group of features is a book with its own link (`/features#story`, `/features#addons`, and so on).
- `/download` is the platform download page linking to the latest GitHub Release installers and web app.
- `/privacy` and `/terms` are the Privacy Policy and Terms of Service pages.
- `/docs` is the Starlight documentation area (Using the app + Building addons for SDK 0.3.0), with offline Pagefind search and static plain-text endpoints at `/docs/llms.txt` and `/docs/llms-full.txt`.

Copy and plan: `.lazyinn-dev/docs/landing-page.md`, `features-page.md` and `website.md`. The `.lazyinn-dev/` folder is not in git.

## Development

```bash
pnpm --filter @thelazyinn/site dev      # http://localhost:4321
pnpm --filter @thelazyinn/site build    # writes dist/
pnpm --filter @thelazyinn/site preview  # serves dist/
```

## Where things are

- `src/site.ts`: addresses, the menu and the footer links. Add a link here once the page it points to exists.
- `src/data/themes.ts`: the eight looks, read from `packages/core/src/themes/palettes.json` so the site and the app can't drift apart.
- `src/styles/global.css`: the app's colour names (`--inn-*`), the type, and the shared pieces.
- `art/` and `src/landing/`: the paper inn, for the landing page, features, download and changelog. `Paper.astro` is the frame all of them share. After changing `art/draw.mjs`, run `node art/bake.mjs` here (needs Chrome) to make its pictures again.
- `src/data/features.ts`: every feature, one book for each group. `src/data/releases.ts`: the changelog.
- `src/components/`: the parts the older-looking pages (privacy, terms, docs) share.

## Deploying

Vercel (Decision #135). Leave Web Analytics and Speed Insights off: the site promises no tracking.

The sign-in helper adds to the anonymous totals in `apps/counter` when `COUNT_URL` and `COUNT_KEY` are set, and counts nothing without them.
