import type { AddonOrigin, Manifest } from "@thelazyinn/core";

const PERMISSION: Record<string, string> = {
  "story.read": "Read the stories you open",
  "story.write": "Change your stories",
  "chat.control": "Use the chat for you. This can cost money",
  "chat.look": "Change how the chat looks",
  prompt: "Shape what the AI is told",
  ai: "Ask your AI models. This can cost money",
  "library.read": "Read your presets, lorebooks, characters and personas",
  "library.write": "Change or delete your presets and lorebooks",
};

/** What the install screen says it may do. */
export function permissionLines(manifest: Manifest): string[] {
  const lines = manifest.permissions.flatMap((p) => (p === "network" ? [] : [PERMISSION[p] ?? p]));
  if (manifest.tools.length > 0) {
    lines.push(
      `The AI can use: ${manifest.tools.map((t) => t.label).join(", ")}. It may pass them parts of your story`,
    );
  }
  if (manifest.permissions.includes("network")) {
    lines.push(
      manifest.hosts.length > 0
        ? `Connect to: ${manifest.hosts.join(", ")}`
        : "Connect to a server you type in its settings",
    );
  }
  if (manifest.slots.includes("memory")) {
    lines.push("Choose what the AI remembers. Includes reading the story");
  }
  if (manifest.slots.includes("catalog")) lines.push("Add a source to Discover");
  if (manifest.slots.includes("sync")) {
    lines.push("Store your encrypted sync files. It can't read your stories or sync code");
  }
  if (manifest.frames.length > 0) {
    lines.push("Draws its own screens. It could contact sites that aren't listed");
  }
  if (manifest.requires.length > 0) {
    lines.push(
      `Needs: ${manifest.requires
        .map((r) => `${r.id}${r.optional ? " (optional)" : ""}`)
        .join(", ")}`,
    );
  }
  return lines;
}

export const LEAK_WARNING = "This addon can send your story to other computers.";

export function originText(origin: AddonOrigin | null | undefined): string {
  if (!origin || origin.kind === "file") return "a file";
  if (origin.kind === "registry") return "Discover";
  if (origin.kind === "backup") return "a restored backup";
  return origin.address ?? "a link";
}

export const NOT_REVIEWED =
  "Nobody has reviewed this addon. Only add addons from people you trust.";

export const STATUS_TEXT: Record<string, string> = {
  running: "Running",
  off: "Off",
  paused: "Paused",
  starting: "Starting…",
  stopped: "Stopped",
  needsApproval: "Needs your approval",
  needsUpdate: "Needs an update",
  unsupported: "Not available on Android yet",
};

export function moveId(ids: readonly string[], id: string, by: -1 | 1): string[] {
  const at = ids.indexOf(id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= ids.length) return [...ids];
  const next = [...ids];
  [next[at], next[to]] = [next[to] as string, next[at] as string];
  return next;
}
