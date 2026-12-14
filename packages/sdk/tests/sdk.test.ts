import { describe, expect, it } from "vitest";
import { createFakeInn, createStory } from "../../addons/test-inn.js";
import dice from "../examples/dice/main.js";
import diceManifest from "../examples/dice/manifest.json" with { type: "json" };
import moodCard from "../examples/mood-card/main.js";
import {
  ADDON_PERMISSIONS,
  ADDON_SLOTS,
  type AddonManifest,
  BUILTIN_TEMPLATE_VARS,
  defineAddon,
  InnSdkError,
  PRESET_CONDITION_FLAGS,
  PRESET_SCHEMA_VERSION,
  PROMPT_ONLY_TEMPLATE_VARS,
  SDK_API_VERSION,
  type View,
} from "../src/index.js";

describe("constants", () => {
  it("names the version and the permissions an addon can ask for", () => {
    expect(SDK_API_VERSION).toBe("0.2.0");
    expect(ADDON_PERMISSIONS).toEqual([
      "chat:read",
      "chat:write",
      "prompt",
      "ai:helper",
      "ai:main",
      "lorebooks:read",
      "lorebooks:write",
      "presets:read",
      "presets:write",
      "network",
    ]);
    expect(ADDON_SLOTS).toEqual(["memory", "catalog"]);
  });

  it("describes the preset format", () => {
    expect(PRESET_SCHEMA_VERSION).toBe("lazyinn-preset/v1");
    expect(PRESET_CONDITION_FLAGS).toEqual(["isGroupChat", "hasTools"]);
    expect(BUILTIN_TEMPLATE_VARS).toContain("char.name");
    expect(BUILTIN_TEMPLATE_VARS).toContain("user.name");
    expect(PROMPT_ONLY_TEMPLATE_VARS).toContain("tools.active");
  });
});

describe("InnSdkError", () => {
  it("carries a code and details, and is still an Error", () => {
    const error = new InnSdkError("PERMISSION_DENIED", "Missing permission", { needs: "prompt" });
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("InnSdkError");
    expect(error.code).toBe("PERMISSION_DENIED");
    expect(error.details).toEqual({ needs: "prompt" });
    expect(error.message).toBe("Missing permission");
  });

  it("works without details", () => {
    expect(new InnSdkError("LIMIT", "Too big").details).toBeUndefined();
  });
});

describe("defineAddon", () => {
  it("returns the definition it was given, so the app can run its register", async () => {
    const calls: string[] = [];
    const definition = { register: () => void calls.push("ran") };
    expect(defineAddon(definition)).toBe(definition);
    await defineAddon(definition).register(createFakeInn().inn);
    expect(calls).toEqual(["ran"]);
  });

  it("accepts an async register", async () => {
    const fake = createFakeInn();
    await defineAddon({
      register: async (inn) => {
        inn.ui.toast("hello");
      },
    }).register(fake.inn);
    expect(fake.toasts).toEqual(["hello"]);
  });
});

describe("the contract types", () => {
  it("accepts a full manifest", () => {
    const manifest = {
      id: "com.example.full",
      name: "Full",
      version: "1.0.0",
      sdkVersion: "^0.2.0",
      stateVersion: 2,
      icon: "lucide:sparkles",
      permissions: ["chat:read", "prompt", "network"],
      hosts: ["api.example.com"],
      tools: [{ name: "look_up", label: "Look something up", description: "Searches the notes." }],
      slots: ["memory"],
      panel: { title: "Map", fitsPhone: true },
    } satisfies AddonManifest;
    expect(manifest.tools[0]?.name).toBe("look_up");
  });

  it("describes nested views as data that survives JSON", () => {
    const view: View = {
      type: "column",
      children: [
        { type: "text", text: "Hello", style: "heading" },
        { type: "meter", label: "HP", value: 3, max: 10, tone: "danger" },
        {
          type: "row",
          children: [
            { type: "button", label: "Heal", action: "heal", value: { amount: 2 } },
            {
              type: "input",
              name: "who",
              label: "Who",
              kind: "choice",
              choices: [{ value: "a", label: "A" }],
            },
          ],
        },
      ],
    };
    expect(JSON.parse(JSON.stringify(view))).toEqual(view);
  });
});

describe("examples", () => {
  it("keep the example manifests honest", () => {
    expect(diceManifest.sdkVersion).toBe(`^${SDK_API_VERSION}`);
    expect(diceManifest).not.toHaveProperty("permissions");
  });

  it("dice rolls within range and refuses nonsense", async () => {
    const fake = createFakeInn();
    await dice.register(fake.inn);
    const roll = fake.command("d");
    const story = createStory();
    for (const args of ["0", "1", "x", "2.5", "5000", "-3"]) {
      expect((await roll.execute(args, story))?.view).toBeUndefined();
    }
    for (let i = 0; i < 50; i++) {
      const result = await roll.execute("4", story);
      expect(result?.text).toMatch(/^d4: [1-4]$/);
    }
    expect((await roll.execute("", story))?.text).toMatch(/^d6: [1-6]$/);
  });

  it("mood card shows the mood and changes it only to a known one", async () => {
    const fake = createFakeInn();
    await moodCard.register(fake.inn);
    const card = fake.card("mood");
    const story = createStory();
    expect(JSON.stringify(await card.render(story))).toContain("calm");
    await card.onAction?.({ action: "set", value: "tense", inputs: {} }, story);
    expect(story.state.get()).toBe("tense");
    await card.onAction?.({ action: "set", value: "angry", inputs: {} }, story);
    await card.onAction?.({ action: "set", value: 3, inputs: {} }, story);
    await card.onAction?.({ action: "other", value: "calm", inputs: {} }, story);
    expect(story.state.get()).toBe("tense");
    expect(JSON.stringify(await card.render(story))).toContain("tense");
  });
});
