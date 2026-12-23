import { afterEach, expect, it, vi } from "vitest";
import { type CapacitorPlugins, createCapacitorPlatform } from "../src/capacitor/index.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("tells the page when Android loses its last network, and when one works again", () => {
  const page = new EventTarget();
  vi.stubGlobal("window", page);
  const android = new Map<string, () => void>();
  const request = {
    addListener: async (event: string, listener: () => void) => {
      android.set(event, listener);
      return { remove: async () => {} };
    },
  };
  const quiet = { addListener: async () => ({ remove: async () => {} }) };
  createCapacitorPlatform({ request, stream: quiet } as unknown as CapacitorPlugins);
  const heard: string[] = [];
  for (const name of ["online", "offline"]) page.addEventListener(name, () => heard.push(name));
  android.get("offline")?.();
  android.get("online")?.();
  expect(heard).toEqual(["offline", "online"]);
});
