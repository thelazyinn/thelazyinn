import { lorebooksAddon } from "@thelazyinn/addon-lorebooks";
import { presetSmithAddon } from "@thelazyinn/addon-preset-smith";
import { rpgToolsAddon } from "@thelazyinn/addon-rpg-tools";
import { createInnEngine } from "@thelazyinn/core";
import type { PlatformBridge } from "@thelazyinn/platform";
import { useEffect, useState } from "react";

const bootstrapWebPlatform: PlatformBridge = {
  target: "web",
  vault: {
    saveSecret: async () => {},
    deleteSecret: async () => {},
    hasSecret: async () => false,
  },
  streamFetch: (request) =>
    fetch(request.url, {
      method: request.method ?? "POST",
      headers: request.headers,
      body: request.body,
      signal: request.signal,
    }),
};

export function App() {
  const [loadedAddons, setLoadedAddons] = useState<readonly string[]>([]);

  useEffect(() => {
    const engine = createInnEngine({
      platform: bootstrapWebPlatform,
      addons: [lorebooksAddon, rpgToolsAddon, presetSmithAddon],
    });
    void engine.init().then(() => {
      setLoadedAddons([...engine.loadedAddonIds]);
    });
  }, []);

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-6 px-6 py-16">
      <div className="space-y-2">
        <p className="text-xs tracking-[0.2em] text-amber-400/80 uppercase">
          Local-First Roleplay Sanctuary
        </p>
        <h1 className="text-4xl font-semibold tracking-tight text-amber-50">THE LAZY INN</h1>
        <p className="text-sm leading-relaxed text-stone-300">
          Monorepo bootstrap active (Phase 1.0). Core, SDK, PlatformBridge, and bundled M1 addon
          boundaries are wired and ready for Phase 1.1 design.
        </p>
      </div>

      <section className="rounded-xl border border-amber-500/20 bg-stone-900/70 p-5">
        <h2 className="text-xs font-medium tracking-wider text-amber-300/90 uppercase">
          Loaded Bundled Addons ({loadedAddons.length})
        </h2>
        <ul className="mt-3 space-y-1.5 font-mono text-xs text-stone-300">
          {loadedAddons.map((id) => (
            <li key={id}>• {id}</li>
          ))}
        </ul>
      </section>
    </main>
  );
}
