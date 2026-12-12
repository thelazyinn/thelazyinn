import type { PlatformBridge } from "@thelazyinn/platform";
import { defineAddon, InnSdkError, SDK_API_VERSION } from "@thelazyinn/sdk";
import { describe, expect, it } from "vitest";
import { createInnEngine, HEARTHSIDE_DEFAULT_PRESET } from "../src/index.js";

const mockPlatform: PlatformBridge = {
  target: "web",
  vault: {
    saveSecret: async () => {},
    deleteSecret: async () => {},
    hasSecret: async () => false,
  },
  streamFetch: async () => new Response(),
};

describe("@thelazyinn/core Phase 1.1 bootstrap", () => {
  it("loads registered addons, validates presets via inn.presets, and guards uninitialized host surfaces", async () => {
    let validationOk = false;
    let capturedAddonId = "";
    let uninitializedError: unknown;

    const sampleAddon = defineAddon({
      manifest: {
        id: "thelazyinn.test",
        name: "Test Addon",
        version: "0.1.0",
        sdkVersion: SDK_API_VERSION,
      },
      register: async (inn) => {
        capturedAddonId = inn.addonId;
        validationOk = inn.presets.validate(HEARTHSIDE_DEFAULT_PRESET).ok;
        try {
          await inn.state.kv.get("missing");
        } catch (err) {
          uninitializedError = err;
        }
      },
    });

    const engine = createInnEngine({ platform: mockPlatform, addons: [sampleAddon] });
    await engine.init();

    expect(capturedAddonId).toBe("thelazyinn.test");
    expect(validationOk).toBe(true);
    expect(uninitializedError).toBeInstanceOf(InnSdkError);
    expect((uninitializedError as InnSdkError).code).toBe("INTERNAL_ERROR");
    expect(engine.loadedAddonIds).toEqual(["thelazyinn.test"]);
  });
});
