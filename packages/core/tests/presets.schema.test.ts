import { PRESET_SCHEMA_VERSION, type PresetV1 } from "@thelazyinn/sdk";
import { describe, expect, it } from "vitest";
import { getBuiltInPresets, HEARTHSIDE_DEFAULT_PRESET, validatePresetV1 } from "../src/index.js";

function makeMinimalPreset(overrides: Partial<PresetV1> = {}): PresetV1 {
  return {
    schemaVersion: PRESET_SCHEMA_VERSION,
    id: "test.minimal",
    name: "Minimal Preset",
    sections: [
      {
        id: "style",
        title: "Style",
        controls: [
          {
            id: "pov",
            type: "radio",
            label: "POV",
            defaultValue: "third",
            options: [
              { value: "third", label: "Third", prompt: "Write in third person." },
              { value: "first", label: "First", prompt: "Write in first person." },
            ],
          },
        ],
      },
    ],
    blocks: [{ id: "core", name: "Core", prompt: "Stay in character as {{char.name}}." }],
    order: [
      "core",
      "pov",
      "@anchor:staticPrefix",
      "@anchor:beforeHistory",
      "@history",
      "@anchor:postHistory",
    ],
    ...overrides,
  };
}

describe("lazyinn-preset/v1 schema validation", () => {
  it("validates the bundled HEARTHSIDE_DEFAULT_PRESET", () => {
    const result = validatePresetV1(HEARTHSIDE_DEFAULT_PRESET);
    expect(result.ok).toBe(true);
    expect(getBuiltInPresets()).toHaveLength(1);
    expect(HEARTHSIDE_DEFAULT_PRESET.id).toBe("thelazyinn.hearthside-default");
  });

  it("rejects unknown or hallucinated keys across preset, controls, and conditions", () => {
    const withSampler = { ...makeMinimalPreset(), temperature: 0.7 };
    expect(validatePresetV1(withSampler).ok).toBe(false);

    const withBadCond = makeMinimalPreset({
      blocks: [
        {
          id: "core",
          name: "Core",
          prompt: "Stay in character.",
          showWhen: {
            control: "pov",
            eq: "third",
            gt: 1,
          } as unknown as PresetV1["blocks"][number]["showWhen"],
        },
      ],
    });
    expect(validatePresetV1(withBadCond).ok).toBe(false);
  });

  it("rejects missing, duplicate, unknown, or malformed @history / order[] entries", () => {
    const missingHistory = makeMinimalPreset({ order: ["core", "pov"] });
    expect(validatePresetV1(missingHistory).ok).toBe(false);

    const duplicateHistory = makeMinimalPreset({ order: ["core", "pov", "@history", "@history"] });
    expect(validatePresetV1(duplicateHistory).ok).toBe(false);

    const missingPromptControl = makeMinimalPreset({ order: ["core", "@history"] });
    expect(validatePresetV1(missingPromptControl).ok).toBe(false);

    const unknownOrderId = makeMinimalPreset({ order: ["core", "pov", "ghost", "@history"] });
    expect(validatePresetV1(unknownOrderId).ok).toBe(false);

    const unknownMarker = makeMinimalPreset({
      order: ["core", "pov", "@cacheBreakpoint", "@history"],
    });
    expect(validatePresetV1(unknownMarker).ok).toBe(false);
  });

  it("enforces value-only vs prompt-emitting vs depth-injected control placement rules", () => {
    const validValueOnly = makeMinimalPreset({
      sections: [
        {
          id: "style",
          title: "Style",
          controls: [
            {
              id: "wordTarget",
              type: "slider",
              label: "Word Target",
              min: 100,
              max: 500,
              step: 50,
              defaultValue: 250,
            },
            {
              id: "note",
              type: "text",
              label: "Note",
              defaultValue: "",
              depth: 2,
              prompt: "[Note: {{value}}]",
            },
          ],
        },
      ],
      blocks: [{ id: "core", name: "Core", prompt: "Target {{control.wordTarget}} words." }],
      order: ["core", "@history"],
    });
    expect(validatePresetV1(validValueOnly).ok).toBe(true);

    const valueOnlyInOrder = makeMinimalPreset({
      sections: [
        {
          id: "style",
          title: "Style",
          controls: [
            {
              id: "wordTarget",
              type: "slider",
              label: "Word Target",
              min: 100,
              max: 500,
              step: 50,
              defaultValue: 250,
            },
          ],
        },
      ],
      order: ["core", "wordTarget", "@history"],
    });
    expect(validatePresetV1(valueOnlyInOrder).ok).toBe(false);

    const depthInOrder = makeMinimalPreset({
      sections: [
        {
          id: "style",
          title: "Style",
          controls: [
            {
              id: "note",
              type: "text",
              label: "Note",
              defaultValue: "",
              depth: 1,
              prompt: "{{value}}",
            },
          ],
        },
      ],
      order: ["core", "note", "@history"],
    });
    expect(validatePresetV1(depthInOrder).ok).toBe(false);

    const valueOnlyWithDepth = makeMinimalPreset({
      sections: [
        {
          id: "style",
          title: "Style",
          controls: [
            {
              id: "wordTarget",
              type: "slider",
              label: "Word Target",
              min: 100,
              max: 500,
              step: 50,
              defaultValue: 250,
              depth: 1,
            },
          ],
        },
      ],
      order: ["core", "@history"],
    });
    expect(validatePresetV1(valueOnlyWithDepth).ok).toBe(false);
  });

  it("rejects empty prompts, duplicate IDs, and invalid control invariants", () => {
    const emptyPrompt = makeMinimalPreset({
      blocks: [{ id: "core", name: "Core", prompt: "   " }],
    });
    expect(validatePresetV1(emptyPrompt).ok).toBe(false);

    const collidingControlAndBlock = makeMinimalPreset({
      blocks: [{ id: "pov", name: "POV", prompt: "Duplicate ID." }],
    });
    expect(validatePresetV1(collidingControlAndBlock).ok).toBe(false);

    const badSlider = makeMinimalPreset({
      sections: [
        {
          id: "s",
          title: "S",
          controls: [
            {
              id: "temp",
              type: "slider",
              label: "Temp",
              min: 10,
              max: 5,
              step: 1,
              defaultValue: 6,
            },
          ],
        },
      ],
      order: ["core", "@history"],
    });
    expect(validatePresetV1(badSlider).ok).toBe(false);

    const emptyTag = makeMinimalPreset({
      sections: [
        {
          id: "s",
          title: "S",
          controls: [
            {
              id: "cues",
              type: "tags",
              label: "Cues",
              defaultValue: ["  "],
              prompt: "{{value}}",
            },
          ],
        },
      ],
      order: ["core", "cues", "@history"],
    });
    expect(validatePresetV1(emptyTag).ok).toBe(false);
  });

  it("rejects invalid showWhen operator/control mismatches, excessive nesting, and DAG cycles", () => {
    const mismatchedEq = makeMinimalPreset({
      blocks: [
        {
          id: "core",
          name: "Core",
          prompt: "Core",
          showWhen: { control: "pov", eq: true },
        },
      ],
    });
    expect(validatePresetV1(mismatchedEq).ok).toBe(false);

    const selfReferencingSection = makeMinimalPreset({
      sections: [
        {
          id: "style",
          title: "Style",
          showWhen: { control: "pov", eq: "third" },
          controls: [
            {
              id: "pov",
              type: "radio",
              label: "POV",
              defaultValue: "third",
              options: [{ value: "third", label: "Third", prompt: "Third." }],
            },
          ],
        },
      ],
    });
    expect(validatePresetV1(selfReferencingSection).ok).toBe(false);

    const mutualControlCycle = makeMinimalPreset({
      sections: [
        {
          id: "s",
          title: "S",
          controls: [
            {
              id: "a",
              type: "toggle",
              label: "A",
              defaultValue: true,
              showWhen: { control: "b", eq: true },
              prompt: "A",
            },
            {
              id: "b",
              type: "toggle",
              label: "B",
              defaultValue: true,
              showWhen: { varNonEmpty: "control.c" },
              prompt: "B",
            },
            {
              id: "c",
              type: "text",
              label: "C",
              defaultValue: "hi",
              showWhen: { control: "a", eq: true },
              prompt: "C: {{value}}",
            },
          ],
        },
      ],
      order: ["core", "a", "b", "c", "@history"],
    });
    expect(validatePresetV1(mutualControlCycle).ok).toBe(false);

    let deepCond: PresetV1["blocks"][number]["showWhen"] = { flag: "isGroupChat" };
    for (let i = 0; i < 8; i += 1) {
      deepCond = { not: deepCond };
    }
    const maxAllowedDepth = makeMinimalPreset({
      blocks: [{ id: "core", name: "Core", prompt: "Core", showWhen: deepCond }],
    });
    expect(validatePresetV1(maxAllowedDepth).ok).toBe(true);

    const tooDeep = makeMinimalPreset({
      blocks: [{ id: "core", name: "Core", prompt: "Core", showWhen: { not: deepCond } }],
    });
    expect(validatePresetV1(tooDeep).ok).toBe(false);
  });

  it("validates depth blocks, cross-section DAG cycles, and all remaining control/condition edge cases", () => {
    const validDepthBlock = makeMinimalPreset({
      blocks: [
        { id: "core", name: "Core", prompt: "Core" },
        { id: "depthBlock", name: "Depth", depth: 2, prompt: "In history" },
      ],
      order: ["core", "pov", "@history"],
    });
    expect(validatePresetV1(validDepthBlock).ok).toBe(true);

    const depthBlockInOrder = makeMinimalPreset({
      blocks: [
        { id: "core", name: "Core", prompt: "Core" },
        { id: "depthBlock", name: "Depth", depth: 2, prompt: "In history" },
      ],
      order: ["core", "pov", "depthBlock", "@history"],
    });
    expect(validatePresetV1(depthBlockInOrder).ok).toBe(false);

    const omittedNonDepthBlock = makeMinimalPreset({
      blocks: [
        { id: "core", name: "Core", prompt: "Core" },
        { id: "extra", name: "Extra", prompt: "Omitted" },
      ],
    });
    expect(validatePresetV1(omittedNonDepthBlock).ok).toBe(false);

    const crossSectionCycle = makeMinimalPreset({
      sections: [
        {
          id: "secA",
          title: "A",
          showWhen: { control: "ctrlB", eq: true },
          controls: [{ id: "ctrlA", type: "toggle", label: "CA", defaultValue: true }],
        },
        {
          id: "secB",
          title: "B",
          showWhen: { control: "ctrlA", eq: true },
          controls: [{ id: "ctrlB", type: "toggle", label: "CB", defaultValue: true }],
        },
      ],
      order: ["core", "@history"],
    });
    expect(validatePresetV1(crossSectionCycle).ok).toBe(false);

    const invalidCases: unknown[] = [
      makeMinimalPreset({
        sections: [
          {
            id: "s",
            title: "S",
            controls: [
              {
                id: "r",
                type: "radio",
                label: "R",
                defaultValue: "missing",
                options: [{ value: "a", label: "A", prompt: "A" }],
              },
            ],
          },
        ],
        order: ["core", "r", "@history"],
      }),
      makeMinimalPreset({
        sections: [
          {
            id: "s",
            title: "S",
            controls: [
              {
                id: "r",
                type: "select",
                label: "R",
                defaultValue: "a",
                options: [
                  { value: "a", label: "A", prompt: "A" },
                  { value: "a", label: "A2", prompt: "A2" },
                ],
              },
            ],
          },
        ],
        order: ["core", "r", "@history"],
      }),
      makeMinimalPreset({
        sections: [
          {
            id: "s",
            title: "S",
            controls: [
              {
                id: "c",
                type: "checklist",
                label: "C",
                defaultValue: ["a", "a"],
                options: [{ value: "a", label: "A", prompt: "A" }],
              },
            ],
          },
        ],
        order: ["core", "c", "@history"],
      }),
      makeMinimalPreset({
        sections: [
          {
            id: "s",
            title: "S",
            controls: [
              { id: "sl", type: "slider", label: "SL", min: 0, max: 10, step: 0, defaultValue: 5 },
            ],
          },
        ],
        order: ["core", "@history"],
      }),
      makeMinimalPreset({
        sections: [
          {
            id: "s",
            title: "S",
            controls: [
              {
                id: "txt",
                type: "text",
                label: "T",
                maxLength: 3,
                defaultValue: "toolong",
              },
            ],
          },
        ],
        order: ["core", "@history"],
      }),
      makeMinimalPreset({
        sections: [
          {
            id: "s",
            title: "S",
            controls: [
              {
                id: "tg",
                type: "tags",
                label: "TG",
                maxItems: 1,
                defaultValue: ["one", "two"],
              },
            ],
          },
        ],
        order: ["core", "@history"],
      }),
      makeMinimalPreset({
        blocks: [
          { id: "core", name: "Core", prompt: "Core", showWhen: { control: "pov", neq: 1 } },
        ],
      }),
      makeMinimalPreset({
        blocks: [
          {
            id: "core",
            name: "Core",
            prompt: "Core",
            showWhen: { control: "pov", contains: "third" },
          },
        ],
      }),
      makeMinimalPreset({
        blocks: [{ id: "core", name: "Core", prompt: "Core", showWhen: { control: "pov", gt: 1 } }],
      }),
      makeMinimalPreset({
        blocks: [{ id: "core", name: "Core", prompt: "Core", showWhen: { control: "pov" } }],
      }),
      {
        ...makeMinimalPreset(),
        blocks: [
          { id: "core", name: "Core", prompt: "Core", showWhen: { varNonEmpty: "chat.isGroup" } },
        ],
      },
      makeMinimalPreset({
        sections: [
          {
            id: "s",
            title: "S",
            controls: [{ id: "tog", type: "toggle", label: "T", defaultValue: true }],
          },
        ],
        blocks: [
          { id: "core", name: "Core", prompt: "Core", showWhen: { varNonEmpty: "control.tog" } },
        ],
        order: ["core", "@history"],
      }),
      makeMinimalPreset({
        blocks: [{ id: "core", name: "Core", prompt: "Core", showWhen: { all: [] } }],
      }),
    ];

    for (const candidate of invalidCases) {
      expect(validatePresetV1(candidate).ok).toBe(false);
    }
  });
});
