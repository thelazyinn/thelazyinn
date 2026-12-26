import { getCollection } from "astro:content";
import type { APIRoute } from "astro";
import { SDK_VERSION } from "../../sdk";
import { SITE } from "../../site";

export const GET: APIRoute = async () => {
  const entries = (await getCollection("docs"))
    .filter((entry) => entry.id.startsWith("docs"))
    .sort((a, b) => a.id.localeCompare(b.id));

  const guide = entries.filter((e) => e.id.startsWith("docs/guide/"));
  const addons = entries.filter((e) => e.id.startsWith("docs/addons/"));

  const formatLink = (entry: (typeof entries)[number]) => {
    const slug = entry.id === "docs" ? "/docs" : `/${entry.id.replace(/\/index$/, "")}`;
    const desc = entry.data.description ? `: ${entry.data.description}` : "";
    return `- [${entry.data.title}](${SITE.url}${slug})${desc}`;
  };

  const lines = [
    `# ${SITE.name}`,
    "",
    "> Free, open-source, local-first app for roleplay and storytelling with AI. Runs in the browser, on desktop (macOS & Windows), on Android, and on iPhone and iPad.",
    "",
    `- Full plain-text documentation: ${SITE.url}/docs/llms-full.txt`,
    `- Website: ${SITE.url}`,
    `- Web app: ${SITE.web}`,
    `- Source repository: ${SITE.repo}`,
    `- Addon SDK: @thelazyinn/sdk@${SDK_VERSION} (${SITE.sdk})`,
    "",
    "## Using the app",
    ...guide.map(formatLink),
    "",
    `## Building addons (SDK ${SDK_VERSION})`,
    ...addons.map(formatLink),
    "",
  ];

  return new Response(lines.join("\n"), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
};
