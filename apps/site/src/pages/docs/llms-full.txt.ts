import { getCollection } from "astro:content";
import type { APIRoute } from "astro";
import { SDK_VERSION } from "../../sdk";
import { SITE } from "../../site";

const ORDER = [
  "docs",
  "docs/guide/getting-started",
  "docs/guide/iphone",
  "docs/guide/writing-a-story",
  "docs/guide/story-panel",
  "docs/guide/memory",
  "docs/guide/reading-aloud",
  "docs/guide/dictation",
  "docs/guide/pictures",
  "docs/guide/characters-and-personas",
  "docs/guide/presets",
  "docs/guide/lorebooks",
  "docs/guide/importing-cards-and-presets",
  "docs/guide/discover",
  "docs/guide/connecting-ai",
  "docs/guide/local-models",
  "docs/guide/models",
  "docs/guide/usage",
  "docs/guide/appearance",
  "docs/guide/using-addons",
  "docs/guide/backups-and-devices",
  "docs/guide/sync",
  "docs/guide/coming-from-sillytavern",
  "docs/guide/troubleshooting",
  "docs/addons/quickstart",
  "docs/addons/how-it-works",
  "docs/addons/tools-and-windows",
  "docs/addons/drawing-and-hooks",
  "docs/addons/examples",
  "docs/addons/packaging-and-publishing",
  "docs/addons/sdk-reference",
  "docs/addons/upgrading-to-0-5",
  "docs/addons/upgrading-to-0-4",
  "docs/addons/upgrading-to-0-3",
];

export const GET: APIRoute = async () => {
  const entries = (await getCollection("docs"))
    .filter((entry) => entry.id.startsWith("docs"))
    .sort((a, b) => {
      const ia = ORDER.indexOf(a.id);
      const ib = ORDER.indexOf(b.id);
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
      return a.id.localeCompare(b.id);
    });

  const sections = entries.map((entry) => {
    const slug = entry.id === "docs" ? "/docs" : `/${entry.id.replace(/\/index$/, "")}`;
    const body = (entry.body ?? "").trim();
    return [`# ${entry.data.title}`, `URL: ${SITE.url}${slug}`, "", body].join("\n");
  });

  const header = [
    `# ${SITE.name} — Full Documentation`,
    `Generated from ${SITE.url}/docs · SDK ${SDK_VERSION}`,
    "",
    "---",
    "",
  ].join("\n");

  return new Response(`${header}${sections.join("\n\n---\n\n")}\n`, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
};
