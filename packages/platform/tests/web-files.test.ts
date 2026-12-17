import { afterEach, describe, expect, it, vi } from "vitest";
import { createWebFileStore } from "../src/web/index.js";

function fakeOpfs() {
  const files = new Map<string, Blob>();
  let writes = 0;
  const fileHandle = (name: string) => ({
    kind: "file",
    getFile: async () => {
      const blob = files.get(name);
      if (!blob) throw new DOMException("missing", "NotFoundError");
      return new File([blob], name);
    },
    createWritable: async () => {
      let data: Blob = new Blob();
      return {
        write: async (chunk: Blob) => {
          data = chunk;
        },
        close: async () => {
          writes += 1;
          files.set(name, data);
        },
        abort: async () => {},
      };
    },
  });
  const directory = {
    getFileHandle: async (name: string, options?: { create?: boolean }) => {
      if (!files.has(name) && !options?.create) {
        throw new DOMException("missing", "NotFoundError");
      }
      return fileHandle(name);
    },
    getDirectoryHandle: async () => directory,
  };
  return { directory, writes: () => writes };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("web file store", () => {
  it("does not write a file that is already stored", async () => {
    const opfs = fakeOpfs();
    vi.stubGlobal("navigator", { storage: { getDirectory: async () => opfs.directory } });
    const files = createWebFileStore();
    const picture = new Blob([new Uint8Array([1, 2, 3])]);
    const first = await files.put(picture);
    const second = await files.put(picture);
    expect(second).toBe(first);
    expect(opfs.writes()).toBe(1);
    expect(new Uint8Array(await ((await files.get(first)) as Blob).arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3]),
    );
  });
});
