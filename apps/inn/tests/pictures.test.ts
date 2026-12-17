import type { PictureProviders, StoredPicture } from "@thelazyinn/core";
import { describe, expect, it } from "vitest";
import {
  addonPainter,
  canPaint,
  groupByMessage,
  painterConnections,
  painterOptions,
  painterValue,
  setReference,
  stageText,
  writerOptions,
} from "../src/screens/pictures/logic";

const request = { prompt: "A cat", leaveOut: "", size: "square" as const, references: ["a", "b"] };
const refs = [{ hash: "a" }, { hash: "b" }, { hash: "c" }];

describe("setReference", () => {
  it("removes a turned-off reference", () => {
    expect(setReference(request, refs, "a", false).references).toEqual(["b"]);
  });
  it("puts a turned-on reference back in its original place", () => {
    const off = setReference(request, refs, "a", false);
    expect(setReference(off, refs, "a", true).references).toEqual(["a", "b"]);
    expect(setReference(request, refs, "c", true).references).toEqual(["a", "b", "c"]);
  });
  it("leaves the rest of the request alone", () => {
    expect(setReference(request, refs, "b", false)).toMatchObject({
      prompt: "A cat",
      size: "square",
    });
  });
});

describe("painters", () => {
  it("keeps only connections that can paint", () => {
    const list = [
      { id: "1", protocol: "openai-completions" as const },
      { id: "2", protocol: "anthropic-messages" as const },
      { id: "3", protocol: "google-generative-ai" as const },
    ];
    expect(painterConnections(list).map((one) => one.id)).toEqual(["1", "3"]);
    expect(canPaint("anthropic-messages")).toBe(false);
  });
  const providers: PictureProviders = {
    writers: [
      { id: "builtin", name: "Built-in", owner: "app" },
      {
        id: "addon:x:y",
        name: "Brief",
        owner: "addon",
        addonId: "x",
        providerId: "y",
        addonName: "Pix",
      },
    ],
    painters: [
      { id: "builtin:openai", name: "OpenAI", owner: "app", maxReferences: 4 },
      {
        id: "addon:x:p",
        name: "Paints",
        owner: "addon",
        addonId: "x",
        providerId: "p",
        addonName: "Pix",
        maxReferences: 0,
      },
    ],
  };
  it("lists the writers of the app and of addons, and keeps a missing choice visible", () => {
    expect(writerOptions(providers)).toEqual([
      { value: "builtin", label: "Built-in" },
      { value: "addon:x:y", label: "Brief (Pix)" },
    ]);
    expect(writerOptions(providers, "addon:gone:w").at(-1)?.value).toBe("addon:gone:w");
  });
  it("lists the built-in painter choice and each addon painter, and maps a pick to a setting", () => {
    expect(painterOptions(providers, null)).toEqual([
      { value: "builtin", label: "Built-in (choose a connection)" },
      { value: "addon:x:p", label: "Paints (Pix)" },
    ]);
    expect(addonPainter(providers, "addon:x:p")).toEqual({
      kind: "addon",
      addonId: "x",
      providerId: "p",
    });
    expect(addonPainter(providers, "builtin")).toBeNull();
    expect(painterValue({ kind: "addon", addonId: "x", providerId: "p" })).toBe("addon:x:p");
    expect(
      painterOptions(providers, { kind: "addon", addonId: "z", providerId: "q" }),
    ).toHaveLength(3);
  });
});

describe("groupByMessage", () => {
  const make = (id: string, messageId: string | null, createdAt: number): StoredPicture => ({
    id,
    hash: id,
    chatId: "c",
    messageId,
    characterId: null,
    personaId: null,
    kind: "moment",
    madeBy: "user",
    request,
    writerId: "builtin",
    painterId: "p",
    modelId: null,
    width: null,
    height: null,
    createdAt,
  });
  it("groups by message, oldest first, skipping pictures with no message", () => {
    const groups = groupByMessage([make("2", "m", 20), make("1", "m", 10), make("3", null, 5)]);
    expect([...groups.keys()]).toEqual(["m"]);
    expect(groups.get("m")?.map((one) => one.id)).toEqual(["1", "2"]);
  });
});

describe("stageText", () => {
  it("says what is happening", () => {
    expect(stageText("writing")).toBe("Writing the picture description…");
    expect(stageText("painting")).toBe("Painting…");
  });
});
