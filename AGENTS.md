# AGENTS.md — THE LAZY INN

Rules for AI agents and contributors. `CLAUDE.md` and `.gemini/settings.json` point here. Each package has its own `AGENTS.md` and `README.md`; read the ones on the path to the files you change.

## Public and private

- **In this repository:** everything needed to build, change and review the code. How it works is in `docs/architecture.md`, why in `docs/decisions.md`, how to contribute in `CONTRIBUTING.md`.
- **In the maintainer's private tracker (project `LAZY`):** ideas, roadmap, specs still being discussed, launch and business notes. Nothing from it goes into tracked files, issues or pull requests unless the maintainer says so, because this repository is public.
- A technical decision that changes how code should be written goes into `docs/decisions.md` in the same pull request.
- `.lazyinn-dev/` holds older private notes. It stays git-ignored.

**If you have the tracker** (maintainer's sessions), read its Rules page before starting and follow the issue you were given. If you were given a tracker issue and can't reach the tracker, say so and stop rather than guessing what it says.

**If you don't** (contributors), this repository and its GitHub issues are all you need.

## Commands

| Need | Run |
| :--- | :--- |
| Full check, same as CI | `pnpm verify` |
| App-only build (skips Astro site) | `pnpm build:app` |
| One test file | `pnpm vitest run <path>` |
| Lint and format files you touched | `pnpm biome check --write <paths>` (`pnpm format` rewrites the whole repo) |
| Web app | `pnpm dev` |

- Tests and typecheck use each package's `src/`, so no build is needed first. Only `pnpm verify` checks the built `dist/`. Use `pnpm build:app` when iterating on the app or E2E without touching `apps/site`. `pnpm typecheck` caches incremental info in `node_modules/.cache/tsc` (`pnpm typecheck:clean` forces a cold pass).
- For UI changes, also run the app and look at it at mobile and desktop widths, because passing checks don't show that a screen works.
- Verify storage, streaming and build changes against the real thing (a clean build, rows read back, a real stream), not only mocks.
- When you report done, show the output of the check that proves it.
- Run anything that may take over a minute (e2e, `pnpm verify`, native builds, CI) in the background and wait for its completion notice. Don't `sleep` and check again: fixed sleeps either waste time or wake too early.

## How to work with the maintainer

- A question gets an answer before any edit. On feedback, say whether you agree before saying what you changed.
- Ask when the answer changes product behaviour, a public API, user data or security, or is hard to undo. Otherwise pick the sensible option and say which.
- Point out a simpler approach, unnecessary complexity, or running costs when you see them.
- Build what was asked. Suggest extras instead of adding them.
- At the start of a discussion, answer from what you already have. Research when asked or when you hit a real unknown.
- Test risky assumptions about native plugins, streaming or storage with a throwaway spike before building an interface on them.

## Code

- Surface failures from storage, migrations, secrets and native bridges as typed errors that reach the screen. Only the addon isolation boundary catches and reports an addon's fault.
- A bug fix starts with a test that fails.
- Tests wait for the event or poll with a deadline, never sleep, and never use the internet or a paid AI service.
- Fix the code instead of silencing a check (suppressions, `.skip`, `.only`, `any`, weaker assertions).
- Ask before adding a dependency, and say why no existing one fits.
- Keep comments rare. Say why, not what.

## What the app must stay

- **Local first.** Core runs on the device with no login and no server of ours.
- **A calm roleplay app**, not a dashboard or a general assistant.
- **The SDK is MIT** and never depends on the app, native code or Node. Bundled addons use only the public SDK, so we use the same boundary outside authors do.
- **Browser and WebView safe.** Core, SDK, addons and UI import nothing from Node. Device features go through `@thelazyinn/platform`.
- **Keys stay secret.** Encrypted on the device, never visible to addons, logs or plain backups, and no dependence on the OS keychain. On phones and the web the app's page adds the key to a request; on desktop only the main process does.
- **Stories are trees in the database.** It is the source of truth for branches, several participants and state rollback on swipes.
- **The engine changes state through typed tool calls**, never by parsing tags out of prose. The one tag it reads is `<sfx: …>`, which only plays a sound and changes nothing. Core assembles prompts with a cache-friendly prefix; addons add context only at the extension points.

## Git and safety

- Changes you didn't make belong to the maintainer or another session. Leave them, and ask if they collide with yours.
- Don't use `git reset --hard`, `git checkout .`, `git clean -fd`, `git stash`, `git add -A`, `git add .`, `--no-verify` or force push: they lose or bundle up other people's work.
- Commit and push only when asked, with exact paths and no AI attribution lines.
- `main` takes changes only through a pull request with passing checks.
- `packages/knapsync` is a separate public repository that knows nothing about this app. Run `git submodule update --init` in each new checkout. To change it, push there first, then commit the new link here.
- Never print environment dumps or secret values.
- `../the-lazy-inn` and `../lazyinn-cloud` are old projects kept for reference. Don't change them.

## Review

Before locking a public contract, or signing off security-sensitive code, a database migration or a large diff, have a fresh agent with no conversation history review only that document or diff. Ask it to first restate what the change does, since a wrong summary is a finding too, and check each finding against the code.
