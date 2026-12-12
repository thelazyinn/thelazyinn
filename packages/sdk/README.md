# `@thelazyinn/sdk`

Public, **MIT-licensed**, zero-runtime-dependency extension SDK for **THE LAZY INN**.

Use this package to build swappable capability providers (`stt`, `tts`, `image`, `memory`, `sync`, `catalog`) and additive roleplay extensions (tools, `preTurn`/`postTurn` hooks, prompt anchor injectors, slash commands, and React 19 UI mount slot widgets).

## Install (External Addon Authors)

```bash
pnpm add @thelazyinn/sdk
```

*(Install `react` `^19.0.0` as well if registering UI mount slots or tool renderers; headless capability addons need no peer dependencies.)*

## Quick Start

```ts
import { defineAddon, SDK_API_VERSION } from "@thelazyinn/sdk";

export default defineAddon({
  manifest: {
    id: "com.example.my-addon",
    name: "My Addon",
    version: "0.1.0",
    sdkVersion: SDK_API_VERSION,
  },
  register(inn) {
    // Register tools, slots, hooks, and UI components against `inn`
  },
});
```

## License

MIT — see [LICENSE](./LICENSE). Extensions using solely `@thelazyinn/sdk` may choose any license.
