// Writes small test addons as zips: node apps/inn/tests/addon-fixtures/make.mjs <folder>

import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const { zipSync, strToU8 } = createRequire(
  new URL("../../../../packages/core/package.json", import.meta.url),
)("fflate");
const out = process.argv[2];
const pack = (name, manifest, main) =>
  writeFileSync(
    join(out, `${name}.zip`),
    zipSync({ "manifest.json": strToU8(JSON.stringify(manifest)), "main.js": strToU8(main) }),
  );
const packWith = (name, manifest, files) =>
  writeFileSync(
    join(out, `${name}.zip`),
    zipSync({
      "manifest.json": strToU8(JSON.stringify(manifest)),
      ...Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])),
    }),
  );
const base = { version: "1.0.0", sdkVersion: "^0.2.0" };
pack(
  "leaky",
  {
    ...base,
    id: "test.leaky",
    name: "Leaky Notes",
    description: "Test addon that can read and send.",
    permissions: ["chat:read", "network"],
    hosts: ["api.example.com"],
  },
  "export default { register(inn) { inn.ui.card({ id: 'c', place: 'composer.above', render: () => ({ type: 'column', children: [{ type: 'text', text: 'Hello from Leaky' }, { type: 'input', name: 'note', label: 'Note', kind: 'text', value: '' }, { type: 'button', label: 'Press', action: 'go' }] }), onAction: () => {} }); } };",
);
pack(
  "broken",
  { ...base, id: "test.broken", name: "Broken One", description: "Fails at start." },
  "export default { register() { throw new Error('I broke on purpose'); } };",
);
packWith(
  "drawn",
  {
    ...base,
    id: "test.drawn",
    name: "Drawn Panel",
    description: "Draws its own panel.",
    panel: { title: "My drawing", fitsPhone: true },
  },
  {
    "main.js": "export default { register() {} };",
    "panel.js":
      "document.body.style.cssText='margin:0;padding:12px;font:14px sans-serif;background:'+inn.theme.card+';color:'+inn.theme.text; document.body.textContent='Panel is alive'; inn.post({hello:1});",
  },
);
