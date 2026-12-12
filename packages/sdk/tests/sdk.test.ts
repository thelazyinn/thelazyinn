import { describe, expect, it } from "vitest";
import {
  type AddonToolDefinition,
  BUILTIN_TEMPLATE_VARS,
  defineAddon,
  InnSdkError,
  type JsonSchemaObject,
  PRESET_CONDITION_FLAGS,
  PRESET_SCHEMA_VERSION,
  type PresetV1,
  SDK_API_VERSION,
  type SlotComponentRegistration,
  type TTSProvider,
} from "../src/index.js";

describe("@thelazyinn/sdk contracts", () => {
  it("defines a typed addon descriptor with capabilities and cleanup return", () => {
    const addon = defineAddon({
      manifest: {
        id: "test.sample",
        name: "Sample Addon",
        version: "0.1.0",
        sdkVersion: SDK_API_VERSION,
        icon: "lucide:sparkles",
        capabilities: {
          permissions: ["ai:utility", "chat:read", "network"],
          slots: ["tts"],
          uiMounts: ["chat.message.actions"],
          providesTools: true,
          providesHooks: true,
        },
      },
      register: () => () => {},
    });

    expect(addon.manifest.id).toBe("test.sample");
    expect(addon.manifest.capabilities?.slots).toEqual(["tts"]);
    expect(SDK_API_VERSION).toBe("0.1.0");
  });

  it("supports sync and async entrypoints returning cleanup or void", () => {
    const asyncNoCleanup = defineAddon({
      manifest: { id: "test.async-void", name: "A", version: "0.1.0", sdkVersion: SDK_API_VERSION },
      register: async (inn) => {
        inn.registerPreTurnHook(async (ctx) => {
          if (ctx.latestUserText === "stop") return { cancel: { reason: "Stopped" } };
          return undefined;
        });
        inn.registerPromptInjector(async () => undefined);
      },
    });
    const asyncWithCleanup = defineAddon({
      manifest: {
        id: "test.async-clean",
        name: "B",
        version: "0.1.0",
        sdkVersion: SDK_API_VERSION,
      },
      register: async () => () => {},
    });

    expect(asyncNoCleanup.manifest.id).toBe("test.async-void");
    expect(asyncWithCleanup.manifest.id).toBe("test.async-clean");
  });

  it("exposes immutable preset schema constants", () => {
    expect(PRESET_SCHEMA_VERSION).toBe("lazyinn-preset/v1");
    expect(PRESET_CONDITION_FLAGS).toEqual(["isGroupChat", "hasTools"]);
    expect(BUILTIN_TEMPLATE_VARS).toContain("char.name");
    expect(BUILTIN_TEMPLATE_VARS).toContain("user.name");
  });

  it("constructs typed InnSdkError instances preserving name, code, and details", () => {
    const err = new InnSdkError("PERMISSION_DENIED", "Missing network permission", {
      required: "network",
    });

    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("InnSdkError");
    expect(err.code).toBe("PERMISSION_DENIED");
    expect(err.message).toBe("Missing network permission");
    expect(err.details).toEqual({ required: "network" });
  });

  it("accepts readonly as-const schemas, preset definitions, slots, and React components", () => {
    const rollSchema = {
      type: "object",
      properties: {
        sides: { type: "number", enum: [4, 6, 8, 10, 12, 20] },
      },
      required: ["sides"],
      additionalProperties: false,
    } as const satisfies JsonSchemaObject;

    const tool: AddonToolDefinition = {
      name: "roll_dice",
      label: "Roll Dice",
      description: "Roll a polyhedral die.",
      parameters: rollSchema,
      async execute() {
        return { content: [{ type: "text", text: "Rolled 17" }], details: { roll: 17 } };
      },
    };

    const tts: TTSProvider = {
      id: "multi-voice",
      name: "Multi-Voice Director",
      async listVoices() {
        return [{ id: "narrator", name: "Narrator" }];
      },
      async synthesize(request) {
        request.onProgress?.("Synthesizing...");
        return { audio: new Uint8Array([1, 2, 3]), mimeType: "audio/mpeg" };
      },
    };

    const slotComp: SlotComponentRegistration = {
      id: "play-btn",
      slot: "chat.message.actions",
      component: () => null,
    };

    const preset: PresetV1 = {
      schemaVersion: PRESET_SCHEMA_VERSION,
      id: "sample.preset",
      name: "Sample Preset",
      sections: [
        {
          id: "general",
          title: "General",
          controls: [
            {
              id: "pov",
              type: "radio",
              label: "POV",
              defaultValue: "third",
              options: [{ value: "third", label: "Third", prompt: "Write in third person." }],
            },
          ],
        },
      ],
      blocks: [],
      order: ["pov", "@history"],
    };

    expect(tool.name).toBe("roll_dice");
    expect(tts.id).toBe("multi-voice");
    expect(slotComp.slot).toBe("chat.message.actions");
    expect(preset.order).toEqual(["pov", "@history"]);
  });
});
