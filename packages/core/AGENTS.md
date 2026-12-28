# AGENTS.md — `@thelazyinn/core`

Package-specific rules for `packages/core`.

## Hard Rules
- **Browser/WebView purity:** Don't import `node:*` built-ins (`node:fs`, `node:crypto`, `node:zlib`, etc.). Use Web standard APIs (`crypto.getRandomValues`, WebCrypto, `fflate`) or delegate native operations to `@thelazyinn/platform`.
- **SQLite tree is source of truth:** Don't let `pi-agent-core`'s ephemeral linear `messages[]` array own persistence. Project the active branch per turn and commit outputs + `node_state` patches atomically.
- **Tool calls only:** Never parse XML/pseudo-tags out of assistant prose to mutate world state. The one tag core reads is `<sfx: …>` (`sounds/cues.ts`): it only plays a sound. Text that people see or hear goes through `withoutCues`.
- **Multi-participant always:** Never assume a single `characterId` per chat or only `"user" | "assistant"` senders.
- **One preset format in use:** the engine only runs `lazyinn-preset/v1`. SillyTavern presets are converted once, on import, in `presets/convert.ts`.
- **Know a service only in its adapter:** nothing outside `services/` checks which service it talks to. It asks the adapter what the model can do.
- **A sync code is born locked or open and stays so.** Adding a password, resetting it or taking it off moves everyone to a new code (`move`). So keys sealed under a locked code can only be opened by who holds that code or knew its password, and `seal` only has to know what kind of code this device has.
- **Every table or column syncs or is listed as local** in `sync/kinds.ts`; a test fails when one is neither.
- **Addon fault isolation:** A throwing addon hook, tool, or renderer must be caught and surfaced cleanly without crashing core chat turns.
