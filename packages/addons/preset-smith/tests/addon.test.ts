import type { AskRequest, PresetV1, PresetValidationResult } from "@thelazyinn/sdk";
import { describe, expect, it } from "vitest";
import { createFakeInn } from "../../test-inn.js";
import addon from "../src/index.js";

const simple = {
  prompts: [
    { identifier: "main", name: "Main", system_prompt: true, content: "Be {{char}}." },
    { identifier: "style", name: "Style", content: "Be brief." },
    { identifier: "chatHistory", marker: true },
  ],
  prompt_order: [
    {
      character_id: 100001,
      order: [
        { identifier: "main", enabled: true },
        { identifier: "style", enabled: true },
        { identifier: "chatHistory", enabled: true },
      ],
    },
  ],
};

const file = (value: unknown, name = "my-style.json") => ({
  data: Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64"),
  name,
});

async function start(options: Parameters<typeof createFakeInn>[0] = {}) {
  const fake = createFakeInn(options);
  await addon.register(fake.inn);
  const panel = fake.panel("convert");
  const render = async () => JSON.stringify(await panel.render(null));
  const act = (action: string, inputs = {}) => panel.onAction?.({ action, inputs }, null);
  return { fake, render, act };
}

const badPreset: PresetValidationResult = {
  ok: false,
  issues: [{ path: ["order"], message: "No history.", code: "custom" }],
};

describe("converting a file", () => {
  it("asks for a file, and says why when it can't use one", async () => {
    const { render, act } = await start();
    expect(await render()).toContain("Convert");
    await act("convert", {});
    expect(await render()).toContain("Pick a preset file first.");
    await act("convert", { file: { name: "x.json", data: "!!not base64!!" } });
    expect(await render()).toContain("couldn't be read");
    await act("convert", { file: file("{not json") });
    expect(await render()).toContain("isn't valid JSON");
    await act("convert", { file: file({ hello: 1 }) });
    expect(await render()).toContain("no list of prompts");
  });

  it("shows a summary and lets the user save a valid preset", async () => {
    const { fake, render, act } = await start();
    await act("convert", { file: file(simple), name: "" });
    const view = await render();
    expect(view).toContain("Ready to save");
    expect(view).toContain("my style");
    await act("save");
    expect(fake.saved).toHaveLength(1);
    expect(fake.saved[0]?.id).toBe("my-style");
    expect(await render()).toContain("Saved");
    expect(fake.toasts).toEqual(["Preset saved."]);
    expect(fake.refreshes).toBeGreaterThan(0);
  });

  it("uses the typed name", async () => {
    const { fake, act } = await start();
    await act("convert", { file: file(simple), name: "Cozy Tales" });
    await act("save");
    expect(fake.saved[0]?.name).toBe("Cozy Tales");
  });

  it("does not offer or allow saving a preset that fails the check", async () => {
    const { fake, render, act } = await start({ validate: () => badPreset });
    await act("convert", { file: file(simple) });
    const view = await render();
    expect(view).toContain("can't be saved yet");
    expect(view).toContain("No history.");
    expect(view).not.toContain("Save to my presets");
    await act("save");
    expect(fake.saved).toEqual([]);
  });

  it("starts over", async () => {
    const { render, act } = await start();
    await act("convert", { file: file(simple) });
    await act("reset");
    expect(await render()).toContain("Convert");
  });

  it("warns that tidying can cost money", async () => {
    const { render, act } = await start();
    await act("convert", { file: file(simple) });
    expect(await render()).toContain("can cost money");
  });
});

describe("tidying with the AI", () => {
  const tidied = (id: string) => ({
    schemaVersion: "lazyinn-preset/v1",
    id,
    name: "Tidy",
    sections: [{ id: "a", title: "Style", controls: [] }],
    blocks: [],
    order: ["@history"],
  });

  it("keeps the plain conversion when every answer fails, after at most two retries", async () => {
    const answers: string[] = [];
    const { fake, render, act } = await start({
      ask: (request: AskRequest) => {
        answers.push(request.prompt);
        return "Sorry, I can't.";
      },
    });
    await act("convert", { file: file(simple) });
    await act("tidy");
    expect(fake.asked).toHaveLength(3);
    expect(fake.asked.every((request) => request.model === "main")).toBe(true);
    const view = await render();
    expect(view).toContain("Your plain conversion is unchanged");
    expect(view).toContain("Save to my presets");
  });

  it("retries with the problems and accepts a fixed answer", async () => {
    let calls = 0;
    const { fake, render, act } = await start({
      ask: () => {
        calls += 1;
        return calls === 1
          ? JSON.stringify({ broken: true })
          : `\`\`\`json\n${JSON.stringify(tidied("other-id"))}\n\`\`\``;
      },
      validate: (raw) =>
        (raw as { name?: string }).name === "Tidy"
          ? { ok: true, preset: raw as PresetV1 }
          : badPreset,
    });
    await act("convert", { file: file(simple) });
    await act("tidy");
    expect(fake.asked).toHaveLength(2);
    expect(fake.asked[1]?.prompt).toContain("No history.");
    expect(fake.asked[1]?.prompt).toContain("order:");
    const view = await render();
    expect(view).toContain("regrouped the switches");
    await act("save");
    expect(fake.saved[0]?.id).toBe("my-style");
    expect(fake.saved[0]?.name).toBe("Tidy");
  });

  it("shows the app's message when the AI can't be reached", async () => {
    const { render, act } = await start({
      ask: () => {
        throw Object.assign(new Error("No main model is set up."), { code: "AI_UNAVAILABLE" });
      },
    });
    await act("convert", { file: file(simple) });
    await act("tidy");
    expect(await render()).toContain("No main model is set up.");
  });

  it("does not hide unexpected errors", async () => {
    const { act } = await start({
      ask: () => {
        throw new TypeError("boom");
      },
    });
    await act("convert", { file: file(simple) });
    await expect(act("tidy")).rejects.toThrow("boom");
  });

  it("ignores buttons while it is working", async () => {
    let release: (answer: string) => void = () => {};
    const { fake, render, act } = await start({
      ask: () => new Promise<string>((resolve) => (release = resolve)),
    });
    await act("convert", { file: file(simple) });
    const working = act("tidy");
    await act("tidy");
    expect(await render()).toContain("Asking your AI");
    expect(fake.asked).toHaveLength(1);
    release(JSON.stringify(tidied("x")));
    await working;
    expect(await render()).not.toContain("Asking your AI");
  });
});
