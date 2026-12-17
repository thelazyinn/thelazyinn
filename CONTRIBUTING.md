# Contributing

Thanks for helping. This is an early project, so small, focused changes are the easiest to review.

## Set up

You need Node 22 or newer and pnpm 10.

```bash
pnpm install
pnpm dev            # web app at http://localhost:1420
pnpm verify         # the full check: boundaries, lint, types, tests, build
```

Useful smaller commands:

| Need | Run |
| :--- | :--- |
| One test file | `pnpm vitest run <path>` |
| Lint and format files you touched | `pnpm biome check --write <paths>` |
| Types only | `pnpm typecheck` |
| Desktop app on a build | `pnpm build`, then `pnpm --filter @thelazyinn/inn desktop` |
| End-to-end check | `pnpm --filter @thelazyinn/inn e2e` (after `pnpm build`) |

## Before you open a pull request

- Run `pnpm verify`. CI runs the same command.
- Keep the change to one thing. Every changed line should trace to what the pull request says it does.
- Open work-in-progress pull requests as **Drafts**; mark **Ready for review** for the initial CodeRabbit PR review (or comment `@coderabbitai review` on the PR).
- Batch follow-up changes (~5–6 commits) instead of triggering on every push, then comment `@coderabbitai review` on the pull request for an incremental pass.
- Add or update a test. For a bug, write the test first and see it fail.
- Tests must not use the internet or a paid AI service. Use the fake providers.
- Do not turn off lint or type rules to get a green check. Fix the code.
- Ask before adding a dependency, and say why no existing one fits.

## Rules of the codebase

- `apps/inn/src`, `packages/core`, `packages/sdk` and the addons run in a browser. No Node-only imports. Device features go through `@thelazyinn/platform`.
- `packages/sdk` is MIT and must not depend on the app. Bundled addons may import only `@thelazyinn/sdk`. `pnpm check:boundaries` enforces this.
- Keys never reach addons, logs or backups in plain text.
- Every package has a `README.md` and an `AGENTS.md`. Read the ones on the path to the files you change.
- Keep comments rare. Say why, not what.

## Reporting problems

Open a GitHub issue with the steps, what you expected, what happened, and your device. Never paste an API key. For a security problem, do not open a public issue. Use GitHub's private vulnerability report on the repository.

## Licence

By contributing you agree your work is released under the licence of the package you change: AGPL-3.0-or-later, or MIT for `packages/sdk`. We do not ask for a contributor agreement.

The reasons behind the main technical choices are in [docs/decisions.md](./docs/decisions.md).
