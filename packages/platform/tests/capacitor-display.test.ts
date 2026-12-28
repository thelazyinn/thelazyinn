import { expect, it, vi } from "vitest";
import { type CapacitorPlugins, createCapacitorPlatform } from "../src/capacitor/index.js";

const quiet = { addListener: async () => ({ remove: async () => {} }) };

it("asks Android for a slower screen, and gives it back", async () => {
  const setFrameRate = vi.fn(async () => {});
  const platform = createCapacitorPlatform({
    stream: quiet,
    display: { setFrameRate },
  } as unknown as CapacitorPlugins);
  await platform.limitFrameRate?.(60);
  await platform.limitFrameRate?.(null);
  expect(setFrameRate.mock.calls).toEqual([[{ rate: 60 }], [{ rate: 0 }]]);
});
