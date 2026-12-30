import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { FRAME_SCRIPT } from "../../packages/core/src/addons/frame";

const { version } = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
) as {
  version: string;
};

// The page never runs code from elsewhere. AI requests on the web go from the page itself, so
// connections stay open; on desktop and Android they go through native code anyway.
// Addons run in closed-off frames that inherit this policy: their one starter script is allowed by
// its fingerprint and their code as `blob:`. The frames add a stricter policy of their own.
const ADDON_STARTER = `'sha256-${createHash("sha256").update(FRAME_SCRIPT).digest("base64")}'`;
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  `script-src 'self' 'wasm-unsafe-eval' blob: ${ADDON_STARTER}`,
  "frame-src 'none'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data: https:",
  "font-src 'self' blob:",
  "media-src 'self' blob:",
  "connect-src 'self' https: http: ws: wss:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const contentSecurityPolicy: Plugin = {
  name: "lazyinn-csp",
  apply: "build",
  transformIndexHtml: () => [
    {
      tag: "meta",
      attrs: { "http-equiv": "Content-Security-Policy", content: CONTENT_SECURITY_POLICY },
      injectTo: "head-prepend",
    },
  ],
};

export default defineConfig(({ mode }) => ({
  define: {
    __APP_VERSION__: JSON.stringify(version),
    // Sync is shown in development, or when a build asks for it, until it is proven on real devices.
    __SYNC__: JSON.stringify(process.env.LAZYINN_SYNC !== "0"),
    __RELAY__: JSON.stringify(process.env.LAZYINN_RELAY ?? "relay.thelazyinn.app"),
    __COUNT__: JSON.stringify(process.env.LAZYINN_COUNT ?? "https://count.thelazyinn.app"),
    __SITE__: JSON.stringify(process.env.LAZYINN_SITE ?? "https://thelazyinn.app"),
  },
  plugins: [
    react(),
    tailwindcss(),
    contentSecurityPolicy,
    VitePWA({
      registerType: "prompt",
      injectRegister: false,
      manifestFilename: "manifest.webmanifest",
      includeAssets: ["apple-touch-icon.png", "favicon.ico"],
      manifest: {
        name: "The Lazy Inn",
        short_name: "The Lazy Inn",
        description: "Roleplay stories with AI, kept on your own device.",
        theme_color: "#181311",
        background_color: "#181311",
        display: "standalone",
        start_url: "/",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,wasm,png,svg}"],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        navigateFallback: "index.html",
      },
    }),
  ],
  resolve: {
    conditions: ["@thelazyinn/source", "knapsync-source", "import", "module", "browser", "default"],
  },
  optimizeDeps: {
    exclude: ["@sqlite.org/sqlite-wasm"],
  },
  worker: {
    format: "es",
  },
  build: {
    // The page allows fonts and pictures only as files, never written into the styles.
    assetsInlineLimit: 0,
  },
  clearScreen: false,
  server: {
    host: true,
    port: 1420,
    strictPort: true,
  },
}));
