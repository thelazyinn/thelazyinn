import { defineAddon } from "@thelazyinn/sdk";

// Adds a sync storage backend in Settings → Sync. The app encrypts every file before calling
// `write`, so this addon never needs `story.read` and never sees plain stories or the sync code.
export default defineAddon({
  register(inn) {
    const files = new Map<string, { bytes: Uint8Array; tag: string }>();
    let version = 0;

    inn.slots.sync({
      id: "memory",
      name: "Example memory storage",
      description: "Stores encrypted sync files in memory for testing.",
      list(folder) {
        return [...files.entries()]
          .filter(([path]) => path.startsWith(folder))
          .map(([path, entry]) => ({ path, size: entry.bytes.length, tag: entry.tag }));
      },
      read(path, tag) {
        const entry = files.get(path);
        if (!entry) return null;
        if (tag !== undefined && entry.tag === tag) return "same";
        return { bytes: entry.bytes.slice(), tag: entry.tag };
      },
      write(path, bytes) {
        version += 1;
        const tag = String(version);
        files.set(path, { bytes: bytes.slice(), tag });
        return { tag };
      },
      delete(path) {
        files.delete(path);
      },
    });
  },
});
