# Contributing

Thanks for helping. This is an early project, so small, focused changes are the easiest to review.

## Set up

You need Node 22 or newer and pnpm 10.

`packages/knapsync` is a git submodule. Without the first command below it stays empty. Run it again when a pull changes it, and in each new worktree. Changes to knapsync go to [its own repository](https://github.com/thelazyinn/knapsync).

```bash
git submodule update --init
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
- Add or update a test. For a bug, write the test first and see it fail.
- Tests must not use the internet or a paid AI service. Use the fake providers.
- Do not turn off lint or type rules to get a green check. Fix the code.
- Ask before adding a dependency, and say why no existing one fits.

## Rules of the codebase

- `apps/inn/src`, `packages/core`, `packages/sdk` and the addons run in a browser. No Node-only imports. Device features go through `@thelazyinn/platform`.
- `packages/sdk` is MIT and must not depend on the app. Bundled addons may import only `@thelazyinn/sdk`. `pnpm check:boundaries` enforces this.
- Keys never reach addons, logs or backups in plain text.
- Every package has a `README.md` and an `AGENTS.md`. Read the ones on the path to the files you change. Before you change a screen, also read [apps/inn/DESIGN.md](./apps/inn/DESIGN.md).
- Keep comments rare. Say why, not what.

## Adding an AI service

Each service has one adapter in `packages/core/src/services`. The screens, the model lists and the settings follow from it, so there is nothing to change in the app.

1. Open an issue first, with a link to the service's official API documentation.
2. Check that the service accepts calls from a web page. If it doesn't, say so in the issue, because the web version of the app can't use it.
3. Write the adapter: name, address, where to get a key, and how to read its model lists. Reuse the readers in `models.ts` when the service copies OpenAI.
4. Add a job, such as `pictures`, only when it works from start to end. What a service offers in the app follows from the jobs it has.
5. Say what each model is for (`can`). Leave out models the app can't use, such as upscalers and batch models.
6. Add the adapter to `ADAPTERS` in `adapters.ts`, and a real example of its model list to `LISTS` in `packages/core/tests/services.test.ts`. The shared tests then check it like every other service.
7. Try it with a real key in the app, and say in the pull request what you tried. Never paste a key.

## Reporting problems

Open a GitHub issue with the steps, what you expected, what happened, and your device. Never paste an API key. For a security problem, do not open a public issue. Use GitHub's private vulnerability report on the repository.

## Licence

By contributing you agree your work is released under the licence of the package you change: AGPL-3.0-or-later, or MIT for `packages/sdk` and `packages/knapsync`. We do not ask for a contributor agreement.

The reasons behind the main technical choices are in [docs/decisions.md](./docs/decisions.md).
