## Summary

<!-- Briefly describe what this pull request changes and why. -->

## Related issue

<!-- e.g. Closes #123 (optional) -->

## Testing & verification

<!-- Describe how you verified this change (tests added/updated, platforms checked). -->

- [ ] `pnpm verify` passes locally (`check:boundaries`, `lint`, `typecheck`, `test`, `build`)
- [ ] Added or updated automated tests (with deterministic fake providers, no live network calls)

## Checklist

- [ ] Scoped to one focused change (no unrelated refactors or stray debug logs)
- [ ] Read `README.md` and `AGENTS.md` for every package touched
- [ ] Preserved browser/WebView purity (no `node:*` imports in `apps/inn/src`, `packages/core`, `packages/sdk`, or addons)
- [ ] Preserved MIT & zero-dependency purity if touching `packages/sdk`
- [ ] No raw API keys or secrets exposed to addons, logs, or backups
