const LABELS: [string, string, string][] = [
  ["chats", "story", "stories"],
  ["characters", "character", "characters"],
  ["personas", "persona", "personas"],
  ["lorebooks", "lorebook", "lorebooks"],
  ["presets", "preset", "presets"],
  ["connections", "connection", "connections"],
];

/** "3 stories", "1 character" and so on, in a fixed order. Empty kinds are left out. */
export function describeCounts(counts: Record<string, number>): string[] {
  return LABELS.flatMap(([table, one, many]) => {
    const n = counts[table] ?? 0;
    return n > 0 ? [`${n} ${n === 1 ? one : many}`] : [];
  });
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
