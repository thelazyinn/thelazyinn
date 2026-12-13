import type { AddonOrigin, Manifest } from "@thelazyinn/core";

const PERMISSION: Record<string, string> = {
  "chat:read": "Read each story you open, and its characters",
  "chat:write": "Add messages to the story you have open, marked with the addon's name",
  prompt: "Change what the AI is told, choose who speaks, or stop a reply",
  "ai:helper": "Ask your helper model. This can cost money",
  "ai:main": "Ask your main model, or make a character reply. This can cost money",
  "lorebooks:read": "Read your lorebooks",
  "lorebooks:write": "Change or delete your lorebooks",
  "presets:read": "Read your presets",
  "presets:write": "Change or delete your presets",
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
  if (manifest.slots.includes("memory"))
    lines.push("Choose what the AI remembers. Includes reading the story");
  if (manifest.slots.includes("catalog")) lines.push("Add a source to Discover");
  if (manifest.panel) {
    lines.push("Draws its own panel. It could contact sites that aren't listed");
  }
  return lines;
}

export const LEAK_WARNING = "This addon can send your story or library to other computers.";

export function originText(origin: AddonOrigin | null | undefined): string {
  if (!origin || origin.kind === "file") return "a file";
  if (origin.kind === "registry") return "the registry";
  if (origin.kind === "backup") return "a restored backup";
  return origin.address ?? "a link";
}

export const NOT_REVIEWED =
  "Nobody has reviewed this addon. Only add addons from people you trust.";

export const STATUS_TEXT: Record<string, string> = {
  running: "Running",
  off: "Off",
  starting: "Starting…",
  stopped: "Stopped",
  needsApproval: "Needs your approval",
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
