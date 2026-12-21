---
name: update-docs
description: Bring the website, docs site, README and changelog up to date with what changed since the last docs update. Use when the user asks to update the docs or website for new work, to write the changelog for a release, or to bump the app version for a release. Works from commit messages and PR descriptions, not from reading code.
---

# Update the docs and website

Turn recent commits and PRs into accurate public docs. This repo is public, so write for users, not for developers, and keep business plans and session notes out.

Read `apps/site/AGENTS.md` and `apps/site/DESIGN.md` before editing anything under `apps/site`. They hold hard rules (honest copy, no eyebrows, no card grids, no emoji icons, `The&nbsp;Lazy&nbsp;Inn` inside `translate="no"`, curly quotes).

## 1. Find what changed (no code reading)

Don't read source code. Use commit messages and PR text only.

1. **Baseline.** The last docs update is the newest commit that touched the changelog:
   `git log -1 --format='%h %ad %s' --date=short -- apps/site/src/pages/changelog.astro`
   Confirm it with the user if it looks wrong. Also run `git tag --sort=creatordate | tail -5` and `gh release list --limit 5`.
2. **Commits.** `git log <baseline>..HEAD --no-merges --format='=== %h %ad %s%n%b' --date=short`
3. **PRs.** Open and recently merged: `gh pr list --state all --limit 30 --json number,title,state,mergedAt,headRefName`, then `gh pr view <n> --json body --jq .body` for each one that is new since the baseline.
4. **Which release each change belongs to.** `git log <tag>..<tag> --no-merges --format='%h %s'` between tags. Anything after the newest tag is unreleased.
5. Read each PR's *Not checked* / *Not tested* section. It limits what you may claim.

Skip internal work: CI, review-bot config, refactors, tests, lint, dependency bumps, and anything the commit says is groundwork only.

## 2. Sort the changes

For each user-visible change decide:
- **Big** (a new capability a person would notice and tell a friend about), or **small** (a comfort, a fix, a tweak).
- Which places need it (the checklist in step 3).

Don't guess UI labels. Use only button and menu names that appear in a commit message or PR. If a label is unknown, describe the action in plain words.

## 3. Update checklist

Tick off each, skip what doesn't apply.

**Changelog** (`apps/site/src/data/releases.ts`, shown by `changelog.astro` and, after an update, inside the app): add or edit an entry in the `releases` array, newest first. Fields: `id`, `name`, `date`/`dateLabel` (omit both for unreleased work; the tag is `v` plus `name`), `note`, `lead` (one warm sentence), `big` (`[bold title, sentence]` pairs), `small` (one line each), optional `heads` (an honest caveat). Handwritten tone, plain words, no jargon. Older entries stay as they are.

**Features page** (`apps/site/src/pages/features.astro`): add or extend a `<Group>` and add it to the `groups` list when it is new. Remove anything from the `notYet` list that now exists. Update the meta `description` if a headline area is new. A visual mock must be built from HTML and CSS using `--inn-*` tokens, with no words inside the art.

**Landing page** (`apps/site/src/pages/index.astro`): only for headline features. The "rest of the good stuff" board has fixed notes (`n1`…`n5`) positioned in CSS. Adding a note means adding its placement in both the mobile and the 52rem layout.

**Docs guides** (`apps/site/src/content/docs/docs/guide/*.md`): put each feature in the guide where a person would look for it, or add a new guide. Fix anything that is now stale (tab names, menu names, SDK versions). A new guide also needs entries in:
- `apps/site/astro.config.mjs` sidebar
- `apps/site/src/content/docs/docs/index.md` link list
- `ORDER` in `apps/site/src/pages/docs/llms-full.txt.ts`

**Addon docs**: only when the SDK changed (`packages/sdk`). Keep the SDK version consistent in `docs/index.md`, `astro.config.mjs` (description and sidebar badge), `README.md` (SDK sections and docs table), and `llms.txt.ts`/`llms-full.txt.ts` if they name a version.

**README** (`README.md`): the "Why" bullets, tour, docs table, SDK sections and roadmap checkboxes. Tick a roadmap item only when it has shipped.

**Architecture** (`docs/architecture.md`): only for data model, slot or sandbox changes. State only what a PR or commit says. Don't guess column names.

## 4. Releasing a version (only when the user says so)

If the user is cutting a release, ask which number if they haven't said (use a minor bump for a new feature set, a patch for fixes). Then change:

- `apps/inn/package.json` `version`. This is the single source: the release workflow builds the tag from it, and the Android version code is derived from it.
- Nothing else holds the app version: `apps/site/src/site.ts` reads it from `apps/inn/package.json`. The download links therefore point at the new version as soon as the site deploys, so they 404 until the release workflow finishes. Warn the user about the ordering.
- The changelog entry in `apps/site/src/data/releases.ts`: `name`, `date`, `dateLabel`, `note`. A test fails if the version in `package.json` has no entry.

Do not create the tag or release. The release is a manual `workflow_dispatch` of `.github/workflows/release.yml`, run by the user.

## 5. Honesty and tone

- List only what is built and tested. If a PR says a path is untested (a provider, a platform), say so in a `heads` caveat or leave it out. Don't list Windows-specific claims beyond what the PRs support.
- Plain, short sentences. Speak to the person using the app. No "leverage", no marketing filler.
- Say where something is on by default or off by default, and where it costs money.
- Mention a trade-off (for example, loading a card picture contacts the host) when it matters to privacy.

## 6. Check and report

1. Build the site once: `pnpm --filter @thelazyinn/site build`. If the `pnpm` shim is broken, run `cd apps/site && node_modules/.bin/astro build`. A broken sidebar slug or content error fails here.
2. `git status` and `git diff --stat`. Every change should trace to a user-visible change. Do not commit or push unless asked. If the working tree is on a branch under review, say so.
3. Report briefly: what changed, which files, every assumption (version number, release date, wording you could not verify), and anything the user should check by eye on the site.
