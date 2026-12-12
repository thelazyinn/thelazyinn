# CLAUDE.md

@AGENTS.md

`AGENTS.md` holds the project rules and is shared with other agents. This file only adds what is specific to Claude Code. Put new project rules there, not here.

## Starting a session

1. Read the latest entry and the open questions in `.lazyinn-dev/memory/SESSION_LOG.md`, then the current phase in `.lazyinn-dev/docs/roadmap.md`.
2. Read `.lazyinn-dev/memory/DECISIONS.md` before proposing anything that touches architecture. Don't reopen a locked decision without new evidence; if you have some, name the decision number and the evidence.
3. Check the notes against `git log` and `git status`. If they disagree, trust the repo and correct the notes.

`.lazyinn-dev/` is git-ignored, so a fresh worktree or cloud session won't have it. If it is missing, say so instead of guessing at project state.

## Working through a phase

- Agree a short plan and what "done" means before writing code, and split any phase too large to review in one sitting.
- Prove risky assumptions about native plugins, streaming or storage with a small throwaway spike before locking an interface around them.
- Mark a phase done in the roadmap only after `pnpm verify` passes and the user has accepted it.

## Commands

| Need | Run |
| :--- | :--- |
| One test file | `pnpm vitest run <path>` |
| Lint and format only what you touched | `pnpm biome check --write <paths>` (`pnpm format` rewrites the whole repo) |
| Final gate, with log | `set -o pipefail; pnpm verify 2>&1 \| tee .lazyinn-dev/logs/build.log` |

- Tests and typecheck resolve workspace packages to `src/`, so no build is needed first. Only `pnpm verify` exercises the built `dist/`.
- For UI changes, also run the app and look at it at mobile and desktop widths. Passing checks don't show that a screen works.

## Subagents

`AGENTS.md` section 3 says when to use a Goldfish reviewer. Start it as a fresh agent, never a fork: a fork inherits this conversation.

## Public and private files

Tracked files, including this one, are written for a public repository. Keep business plans, unreleased strategy and session notes in `.lazyinn-dev/`.
