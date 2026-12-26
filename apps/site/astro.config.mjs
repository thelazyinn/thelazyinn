import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";
import sdk from "../../packages/sdk/package.json" with { type: "json" };

export default defineConfig({
  site: "https://thelazyinn.app",
  output: "static",
  trailingSlash: "never",
  build: { format: "directory" },
  devToolbar: { enabled: false },
  integrations: [
    starlight({
      title: "The Lazy Inn",
      description: `Documentation for using The Lazy Inn and building addons with SDK ${sdk.version}.`,
      favicon: "/favicon.ico",
      credits: false,
      customCss: ["./src/styles/docs.css"],
      components: {
        Head: "./src/components/docs/Head.astro",
        Header: "./src/components/docs/Header.astro",
        MobileMenuFooter: "./src/components/docs/MobileMenuFooter.astro",
        ThemeProvider: "./src/components/docs/ThemeProvider.astro",
        ThemeSelect: "./src/components/docs/ThemeSelect.astro",
      },
      sidebar: [
        { label: "Overview", slug: "docs" },
        {
          label: "Stories",
          items: [
            { label: "Getting started", slug: "docs/guide/getting-started" },
            { label: "The iPhone and iPad app", slug: "docs/guide/iphone" },
            { label: "Writing a story", slug: "docs/guide/writing-a-story" },
            { label: "The story side panel", slug: "docs/guide/story-panel" },
            { label: "The AI’s memory", slug: "docs/guide/memory" },
            { label: "Reading aloud", slug: "docs/guide/reading-aloud" },
            { label: "Dictation", slug: "docs/guide/dictation" },
            { label: "Voice mode", slug: "docs/guide/voice-mode" },
            { label: "Making pictures", slug: "docs/guide/pictures" },
          ],
        },
        {
          label: "Library and Discover",
          items: [
            { label: "Characters and personas", slug: "docs/guide/characters-and-personas" },
            { label: "Presets", slug: "docs/guide/presets" },
            { label: "Lorebooks", slug: "docs/guide/lorebooks" },
            { label: "Importing cards & presets", slug: "docs/guide/importing-cards-and-presets" },
            { label: "Discover", slug: "docs/guide/discover" },
          ],
        },
        {
          label: "Settings",
          items: [
            { label: "Connecting an AI service", slug: "docs/guide/connecting-ai" },
            { label: "Google Vertex AI, step by step", slug: "docs/guide/vertex-ai" },
            { label: "Using a local model", slug: "docs/guide/local-models" },
            { label: "Choosing models", slug: "docs/guide/models" },
            { label: "Usage and cost", slug: "docs/guide/usage" },
            { label: "Appearance", slug: "docs/guide/appearance" },
            { label: "Using addons safely", slug: "docs/guide/using-addons" },
            { label: "Backups and moving devices", slug: "docs/guide/backups-and-devices" },
            { label: "Syncing between devices", slug: "docs/guide/sync" },
          ],
        },
        {
          label: "Help",
          items: [
            { label: "Coming from SillyTavern", slug: "docs/guide/coming-from-sillytavern" },
            { label: "Troubleshooting", slug: "docs/guide/troubleshooting" },
          ],
        },
        {
          label: "Building addons",
          badge: { text: "SDK 0.5", variant: "note" },
          items: [
            { label: "Build an addon in 10 minutes", slug: "docs/addons/quickstart" },
            { label: "How addons work", slug: "docs/addons/how-it-works" },
            { label: "Tools, views, and windows", slug: "docs/addons/tools-and-windows" },
            { label: "Drawing, hooks, and presets", slug: "docs/addons/drawing-and-hooks" },
            { label: "Examples cookbook", slug: "docs/addons/examples" },
            {
              label: "Packaging, testing, and sharing",
              slug: "docs/addons/packaging-and-publishing",
            },
            { label: `SDK ${sdk.version} API reference`, slug: "docs/addons/sdk-reference" },
            { label: "Upgrading from 0.4 to 0.5", slug: "docs/addons/upgrading-to-0-5" },
            { label: "Upgrading from 0.3 to 0.4", slug: "docs/addons/upgrading-to-0-4" },
            { label: "Upgrading from 0.2 to 0.3", slug: "docs/addons/upgrading-to-0-3" },
          ],
        },
      ],
    }),
  ],
});
