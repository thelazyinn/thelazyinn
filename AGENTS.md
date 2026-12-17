# AGENTS.md — THE LAZY INN

Single source of truth for AI agents and contributors (`CLAUDE.md` and `.gemini/settings.json` point here). Package-specific contracts live in each package's `AGENTS.md` and `README.md`; detailed schemas and locked decisions live in `docs/architecture.md` and `.lazyinn-dev/memory/DECISIONS.md`.

---

## 1. Authority Order & Session Context

When sources conflict, follow this strict order:
1. Explicit current user decision
2. Local decisions log (`.lazyinn-dev/memory/DECISIONS.md`)
3. Architecture docs (`docs/architecture.md`)
4. Target package `AGENTS.md`
5. Existing code

- **Fast first response on kickoffs & discussions:** On session start or a phase kickoff, orient from `.lazyinn-dev/` session memory (skip `.lazyinn-dev/logs/` unless debugging a failure), then respond immediately with the phase goal and first question/proposal — never spend minutes silently crawling packages before replying.
- **Edit-time package context:** Only when about to edit or create files in a subdirectory, read the `README.md` and `AGENTS.md` files along the path to that target directory.
- An explicit user decision overrides this document. Confirm first only if following it would be destructive, hard to reverse, or weaken security or licensing; otherwise proceed and name the rule being set aside.
- Record each decision in `DECISIONS.md` when it is made. After meaningful work, log what happened and any open questions in `.lazyinn-dev/memory/SESSION_LOG.md`, and save verification output to `.lazyinn-dev/logs/build.log`. Phase status lives only in `.lazyinn-dev/docs/roadmap.md`; don't repeat it elsewhere. Never remove `.lazyinn-dev/` from `.gitignore` or commit its contents.

---

## 2. Think Before Coding, Rigor & Pragmatism

**Don't hide assumptions or confusion. Surface tradeoffs.**
- Ask when the answer would change product behavior, a public API, user data, security, or anything hard to reverse. Otherwise pick the sensible option, state the assumption, and continue.
- If a request has several plausible meanings that lead to different work, present them — don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- When the user asks a question, answer it first before making edits or running implementation commands.
- When responding to user feedback or an analysis, explicitly say whether you agree or disagree before saying what you changed.
- **Honest Rigor (No Sycophancy):** Stress-test ideas, strategies, and opinions before affirming them. Put real problems first and back them with evidence; when an idea is sound, say so plainly and don't invent objections. When corrected, state the corrected logic directly — no apologies, no flattery.
- **Research & compare when needed:** For non-trivial architectural or tooling choices, present concise side-by-side trade-offs (pros, cons, gotchas, clear recommendation) one decision at a time. Do **not** launch unprompted web searches or broad multi-file audits on a kickoff turn — ask/propose first, and run research only when asked or when hitting a concrete unknown.
- **Indie-pragmatism check:** Flag unnecessary complexity, operational/moderation overhead, legal bureaucracy, or fragile cross-platform native hassle and propose simpler alternatives.

---

## 3. Independent Review (Goldfish & CodeRabbit)

- **Goldfish (in-session):** The main agent does the work itself; delegate only when output would flood its context. Run a fresh contextless agent (never a fork), given *only* the document or diff and its referenced sources, before locking a public contract and before signing off security-sensitive code, database schema/migration changes, or a large diff (skip for routine changes). For documents, require `What this proposes` and `How the existing system works, per this document` (2–5 sentences each; a wrong paraphrase is a finding). Check every finding against the code before acting.
- **CodeRabbit pre-PR CLI (optional):** `pnpm verify` is the local gate; run `coderabbit review --agent` selectively on non-trivial diffs before opening a PR (respect the post-trial 3/hr CLI limit—never re-run CLI for incremental PR follow-ups).
- **CodeRabbit on GitHub PRs:** Open WIP PRs as **Drafts** (`drafts: false` skips them) and mark **Ready for review** for the initial PR review (on `<10`-star public repos after the trial, click **Trigger review** or comment `@coderabbitai review` if held for manual trigger). `.coderabbit.yaml` pauses after that initial review (`auto_pause_after_reviewed_commits: 1`); batch follow-up fixes (~5–6 commits), then comment `@coderabbitai review` (or `@coderabbitai full review` after rebases/squashes) on the PR—or trigger manually from GitHub anytime. Keep `CI / verify`, not `CodeRabbit`, as the required check.

---

## 4. Simplicity, Surgical Changes & Read-First Discipline

**Minimum code that solves the problem. Nothing speculative.**
- Work strictly one phase at a time. No features beyond what was asked. Avoid creative additions unless explicitly requested.
- No abstractions for single-use code. No "flexibility" or "configurability" that wasn't requested. No error handling for impossible scenarios. If you write 200 lines and it could be 50, rewrite it.
- Prioritize code correctness and clarity. Speed and efficiency are secondary priorities unless otherwise specified.

**Touch only what you must. Clean up only your own mess.**
- Don't "improve" adjacent code, comments, or formatting. Don't refactor things that aren't broken. Match existing style, even if you'd do it differently.
- Remove imports, variables, or functions that YOUR changes made unused. If you notice unrelated dead code, mention it — don't delete it.
- Always ask before removing functionality or code that appears intentional.
- No repo-wide search/replace scripts; keep edits small and reviewable. **The test: Every changed line should trace directly to the user's request.**

**Read first & verify installed types (at implementation/audit time — never speculatively on kickoff):**
- Before editing files you have not inspected, making wide-ranging changes, or conducting an explicit audit, read the target files in full — do not rely on search snippets.
- Before recommending a fix design, check how sibling implementations handle the same concern, and follow that pattern. If you deviate, say why.
- When implementing against external APIs, check `node_modules` for installed types and bundled docs; don't guess. Never remove or downgrade code to fix type errors from outdated deps — upgrade or ask instead.

---

## 5. Error Handling, Verification & Quality Gates

- **No silent fallbacks:** Never silently discard errors on fallible operations (storage, migrations, secrets, native bridges). Propagate typed errors loudly, and ensure async failures propagate to the UI layer so users get meaningful feedback (only explicit extension crash-isolation boundaries catch and surface addon faults).
- **Define success criteria. Loop until verified:** For bug fixes, write a test that reproduces it, confirm it fails before the fix, then make it pass. For validation, write tests for invalid inputs first.
- **Do not write flaky tests:** Do not use `setTimeout` or sleep to wait for a condition; poll with a deadline or `await` the event itself. You are not testing time passing, you are testing the condition.
- **No live network in tests:** Never contact the public internet or live paid AI APIs in automated tests — use deterministic faux providers.
- **Never weaken quality gates:** No `any` unless absolutely necessary; never silence failures with lint/type suppressions, `.skip`/`.only`, `--no-verify`, or weakened/deleted assertions to force CI green. Fix the underlying code (or ask if a contract intentionally changed).
- **Break retry loops:** When a command fails, read the raw error and change strategy; if two approaches fail, stop and surface the blocker with raw output.
- **Dependency & artifact hygiene:** Ask before adding any new dependency (especially in public MIT packages or native shells). Treat lockfile changes as reviewed code. Never hand-edit compiled outputs, generated types, or `node_modules` — fix source and regenerate.
- **Scoped loops & full gate:** Iterate with targeted tests; never launch watch or interactive CLIs in blocking shells. Run `pnpm verify` as the final gate, and verify storage, streaming, and build changes against real execution (clean-build checks, real database rows read back, real streams — never mock return values alone). Never claim scaffolded or stubbed code is complete.
- **Before reporting done:** Re-read every changed file top to bottom as a stranger would, and inspect `git status` and `git diff` to verify every hunk is intentional and no stray debug logs remain.
- **Minimal comments:** Default to zero comments; comment only non-obvious invariants or external workarounds (tests may keep one line describing behavior under test).

---

## 6. Git, Concurrent Sessions & Secret Safety

- Unknown changes in the working tree belong to the user or another session: continue touching only your own scope; if a conflict occurs in a file you did not modify, stop and ask.
- Never run `git reset --hard`, `git checkout .`, `git clean -fd`, `git stash`, `git add -A`, `git add .`, `git commit --no-verify`, `git commit --amend` (unless asked), or force push.
- Never `git commit` or `git push` unless explicitly instructed — leave changes in the working tree for review. When explicitly asked to commit, run `git status`, stage exact paths (`git add <path1> <path2>`), and never append AI agent attribution trailers.
- **Secrets:** Never run broad environment dumps (`env`, `set`, `export -p`). Query exact variable names only and redact values.

---

## 7. Compaction & File Maintenance

- Preserve across context compaction: active phase, touched file paths, exact failing check output, and open contract decisions.
- Target under 200 lines here: only write down what an agent can't find by reading the repo or would otherwise rediscover every session, and push subsystem specifics into nested package `AGENTS.md` files.

---

## 8. App-Specific Guardrails (THE LAZY INN)

- **Local-First Roleplay Sanctuary:** Core must launch and run 100% locally with zero login wall and zero required backend servers. Preserve the calm, chat-first experience ("Sanctuary, Not a Dashboard") across Desktop, Mobile, and Web — never turn the app into a general-purpose assistant.
- **License & Extension Boundaries:** The public extension SDK is **MIT-licensed** and must stay free of internal core, platform, native shell, or Node runtime dependencies. Bundled first-party addons must consume *only* the public SDK so we strictly dogfood the external extension boundary. Every workspace package must maintain a `README.md` and `AGENTS.md`.
- **Browser / WebView Purity:** Shared core, SDK, addon, and UI code must remain browser/WebView-safe with zero Node-only runtime imports; native capabilities route strictly through the platform adapter layer.
- **Secret Isolation:** User API keys stay encrypted at rest on device and isolated from extensions and WebView scripts — never expose raw secrets to addons, logs, or unencrypted backups, and avoid OS Keychain/Keystore dependencies. On Android and the web the app's own page adds the key to a request; on desktop only the main process does.
- **Roleplay Engine Principles:** Use typed tool calls for structured agent actions and world-state mutations — never scrape XML or pseudo-tags out of prose. Durable local storage is the source of truth for branching conversations, multi-participant chats, and swipe state rollback. Core owns declarative prompt assembly with cache-friendly prefix ordering; extensions augment context only through designated extension points.
- **Read-Only Legacy References:** Sibling legacy repositories (`../the-lazy-inn`, `../lazyinn-cloud`) are strictly read-only references when porting proven logic or design tokens — never modify them unless explicitly asked.
