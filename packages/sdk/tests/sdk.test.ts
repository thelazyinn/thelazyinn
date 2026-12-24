import { describe, expect, it } from "vitest";
import { createFakeInn, createStory } from "../../addons/test-inn.js";
import dice from "../examples/dice/main.js";
import diceManifest from "../examples/dice/manifest.json" with { type: "json" };
import moodCard from "../examples/mood-card/main.js";
import sdkPackage from "../package.json" with { type: "json" };
import {
  BUILTIN_TEMPLATE_VARS,
  defineAddon,
  defineFrame,
  InnSdkError,
  type Manifest,
  PERMISSIONS,
  PRESET_CONDITION_FLAGS,
  PRESET_SCHEMA_VERSION,
  PROMPT_ONLY_TEMPLATE_VARS,
  SDK_API_VERSION,
  SLOTS,
  type View,
} from "../src/index.js";

const onThisLine = (range: string): boolean =>
  range.startsWith(`^${SDK_API_VERSION.split(".").slice(0, 2).join(".")}.`);

describe("constants", () => {
  it("names the version and the permissions an addon can ask for", () => {
    expect(SDK_API_VERSION).toBe(sdkPackage.version);
    expect(PERMISSIONS).toEqual([
      "story.read",
      "story.write",
      "chat.control",
      "chat.look",
      "prompt",
      "ai",
      "library.read",
      "library.write",
      "network",
    ]);
    expect(SLOTS).toEqual(["catalog"]);
  });

  it("describes the preset format", () => {
    expect(PRESET_SCHEMA_VERSION).toBe("lazyinn-preset/v1");
    expect(PRESET_CONDITION_FLAGS).toEqual([
      "isGroupChat",
      "hasTools",
      "matureContent",
      "isVoiceMode",
    ]);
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

describe("defineAddon and defineFrame", () => {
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

  it("returns the frame handler it was given", () => {
    const run = () => {};
    expect(defineFrame(run)).toBe(run);
  });
});

describe("the contract types", () => {
  it("accepts a full manifest", () => {
    const manifest = {
      id: "com.example.full",
      name: "Full",
      version: "1.0.0",
      sdkVersion: "^0.5.0",
      stateVersion: 2,
      icon: "lucide:sparkles",
      worksIn: ["story", "page"],
      permissions: ["story.read", "prompt", "network"],
      hosts: ["api.example.com"],
      tools: [{ name: "look_up", label: "Look something up", description: "Searches the notes." }],
      chatCss: "chat.css",
      fonts: [{ name: "Hand", file: "assets/hand.woff2" }],
      frames: [{ id: "map", file: "map.js", css: "map.css", wasm: true }],
      slots: ["catalog"],
      requires: [{ id: "com.example.base", version: "^1.0.0", optional: true }],
    } satisfies Manifest;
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
            { type: "button", label: "Heal", onPress: { action: "heal", value: { amount: 2 } } },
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
    expect(onThisLine(diceManifest.sdkVersion)).toBe(true);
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
    const part = fake.part("chat.aboveBox");
    const story = createStory();
    expect(JSON.stringify(await part.render(story, {}))).toContain("calm");
    await part.onAction?.({ action: "set", value: "tense", inputs: {} }, story, {});
    expect(story.state.get()).toBe("tense");
    await part.onAction?.({ action: "set", value: "angry", inputs: {} }, story, {});
    await part.onAction?.({ action: "set", value: 3, inputs: {} }, story, {});
    await part.onAction?.({ action: "other", value: "calm", inputs: {} }, story, {});
    expect(story.state.get()).toBe("tense");
    expect(JSON.stringify(await part.render(story, {}))).toContain("tense");
  });
});
