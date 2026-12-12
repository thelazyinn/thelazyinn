# `@thelazyinn/sdk`

Public, **MIT-licensed**, zero-runtime-dependency extension SDK for **THE LAZY INN**.

Use this package to build swappable capability providers (`stt`, `tts`, `image`, `memory`, `sync`, `catalog`) and additive roleplay extensions (tools, `preTurn`/`postTurn` hooks, prompt anchor injectors, slash commands, and React 19 UI mount slot widgets).

## Install (External Addon Authors)

```bash
pnpm add @thelazyinn/sdk
```

*(Install `react` `^19.0.0` as well if registering UI mount slots or tool renderers; headless capability addons need no peer dependencies.)*

## Quick Start

An external addon is a `manifest.json` plus a single-file CommonJS bundle (`main.js` by default). Keep `react`, `react/jsx-runtime`, `react-dom`, and `@thelazyinn/sdk` external in your bundler; the app provides them.

`manifest.json`:

```json
{
  "id": "com.example.my-addon",
  "name": "My Addon",
  "version": "0.1.0",
  "sdkVersion": "^0.1.0",
  "capabilities": {
    "permissions": ["chat:read"],
    "providesHooks": true
  }
}
```

`src/main.ts`, bundled to `main.js`:

```ts
import type { LazyInnAPI } from "@thelazyinn/sdk";

export default function register(inn: LazyInnAPI) {
  // Register tools, slots, hooks, and UI components against `inn`
}
```

Declare every permission you use. Reading chats needs `chat:read`, including through turn hooks and prompt injectors. Swappable slot providers are covered by the slot they declare in `capabilities.slots`.

Addons bundled with the app use `defineAddon({ manifest, register })` instead of a separate `manifest.json`.

## License

MIT — see [LICENSE](./LICENSE). Extensions using solely `@thelazyinn/sdk` may choose any license.
