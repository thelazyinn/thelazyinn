import {
  type ChatMessage,
  type ChatParticipant,
  PRESET_SCHEMA_VERSION,
  type PresetV1,
  type PromptInjection,
} from "@thelazyinn/sdk";
import { describe, expect, it } from "vitest";
import { assemblePrompt, HEARTHSIDE_DEFAULT_PRESET } from "../src/index.js";

function msg(
  id: string,
  role: "user" | "assistant" | "system",
  text: string,
  senderParticipantId: string | null,
): ChatMessage {
  return {
    id,
    chatId: "chat-1",
    parentMessageId: null,
    senderParticipantId,
    role,
    parts: text ? [{ type: "text", text }] : [],
    text,
    createdAt: 1,
  };
}

const soloParticipants: readonly ChatParticipant[] = [
  {
    id: "p-user",
    chatId: "chat-1",
    kind: "human",
    role: "player",
    name: "Rowan",
    turnOrder: 0,
    isMuted: false,
  },
  {
    id: "p-lyra",
    chatId: "chat-1",
    kind: "ai",
    role: "npc",
    name: "Lyra",
    turnOrder: 1,
    isMuted: false,
  },
];

const groupParticipants: readonly ChatParticipant[] = [
  ...soloParticipants,
  {
    id: "p-garrick",
    chatId: "chat-1",
    kind: "ai",
    role: "npc",
    name: "Garrick",
    turnOrder: 2,
    isMuted: false,
  },
  {
    id: "p-muted",
    chatId: "chat-1",
    kind: "ai",
    role: "npc",
    name: "SilentGhost",
    turnOrder: 3,
    isMuted: true,
  },
];

describe("Core Prompt Assembler", () => {
  it("assembles HEARTHSIDE_DEFAULT_PRESET cleanly for 1:1 chats without group blocks or prefixes", () => {
    const result = assemblePrompt({
      preset: HEARTHSIDE_DEFAULT_PRESET,
      activeSpeaker: {
        participantId: "p-lyra",
        name: "Lyra",
        description: "{{char}} tends the lantern at the inn for {{user}}.",
        personality: "Warm, observant.",
      },
      activeUser: {
        participantId: "p-user",
        name: "Rowan",
        description: "Traveler with a muddy cloak.",
      },
      chat: { id: "chat-1", title: "Rainy Evening", participants: soloParticipants },
      branchMessages: [
        msg("m1", "user", "Evening, Lyra.", "p-user"),
        msg("m2", "assistant", "She sets a mug down.", "p-lyra"),
      ],
      hasTools: false,
    });

    expect(result.warnings).toEqual([]);
    expect(result.staticPrefixEndIndex).toBe(0);
    expect(result.messages).toHaveLength(3);
    expect(result.messages[0]?.role).toBe("system");
    expect(result.messages[0]?.content).toContain("Lyra tends the lantern at the inn for Rowan.");
    expect(result.messages[0]?.content).not.toContain("Active participants in this scene");
    expect(result.messages[1]?.content).toBe("Evening, Lyra.");
    expect(result.messages[2]?.content).toBe("She sets a mug down.");
  });

  it("preserves @anchor:staticPrefix KV boundary across coalesced system messages", () => {
    const addonInjections: { addonId: string; injection: PromptInjection }[] = [
      {
        addonId: "thelazyinn.lorebooks",
        injection: {
          id: "const-tavern",
          anchor: { zone: "staticPrefix" },
          content: "Lore: The Lazy Inn sits beside the misty river.",
        },
      },
      {
        addonId: "thelazyinn.lorebooks",
        injection: {
          id: "kw-rain",
          anchor: { zone: "beforeHistory" },
          content: "Lore: Thunderstorms flood the south road.",
        },
      },
      {
        addonId: "thelazyinn.rpg-tools",
        injection: {
          id: "hud",
          anchor: { zone: "postHistory" },
          content: "[HP: 20/20]",
        },
      },
    ];

    const result = assemblePrompt({
      preset: HEARTHSIDE_DEFAULT_PRESET,
      activeSpeaker: {
        participantId: "p-lyra",
        name: "Lyra",
        exampleDialogue: "<START>\n{{char}}: Pull up a chair.",
      },
      activeUser: { participantId: "p-user", name: "Rowan" },
      chat: { id: "chat-1", title: "Storm", participants: groupParticipants },
      branchMessages: [
        msg("m1", "user", "Rain again?", "p-user"),
        msg("m2", "assistant", "Seems so.", "p-lyra"),
      ],
      addonInjections,
      hasTools: true,
    });

    expect(result.staticPrefixEndIndex).toBe(0);
    const staticMsg = result.messages[0];
    if (!staticMsg) throw new Error("Expected staticPrefix message at index 0");
    expect(staticMsg.content).toContain("Lore: The Lazy Inn sits beside the misty river.");
    expect(staticMsg.sources).toContain("addon:thelazyinn.lorebooks:const-tavern");

    const preHistoryMsg = result.messages[1];
    if (!preHistoryMsg) throw new Error("Expected pre-history message at index 1");
    expect(preHistoryMsg.role).toBe("system");
    expect(preHistoryMsg.content).toContain("Lyra: Pull up a chair.");
    expect(preHistoryMsg.content).toContain(
      "Active participants in this scene: Rowan, Lyra, Garrick.",
    );
    expect(preHistoryMsg.content).not.toContain("SilentGhost");
    expect(preHistoryMsg.content).toContain("Lore: Thunderstorms flood the south road.");
    expect(preHistoryMsg.content).not.toContain("Lore: The Lazy Inn");

    expect(result.messages[2]?.content).toBe("Rowan: Rain again?");
    expect(result.messages[3]?.content).toBe("Lyra: Seems so.");
    expect(result.messages[4]?.content).toContain("[HP: 20/20]");
    expect(result.messages[4]?.content).toContain("[Write the next reply in character as Lyra.]");
  });

  it("interleaves depth items non-mutatingly with clamped-depth descending order and preset priority", () => {
    const result = assemblePrompt({
      preset: HEARTHSIDE_DEFAULT_PRESET,
      controlValues: {
        authorsNote: "Keep tension high ($1 $& {{char.name}}).",
      },
      activeSpeaker: { participantId: "p-lyra", name: "Lyra" },
      activeUser: { participantId: "p-user", name: "Rowan" },
      chat: { id: "chat-1", title: "Test", participants: soloParticipants },
      branchMessages: [msg("m1", "user", "Hello.", "p-user")],
      addonInjections: [
        {
          addonId: "b.addon",
          injection: { id: "d5", anchor: { zone: "inHistory", depth: 5 }, content: "Depth 5" },
        },
        {
          addonId: "a.addon",
          injection: {
            id: "d2-hi",
            anchor: { zone: "inHistory", depth: 2 },
            content: "Addon D2 Hi",
            priority: 10,
          },
        },
        {
          addonId: "a.addon",
          injection: { id: "d0", anchor: { zone: "inHistory", depth: 0 }, content: "Depth 0" },
        },
        {
          addonId: "bad.addon",
          injection: { id: "bad", anchor: { zone: "inHistory", depth: -1 }, content: "Invalid" },
        },
      ],
      hasTools: false,
    });

    expect(result.warnings.some((w) => w.code === "INVALID_ADDON_DEPTH")).toBe(true);
    const messages = result.messages;
    const preHistoryDepthMsg = messages[1];
    if (!preHistoryDepthMsg) throw new Error("Expected coalesced depth message at index 1");
    expect(preHistoryDepthMsg.role).toBe("system");

    const posD5 = preHistoryDepthMsg.content.indexOf("Depth 5");
    const posAuthorsNote = preHistoryDepthMsg.content.indexOf(
      "Keep tension high ($1 $& {{char.name}}).",
    );
    const posAddonD2 = preHistoryDepthMsg.content.indexOf("Addon D2 Hi");

    // Both depth 5 and depth 2 clamp before m1; depth 5 precedes depth 2, and preset precedes addon at depth 2.
    expect(posD5).toBeGreaterThanOrEqual(0);
    expect(posAuthorsNote).toBeGreaterThan(posD5);
    expect(posAddonD2).toBeGreaterThan(posAuthorsNote);
    expect(messages[2]?.content).toBe("Hello.");
    expect(messages[3]?.content).toBe("Depth 0");
  });

  it("splices multi-turn @history depths accurately and evaluates all showWhen operators", () => {
    const richPreset: PresetV1 = {
      schemaVersion: PRESET_SCHEMA_VERSION,
      id: "test.rich",
      name: "Rich",
      historyFormatting: { coalesceAdjacentSystem: false, speakerPrefixMode: "always" },
      sections: [
        {
          id: "opts",
          title: "Options",
          controls: [
            {
              id: "intensity",
              type: "slider",
              label: "Intensity",
              min: 1,
              max: 10,
              step: 1,
              defaultValue: 5,
            },
            {
              id: "mode",
              type: "select",
              label: "Mode",
              defaultValue: "mystery",
              options: [
                { value: "mystery", label: "Mystery", prompt: "Mode={{value}}" },
                { value: "cozy", label: "Cozy", prompt: "Mode={{value}}" },
              ],
            },
            {
              id: "tags",
              type: "tags",
              label: "Tags",
              maxItems: 2,
              defaultValue: ["rain"],
              prompt: "Tags: {{value}}",
            },
            {
              id: "checks",
              type: "checklist",
              label: "Checks",
              joinWith: " | ",
              defaultValue: ["a"],
              options: [
                { value: "a", label: "A", prompt: "RuleA({{value}})" },
                { value: "b", label: "B", prompt: "RuleB({{value}})" },
              ],
            },
            {
              id: "depthNote",
              type: "text",
              label: "Depth Note",
              depth: 2,
              defaultValue: "Two back",
              prompt: "D2={{value}}",
            },
          ],
        },
      ],
      blocks: [
        {
          id: "condBlock",
          name: "Conditional",
          showWhen: {
            all: [
              { control: "intensity", gte: 7, lte: 10 },
              { control: "mode", in: ["mystery", "noir"] },
              { control: "tags", contains: "fog" },
              { not: { varNonEmpty: "char.nickname" } },
            ],
          },
          prompt: "Conditions matched!",
        },
      ],
      order: ["mode", "tags", "checks", "condBlock", "@anchor:staticPrefix", "@history"],
    };

    const result = assemblePrompt({
      preset: richPreset,
      controlValues: {
        intensity: 8,
        tags: ["  fog  ", "", "lantern", "overflow"],
        checks: ["b", "unknown", "a", "b"],
      },
      activeSpeaker: { participantId: "p-lyra", name: "Lyra", nickname: "" },
      chat: { id: "chat-1", title: "Fog", participants: soloParticipants },
      branchMessages: [
        msg("m1", "user", "First", "p-user"),
        msg("m2", "assistant", "Second", "p-lyra"),
        msg("m3", "user", "Third", "p-user"),
      ],
      addonInjections: [
        {
          addonId: "a",
          injection: { id: "d1", anchor: { zone: "inHistory", depth: 1 }, content: "Addon D1" },
        },
      ],
      hasTools: false,
    });

    expect(result.warnings.map((w) => w.code)).toEqual([
      "INVALID_CONTROL_OVERRIDE",
      "INVALID_CONTROL_OVERRIDE",
    ]);
    expect(result.resolvedControlValues.tags).toEqual(["fog", "lantern"]);
    expect(result.resolvedControlValues.checks).toEqual(["b", "a"]);
    // `coalesceAdjacentSystem: false`: staticPrefixEndIndex is index of condBlock (index 3)
    expect(result.staticPrefixEndIndex).toBe(3);

    expect(result.messages.map((m) => m.content)).toEqual([
      "Mode=mystery",
      "Tags: fog, lantern",
      "RuleA(a) | RuleB(b)",
      "Conditions matched!",
      "Rowan: First",
      "D2=Two back",
      "Lyra: Second",
      "Addon D1",
      "Rowan: Third",
    ]);
  });

  it("handles hidden sections, value-only controls, offPrompt, assistant prefill, and override warnings", () => {
    const customPreset: PresetV1 = {
      schemaVersion: PRESET_SCHEMA_VERSION,
      id: "test.advanced",
      name: "Advanced",
      historyFormatting: { coalesceAdjacentSystem: false, speakerPrefixMode: "never" },
      sections: [
        {
          id: "master",
          title: "Master",
          controls: [
            { id: "enableExtra", type: "toggle", label: "Enable Extra", defaultValue: false },
            {
              id: "strictMode",
              type: "toggle",
              label: "Strict",
              defaultValue: false,
              prompt: "Strict ON",
              offPrompt: "Strict OFF",
            },
            {
              id: "wordGoal",
              type: "slider",
              label: "Word Goal",
              min: 50,
              max: 300,
              step: 50,
              defaultValue: 150,
            },
          ],
        },
        {
          id: "extraSection",
          title: "Extra",
          showWhen: { control: "enableExtra", eq: true },
          controls: [
            {
              id: "secretTag",
              type: "text",
              label: "Secret Tag",
              maxLength: 10,
              defaultValue: "shadow",
              prompt: "Secret: {{value}}",
            },
          ],
        },
      ],
      blocks: [
        {
          id: "main",
          name: "Main",
          prompt: "Goal={{control.wordGoal}} Secret=[{{control.secretTag}}] Nick={{char.nickname}}",
        },
        {
          id: "hiddenCheck",
          name: "Hidden Check",
          showWhen: { varNonEmpty: "control.secretTag" },
          prompt: "Should not appear when extraSection is hidden.",
        },
        {
          id: "disabledBlock",
          name: "Disabled",
          enabled: false,
          prompt: "Never emitted",
        },
        {
          id: "prefill",
          name: "Prefill",
          role: "assistant",
          prompt: "*She glances up.*",
        },
      ],
      order: [
        "main",
        "strictMode",
        "secretTag",
        "hiddenCheck",
        "disabledBlock",
        "@history",
        "prefill",
      ],
    };

    const result = assemblePrompt({
      preset: customPreset,
      controlValues: {
        unknownId: 123,
        wordGoal: 999,
        secretTag: "abcdefghijkl",
      },
      activeSpeaker: { participantId: "p-lyra", name: "Lyra", nickname: "   " },
      chat: { id: "chat-1", title: "Test", participants: groupParticipants },
      branchMessages: [msg("m0", "system", "Rolled 18", null), msg("m1", "user", "", "p-user")],
      hasTools: false,
    });

    expect(result.warnings.map((w) => w.code)).toEqual([
      "UNKNOWN_CONTROL_OVERRIDE",
      "INVALID_CONTROL_OVERRIDE",
      "INVALID_CONTROL_OVERRIDE",
    ]);
    // Preserved truncated value in resolvedControlValues even though extraSection is hidden
    expect(result.resolvedControlValues.secretTag).toBe("abcdefghij");
    expect(result.resolvedControlValues.wordGoal).toBe(150);

    const joined = result.messages.map((m) => m.content).join("\n");
    expect(joined).toContain("Goal=150 Secret=[] Nick=Lyra");
    expect(joined).toContain("Strict OFF");
    expect(joined).not.toContain("Should not appear");
    expect(joined).not.toContain("Never emitted");
    expect(
      result.messages.some((m) => m.sourceMessageId === "m0" && m.content === "Rolled 18"),
    ).toBe(true);
    expect(result.messages.some((m) => m.sourceMessageId === "m1" && m.content === "")).toBe(true);
    expect(result.messages.at(-1)).toMatchObject({
      role: "assistant",
      content: "*She glances up.*",
    });
  });

  it("docks addon injections at fallback positions when @anchor:* markers are omitted", () => {
    const barePreset: PresetV1 = {
      schemaVersion: PRESET_SCHEMA_VERSION,
      id: "test.bare",
      name: "Bare",
      sections: [],
      blocks: [{ id: "sys", name: "Sys", prompt: "Base system." }],
      order: ["sys", "@history"],
    };

    const result = assemblePrompt({
      preset: barePreset,
      activeSpeaker: { participantId: "p-lyra", name: "Lyra" },
      chat: { id: "chat-1", title: "Test", participants: soloParticipants },
      branchMessages: [msg("m1", "user", "Hi", "p-user")],
      addonInjections: [
        {
          addonId: "a",
          injection: { id: "s1", anchor: { zone: "staticPrefix" }, content: "Static" },
        },
        {
          addonId: "a",
          injection: { id: "b1", anchor: { zone: "beforeHistory" }, content: "Before" },
        },
        { addonId: "a", injection: { id: "p1", anchor: { zone: "postHistory" }, content: "Post" } },
      ],
      hasTools: false,
    });

    expect(result.staticPrefixEndIndex).toBe(0);
    expect(result.messages[0]?.content).toBe("Static");
    expect(result.messages[1]?.content).toBe("Base system.\n\nBefore");
    expect(result.messages[2]?.content).toBe("Hi");
    expect(result.messages[3]?.content).toBe("Post");
  });

  it("covers empty history, depth block ordering, muted/multi-human prefixing, macro isolation, and tie-breaking", () => {
    const multiHumanParticipants: readonly ChatParticipant[] = [
      {
        id: "h1",
        chatId: "chat-1",
        kind: "human",
        role: "player",
        name: "Alice $&",
        turnOrder: 0,
        isMuted: false,
      },
      {
        id: "h2",
        chatId: "chat-1",
        kind: "human",
        role: "player",
        name: "Bob",
        turnOrder: 1,
        isMuted: true,
      },
      {
        id: "a1",
        chatId: "chat-1",
        kind: "ai",
        role: "npc",
        name: "{{user}}",
        turnOrder: 2,
        isMuted: false,
      },
    ];

    const preset: PresetV1 = {
      schemaVersion: PRESET_SCHEMA_VERSION,
      id: "test.edges",
      name: "Edges",
      historyFormatting: { coalesceAdjacentSystem: true, speakerPrefixMode: "groupOnly" },
      sections: [
        {
          id: "s",
          title: "S",
          controls: [
            {
              id: "depthCtrl",
              type: "text",
              label: "DepthCtrl",
              depth: 2,
              defaultValue: "CtrlD2",
              prompt: "{{value}}",
            },
            {
              id: "tagTrim",
              type: "tags",
              label: "Tags",
              defaultValue: [],
              prompt: "Tags:{{value}}",
            },
            {
              id: "tog",
              type: "toggle",
              label: "Toggle",
              defaultValue: false,
              prompt: "On",
            },
            {
              id: "num",
              type: "slider",
              label: "Num",
              min: 0,
              max: 10,
              step: 1,
              defaultValue: 3,
            },
          ],
        },
      ],
      blocks: [
        {
          id: "macroSafe",
          name: "MacroSafe",
          role: "user",
          prompt: "Desc={{char.description}}",
        },
        {
          id: "keepEmpty",
          name: "KeepEmpty",
          skipIfEmpty: false,
          prompt: "   ",
        },
        {
          id: "depthBlock",
          name: "DepthBlock",
          depth: 2,
          prompt: "BlockD2",
        },
      ],
      order: ["@anchor:staticPrefix", "macroSafe", "tagTrim", "tog", "keepEmpty", "@history"],
    };

    const emptyChatResult = assemblePrompt({
      preset,
      controlValues: {
        tagTrim: ["  onlyTrimmed  "],
        tog: "not-bool" as unknown as boolean,
        num: Number.NaN,
      },
      activeSpeaker: {
        participantId: "a1",
        name: "{{user}}",
        description: "Meet {{char}} and {{user}}.",
      },
      activeUser: { participantId: "h1", name: "Alice $&" },
      chat: { id: "chat-1", title: "Edge", participants: multiHumanParticipants },
      branchMessages: [msg("m1", "user", "Muted speaker line", "h2")],
      addonInjections: [
        {
          addonId: "z.addon",
          injection: { id: "b", anchor: { zone: "inHistory", depth: 2 }, content: "AddonZ" },
        },
        {
          addonId: "a.addon",
          injection: { id: "a", anchor: { zone: "inHistory", depth: 2 }, content: "AddonA" },
        },
        {
          addonId: "empty.addon",
          injection: { id: "e", anchor: { zone: "postHistory" }, content: "   " },
        },
        {
          addonId: "bad.tags",
          injection: { id: "d", anchor: { zone: "inHistory", depth: 5 }, content: "TopD5" },
        },
      ],
      hasTools: false,
    });

    // Empty @anchor:staticPrefix before any messages yields staticPrefixEndIndex === -1
    expect(emptyChatResult.staticPrefixEndIndex).toBe(-1);
    expect(emptyChatResult.warnings.map((w) => w.code)).toEqual([
      "INVALID_CONTROL_OVERRIDE",
      "INVALID_CONTROL_OVERRIDE",
      "INVALID_CONTROL_OVERRIDE",
    ]);
    expect(emptyChatResult.resolvedControlValues.tagTrim).toEqual(["onlyTrimmed"]);

    // Non-system macroSafe does not coalesce with system tagTrim; macro avoids double expansion
    expect(emptyChatResult.messages[0]).toMatchObject({
      role: "user",
      content: "Desc=Meet {{user}} and Alice $&.",
    });

    // Coalesced system block before history keeps TopD5 -> CtrlD2 -> BlockD2 -> AddonA -> AddonZ
    const preHistory = emptyChatResult.messages[1];
    if (!preHistory) throw new Error("Expected coalesced pre-history system message");
    expect(preHistory.sources).toContain("preset:keepEmpty");
    const iTop = preHistory.content.indexOf("TopD5");
    const iCtrl = preHistory.content.indexOf("CtrlD2");
    const iBlk = preHistory.content.indexOf("BlockD2");
    const iA = preHistory.content.indexOf("AddonA");
    const iZ = preHistory.content.indexOf("AddonZ");
    expect(iTop).toBeGreaterThan(-1);
    expect(iCtrl).toBeGreaterThan(iTop);
    expect(iBlk).toBeGreaterThan(iCtrl);
    expect(iA).toBeGreaterThan(iBlk);
    expect(iZ).toBeGreaterThan(iA);

    // Multi-human group chat prefixes muted historical participant
    expect(emptyChatResult.messages.at(-1)?.content).toBe("Bob: Muted speaker line");

    // Empty branchMessages still orders depth items descending
    const zeroHistoryResult = assemblePrompt({
      preset,
      activeSpeaker: { participantId: "a1", name: "Lyra" },
      chat: { id: "chat-1", title: "Empty", participants: soloParticipants },
      branchMessages: [],
      addonInjections: [
        {
          addonId: "a",
          injection: { id: "d0", anchor: { zone: "inHistory", depth: 0 }, content: "BottomD0" },
        },
        {
          addonId: "a",
          injection: { id: "d5", anchor: { zone: "inHistory", depth: 5 }, content: "TopD5" },
        },
      ],
      hasTools: false,
    });
    const lastContent = zeroHistoryResult.messages.at(-1)?.content ?? "";
    expect(lastContent.indexOf("TopD5")).toBeLessThan(lastContent.indexOf("CtrlD2"));
    expect(lastContent.indexOf("CtrlD2")).toBeLessThan(lastContent.indexOf("BottomD0"));
  });

  describe("card instructions, macros, and nicknames", () => {
    const chat = { id: "chat-1", title: "Inn", participants: soloParticipants };
    const activeUser = { participantId: "p-user", name: "Rowan" };

    it("sends the card's own system prompt and post-history instructions", () => {
      const result = assemblePrompt({
        preset: HEARTHSIDE_DEFAULT_PRESET,
        activeSpeaker: {
          participantId: "p-lyra",
          name: "Lyra",
          systemPrompt: "{{original}}\nNarrate {{char}} as a weary innkeeper.",
          postHistoryInstructions: "Never reveal {{user}}'s secret. {{ORIGINAL}}",
        },
        activeUser,
        chat,
        branchMessages: [msg("m1", "user", "Evening.", "p-user")],
        hasTools: false,
      });

      const prefix = result.messages
        .slice(0, result.staticPrefixEndIndex + 1)
        .map((m) => m.content)
        .join("\n");
      expect(prefix).toContain("Narrate Lyra as a weary innkeeper.");
      expect(result.messages.at(-1)).toMatchObject({
        role: "system",
        content: "Never reveal Rowan's secret.",
        sources: ["preset:cardPostHistory"],
      });
    });

    it("adds nothing when the card has no instructions beyond {{original}}", () => {
      const result = assemblePrompt({
        preset: HEARTHSIDE_DEFAULT_PRESET,
        activeSpeaker: {
          participantId: "p-lyra",
          name: "Lyra",
          systemPrompt: "{{original}}",
          postHistoryInstructions: "",
        },
        activeUser,
        chat,
        branchMessages: [],
        hasTools: false,
      });
      const sources = result.messages.flatMap((m) => m.sources);
      expect(sources).not.toContain("preset:cardSystemPrompt");
      expect(sources).not.toContain("preset:cardPostHistory");
    });

    it("expands {{char}} and {{user}} in text and tags values without changing the stored value", () => {
      const result = assemblePrompt({
        preset: HEARTHSIDE_DEFAULT_PRESET,
        controlValues: {
          authorsNote: "{{char}} distrusts {{User}}",
          styleCues: ["{{char}}-centric"],
        },
        activeSpeaker: { participantId: "p-lyra", name: "Lyra" },
        activeUser,
        chat,
        branchMessages: [],
        hasTools: false,
      });
      const all = result.messages.map((m) => m.content).join("\n");
      expect(all).toContain("[Author's Note: Lyra distrusts Rowan]");
      expect(all).toContain("Lyra-centric");
      expect(result.resolvedControlValues.authorsNote).toBe("{{char}} distrusts {{User}}");
    });

    it("expands macros in {{control.*}} references", () => {
      const preset: PresetV1 = {
        schemaVersion: PRESET_SCHEMA_VERSION,
        id: "test.refs",
        name: "Refs",
        sections: [
          {
            id: "s",
            title: "S",
            controls: [{ id: "goal", type: "text", label: "Goal", defaultValue: "Help {{user}}" }],
          },
        ],
        blocks: [{ id: "b", name: "B", prompt: "Goal: {{control.goal}}" }],
        order: ["b", "@history"],
      };
      const result = assemblePrompt({
        preset,
        activeSpeaker: { participantId: "p-lyra", name: "Lyra" },
        activeUser,
        chat,
        branchMessages: [],
        hasTools: false,
      });
      expect(result.messages[0]?.content).toBe("Goal: Help Rowan");
    });

    it.each([
      { zone: "staticPrefix" },
      { zone: "beforeHistory" },
      { zone: "inHistory", depth: 0 },
      { zone: "postHistory" },
    ] as const)("expands macros in addon injections at $zone", (anchor) => {
      const result = assemblePrompt({
        preset: HEARTHSIDE_DEFAULT_PRESET,
        activeSpeaker: { participantId: "p-lyra", name: "Lyra" },
        activeUser,
        chat,
        branchMessages: [],
        addonInjections: [
          {
            addonId: "lore",
            injection: { id: "e", anchor, content: "{{char}} owes {{user}} a debt." },
          },
        ],
        hasTools: false,
      });
      expect(result.messages.map((m) => m.content).join("\n")).toContain("Lyra owes Rowan a debt.");
    });

    it("accepts injections whose fields are prototype getters", () => {
      class Injection implements PromptInjection {
        get id() {
          return "e";
        }
        get anchor() {
          return { zone: "postHistory" } as const;
        }
        get content() {
          return "{{char}} waits.";
        }
      }
      const result = assemblePrompt({
        preset: HEARTHSIDE_DEFAULT_PRESET,
        activeSpeaker: { participantId: "p-lyra", name: "Lyra" },
        activeUser,
        chat,
        branchMessages: [],
        addonInjections: [{ addonId: "lore", injection: new Injection() }],
        hasTools: false,
      });
      expect(result.messages.at(-1)?.content).toContain("Lyra waits.");
    });

    it("uses the card nickname for {{char}} and the full name for {{char.name}}", () => {
      const preset: PresetV1 = {
        schemaVersion: PRESET_SCHEMA_VERSION,
        id: "test.nickname",
        name: "Nickname",
        sections: [],
        blocks: [{ id: "b", name: "B", prompt: "{{char}} / {{char.name}} / {{char.description}}" }],
        order: ["b", "@history"],
      };
      const render = (nickname?: string) =>
        assemblePrompt({
          preset,
          activeSpeaker: {
            participantId: "p-lyra",
            name: "Lyra Vale (v2)",
            nickname,
            description: "{{char}} sings.",
          },
          activeUser,
          chat,
          branchMessages: [],
          hasTools: false,
        }).messages[0]?.content;

      expect(render("Lyra")).toBe("Lyra / Lyra Vale (v2) / Lyra sings.");
      expect(render("  ")).toBe("Lyra Vale (v2) / Lyra Vale (v2) / Lyra Vale (v2) sings.");
    });
  });
});
