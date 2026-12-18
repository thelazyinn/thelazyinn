import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "..", "dist-electron");

const entries = [
  { entry: "main.ts", file: "main.js", format: "es" },
  { entry: "db-helper.ts", file: "db-helper.js", format: "es" },
  { entry: "preload.ts", file: "preload.cjs", format: "cjs" },
];

for (const [index, { entry, file, format }] of entries.entries()) {
  await build({
    configFile: false,
    logLevel: "warn",
    resolve: { conditions: ["@thelazyinn/source", "knapsync-source", "node", "import", "default"] },
    ssr: {
      noExternal: true,
      external: ["electron"],
      resolve: {
        conditions: ["@thelazyinn/source", "knapsync-source", "node", "import", "default"],
        externalConditions: ["node"],
      },
    },
    build: {
      ssr: join(here, entry),
      outDir,
      emptyOutDir: index === 0,
      target: "node22",
      minify: false,
      sourcemap: true,
      rollupOptions: {
        external: ["electron", /^node:/],
        output: { format, entryFileNames: file },
      },
    },
  });
}
console.log("Desktop main, preload and database helper built into dist-electron");
