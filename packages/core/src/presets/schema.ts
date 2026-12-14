import {
  BUILTIN_TEMPLATE_VARS,
  PRESET_CONDITION_FLAGS,
  PRESET_SCHEMA_VERSION,
  PROMPT_ONLY_TEMPLATE_VARS,
  type PresetCondition,
  type PresetControl,
  type PresetOrderMarker,
  type PresetV1,
  type PresetValidationResult,
  type VarNonEmptyTarget,
} from "@thelazyinn/sdk";
import { z } from "zod";
import { buildVisibilityGraph, sortVisibilityGraph } from "./conditions.js";

const PRESET_ID_REGEX = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const ITEM_ID_REGEX = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;
const MAX_SHOW_WHEN_DEPTH = 8;

const MAX_INPUT_DEPTH = 64;

const MARKER_SEQUENCE: readonly string[] = [
  "@anchor:staticPrefix",
  "@anchor:beforeHistory",
  "@history",
  "@anchor:postHistory",
] satisfies PresetOrderMarker[];
const ORDER_MARKERS: ReadonlySet<string> = new Set(MARKER_SEQUENCE);

const BUILTIN_TEMPLATE_VAR_SET: ReadonlySet<string> = new Set(BUILTIN_TEMPLATE_VARS);
const PROMPT_TEMPLATE_VAR_SET: ReadonlySet<string> = new Set([
  ...BUILTIN_TEMPLATE_VARS,
  ...PROMPT_ONLY_TEMPLATE_VARS,
]);

function isVarNonEmptyTargetSyntax(value: string): value is VarNonEmptyTarget {
  return (
    BUILTIN_TEMPLATE_VAR_SET.has(value) ||
    (value.startsWith("control.") && value.length > "control.".length)
  );
}

const nonEmptyTrimmedString = z
  .string()
  .refine((value) => value.trim().length > 0, "Must not be empty or whitespace-only");

const itemIdSchema = z
  .string()
  .regex(ITEM_ID_REGEX, "ID must start with a letter and match ^[a-zA-Z][a-zA-Z0-9_-]{0,63}$");

const roleSchema = z.enum(["system", "user", "assistant"]);
const depthSchema = z.number().int().min(0);
const primitiveLiteralSchema = z.union([z.boolean(), z.string(), z.number().finite()]);

export const PresetConditionSchema: z.ZodType<PresetCondition> = z.lazy(() =>
  z.union([
    z.strictObject({
      control: z.string().min(1),
      eq: primitiveLiteralSchema,
    }),
    z.strictObject({
      control: z.string().min(1),
      neq: primitiveLiteralSchema,
    }),
    z.strictObject({
      control: z.string().min(1),
      in: z.array(primitiveLiteralSchema).min(1),
    }),
    z.strictObject({
      control: z.string().min(1),
      contains: z.string().min(1),
    }),
    z
      .strictObject({
        control: z.string().min(1),
        gt: z.number().finite().optional(),
        gte: z.number().finite().optional(),
        lt: z.number().finite().optional(),
        lte: z.number().finite().optional(),
      })
      .refine(
        (cond) =>
          cond.gt !== undefined ||
          cond.gte !== undefined ||
          cond.lt !== undefined ||
          cond.lte !== undefined,
        "Range condition requires at least one bound (gt, gte, lt, lte)",
      ),
    z.strictObject({
      varNonEmpty: z
        .string()
        .min(1)
        .refine(
          isVarNonEmptyTargetSyntax,
          "varNonEmpty must be a built-in template variable or control.<id>",
        ),
    }),
    z.strictObject({
      flag: z.enum(PRESET_CONDITION_FLAGS),
    }),
    z.strictObject({
      all: z.array(PresetConditionSchema).min(1),
    }),
    z.strictObject({
      any: z.array(PresetConditionSchema).min(1),
    }),
    z.strictObject({
      not: PresetConditionSchema,
    }),
  ]),
);

const PresetChoiceOptionSchema = z.strictObject({
  value: z.string().min(1),
  label: nonEmptyTrimmedString,
  description: z.string().optional(),
  prompt: nonEmptyTrimmedString.optional(),
});

const baseControlShape = {
  id: itemIdSchema,
  label: nonEmptyTrimmedString,
  description: z.string().optional(),
  role: roleSchema.optional(),
  depth: depthSchema.optional(),
  showWhen: PresetConditionSchema.optional(),
};

export const PresetControlSchema = z.discriminatedUnion("type", [
  z.strictObject({
    ...baseControlShape,
    type: z.literal("toggle"),
    defaultValue: z.boolean(),
    prompt: nonEmptyTrimmedString.optional(),
    offPrompt: nonEmptyTrimmedString.optional(),
  }),
  z.strictObject({
    ...baseControlShape,
    type: z.literal("radio"),
    options: z.array(PresetChoiceOptionSchema).min(1),
    defaultValue: z.string().min(1),
  }),
  z.strictObject({
    ...baseControlShape,
    type: z.literal("select"),
    options: z.array(PresetChoiceOptionSchema).min(1),
    defaultValue: z.string().min(1),
  }),
  z.strictObject({
    ...baseControlShape,
    type: z.literal("checklist"),
    options: z.array(PresetChoiceOptionSchema).min(1),
    defaultValue: z.array(z.string().min(1)),
    joinWith: z.string().optional(),
  }),
  z.strictObject({
    ...baseControlShape,
    type: z.literal("slider"),
    min: z.number().finite(),
    max: z.number().finite(),
    step: z.number().finite().positive(),
    unit: z.string().optional(),
    defaultValue: z.number().finite(),
    prompt: nonEmptyTrimmedString.optional(),
  }),
  z.strictObject({
    ...baseControlShape,
    type: z.literal("text"),
    multiline: z.boolean().optional(),
    placeholder: z.string().optional(),
    maxLength: z.number().int().positive().optional(),
    defaultValue: z.string(),
    prompt: nonEmptyTrimmedString.optional(),
  }),
  z.strictObject({
    ...baseControlShape,
    type: z.literal("tags"),
    placeholder: z.string().optional(),
    maxItems: z.number().int().positive().optional(),
    defaultValue: z.array(nonEmptyTrimmedString),
    prompt: nonEmptyTrimmedString.optional(),
  }),
]);

export const PresetSectionSchema = z.strictObject({
  id: itemIdSchema,
  title: nonEmptyTrimmedString,
  description: z.string().optional(),
  collapsedByDefault: z.boolean().optional(),
  showWhen: PresetConditionSchema.optional(),
  controls: z.array(PresetControlSchema),
});

export const PresetPromptBlockSchema = z.strictObject({
  id: itemIdSchema,
  name: nonEmptyTrimmedString,
  description: z.string().optional(),
  enabled: z.boolean().optional(),
  role: roleSchema.optional(),
  depth: depthSchema.optional(),
  showWhen: PresetConditionSchema.optional(),
  prompt: nonEmptyTrimmedString,
  skipIfEmpty: z.boolean().optional(),
});

const PresetHistoryFormattingSchema = z.strictObject({
  speakerPrefixMode: z.enum(["groupOnly", "always", "never"]).optional(),
  speakerPrefixTemplate: z.string().optional(),
  coalesceAdjacentSystem: z.boolean().optional(),
});

function isPromptEmittingControl(control: PresetControl): boolean {
  if ("options" in control) {
    return control.options.some((opt) => opt.prompt !== undefined);
  }
  if (control.type === "toggle") {
    return control.prompt !== undefined || control.offPrompt !== undefined;
  }
  return control.prompt !== undefined;
}

function addIssue(ctx: z.RefinementCtx, path: readonly (string | number)[], message: string): void {
  ctx.addIssue({
    code: "custom",
    path: [...path],
    message,
  });
}

function literalMatchesControl(
  literal: boolean | string | number,
  control: PresetControl,
): boolean {
  if (control.type === "toggle") return typeof literal === "boolean";
  if (control.type === "slider") return typeof literal === "number";
  if (control.type === "radio" || control.type === "select" || control.type === "text") {
    return typeof literal === "string";
  }
  return false;
}

function unreachableLiteralReason(
  literal: boolean | string | number,
  control: PresetControl,
): string | undefined {
  if ("options" in control && !control.options.some((opt) => opt.value === literal)) {
    return `"${String(literal)}" is not an option of "${control.id}".`;
  }
  if (
    control.type === "slider" &&
    typeof literal === "number" &&
    (literal < control.min || literal > control.max)
  ) {
    return `${literal} is outside the range [${control.min}, ${control.max}] of "${control.id}".`;
  }
  if (
    control.type === "text" &&
    control.maxLength !== undefined &&
    typeof literal === "string" &&
    literal.length > control.maxLength
  ) {
    return `"${literal}" is longer than maxLength (${control.maxLength}) of "${control.id}".`;
  }
  return undefined;
}

function validateTemplate(
  template: string | undefined,
  path: readonly (string | number)[],
  isAllowed: (name: string) => boolean,
  ctx: z.RefinementCtx,
): void {
  if (template === undefined) return;
  const remainder = template.replace(/\{\{([^{}]*)\}\}/g, (placeholder, name: string) => {
    if (!isAllowed(name.trim())) {
      addIssue(ctx, path, `Unknown template variable "${placeholder}".`);
    }
    return " ";
  });
  if (remainder.includes("{{")) {
    addIssue(ctx, path, 'Nested or unclosed "{{" placeholder.');
  }
}

function validateConditionNode(
  condition: PresetCondition,
  path: readonly (string | number)[],
  depth: number,
  controlMap: ReadonlyMap<string, PresetControl>,
  ctx: z.RefinementCtx,
): void {
  if (depth > MAX_SHOW_WHEN_DEPTH) {
    addIssue(ctx, path, `showWhen nesting exceeds maximum depth of ${MAX_SHOW_WHEN_DEPTH}.`);
    return;
  }

  if ("all" in condition) {
    for (const [idx, child] of condition.all.entries()) {
      validateConditionNode(child, [...path, "all", idx], depth + 1, controlMap, ctx);
    }
    return;
  }
  if ("any" in condition) {
    for (const [idx, child] of condition.any.entries()) {
      validateConditionNode(child, [...path, "any", idx], depth + 1, controlMap, ctx);
    }
    return;
  }
  if ("not" in condition) {
    validateConditionNode(condition.not, [...path, "not"], depth + 1, controlMap, ctx);
    return;
  }
  if ("flag" in condition) {
    return;
  }
  if ("varNonEmpty" in condition) {
    if (!condition.varNonEmpty.startsWith("control.")) return;
    const targetId = condition.varNonEmpty.slice("control.".length);
    const target = controlMap.get(targetId);
    if (!target) {
      addIssue(ctx, [...path, "varNonEmpty"], `Unknown control "${targetId}" in varNonEmpty.`);
      return;
    }
    if (target.type === "toggle" || target.type === "slider") {
      addIssue(
        ctx,
        [...path, "varNonEmpty"],
        `varNonEmpty cannot target "${target.type}" control "${targetId}".`,
      );
    }
    return;
  }

  const target = controlMap.get(condition.control);
  if (!target) {
    addIssue(ctx, [...path, "control"], `Unknown control "${condition.control}" in showWhen.`);
    return;
  }

  if ("eq" in condition || "neq" in condition) {
    const literal = "eq" in condition ? condition.eq : condition.neq;
    const field = "eq" in condition ? "eq" : "neq";
    if (!literalMatchesControl(literal, target)) {
      addIssue(
        ctx,
        [...path, field],
        `Operator "${field}" with ${typeof literal} does not match "${target.type}" control "${target.id}".`,
      );
      return;
    }
    const reason = unreachableLiteralReason(literal, target);
    if (reason) addIssue(ctx, [...path, field], reason);
    return;
  }

  if ("in" in condition) {
    if (target.type === "tags" || target.type === "checklist") {
      addIssue(
        ctx,
        [...path, "in"],
        `Operator "in" is not valid on "${target.type}" control "${target.id}"; use "contains".`,
      );
      return;
    }
    condition.in.forEach((item, idx) => {
      if (!literalMatchesControl(item, target)) {
        addIssue(
          ctx,
          [...path, "in", idx],
          `Value of type ${typeof item} in "in" does not match "${target.type}" control "${target.id}".`,
        );
        return;
      }
      const reason = unreachableLiteralReason(item, target);
      if (reason) addIssue(ctx, [...path, "in", idx], reason);
    });
    return;
  }

  if ("contains" in condition) {
    if (target.type !== "text" && target.type !== "tags" && target.type !== "checklist") {
      addIssue(
        ctx,
        [...path, "contains"],
        `Operator "contains" is only valid on text, tags, or checklist controls (got "${target.type}").`,
      );
      return;
    }
    const reason = unreachableLiteralReason(condition.contains, target);
    if (reason) addIssue(ctx, [...path, "contains"], reason);
    return;
  }

  if (target.type !== "slider") {
    addIssue(
      ctx,
      [...path, "control"],
      `Range operators (gt/gte/lt/lte) are only valid on slider controls (got "${target.type}").`,
    );
    return;
  }

  const { min, max } = target;
  const { gt, gte, lt, lte } = condition;
  const unreachable = {
    gt: gt !== undefined && gt >= max,
    gte: gte !== undefined && gte > max,
    lt: lt !== undefined && lt <= min,
    lte: lte !== undefined && lte < min,
  };
  for (const [field, isUnreachable] of Object.entries(unreachable)) {
    if (isUnreachable) {
      addIssue(
        ctx,
        [...path, field],
        `"${field}" can never match slider "${target.id}" with range [${min}, ${max}].`,
      );
    }
  }

  const contradicts =
    (gt !== undefined && ((lt !== undefined && gt >= lt) || (lte !== undefined && gt >= lte))) ||
    (gte !== undefined && ((lt !== undefined && gte >= lt) || (lte !== undefined && gte > lte)));
  if (contradicts) {
    addIssue(ctx, path, `Range bounds on slider "${target.id}" contradict each other.`);
  }
}

export function validateControlInvariants(
  control: PresetControl,
  path: readonly (string | number)[],
  ctx: z.RefinementCtx,
): void {
  if (!isPromptEmittingControl(control) && control.depth !== undefined) {
    addIssue(ctx, [...path, "depth"], `Value-only control "${control.id}" must not define depth.`);
  }

  if (control.type === "radio" || control.type === "select" || control.type === "checklist") {
    const seenValues = new Set<string>();
    control.options.forEach((opt, idx) => {
      if (seenValues.has(opt.value)) {
        addIssue(ctx, [...path, "options", idx, "value"], `Duplicate option value "${opt.value}".`);
      }
      seenValues.add(opt.value);
    });

    if (control.type === "checklist") {
      const seenDefaults = new Set<string>();
      control.defaultValue.forEach((val, idx) => {
        if (!seenValues.has(val)) {
          addIssue(
            ctx,
            [...path, "defaultValue", idx],
            `Checklist defaultValue "${val}" does not match any option.`,
          );
        } else if (seenDefaults.has(val)) {
          addIssue(
            ctx,
            [...path, "defaultValue", idx],
            `Duplicate checklist defaultValue "${val}".`,
          );
        }
        seenDefaults.add(val);
      });
    } else if (!seenValues.has(control.defaultValue)) {
      addIssue(
        ctx,
        [...path, "defaultValue"],
        `defaultValue "${control.defaultValue}" does not match any option.`,
      );
    }
    return;
  }

  if (control.type === "slider") {
    if (!(control.min < control.max)) {
      addIssue(ctx, [...path, "min"], "Slider min must be strictly less than max.");
    }
    if (control.defaultValue < control.min || control.defaultValue > control.max) {
      addIssue(
        ctx,
        [...path, "defaultValue"],
        `Slider defaultValue (${control.defaultValue}) must be within [${control.min}, ${control.max}].`,
      );
    }
    return;
  }

  if (control.type === "text" && control.maxLength !== undefined) {
    if (control.defaultValue.length > control.maxLength) {
      addIssue(
        ctx,
        [...path, "defaultValue"],
        `Text defaultValue exceeds maxLength (${control.maxLength}).`,
      );
    }
    return;
  }

  if (control.type === "tags" && control.maxItems !== undefined) {
    if (control.defaultValue.length > control.maxItems) {
      addIssue(
        ctx,
        [...path, "defaultValue"],
        `Tags defaultValue exceeds maxItems (${control.maxItems}).`,
      );
    }
  }
}

export const PresetV1Schema: z.ZodType<PresetV1> = z
  .strictObject({
    schemaVersion: z.literal(PRESET_SCHEMA_VERSION),
    id: z.string().regex(PRESET_ID_REGEX, "Preset ID must match ^[a-z0-9][a-z0-9._-]{0,63}$"),
    name: nonEmptyTrimmedString,
    description: z.string().optional(),
    author: z.string().optional(),
    version: z.string().optional(),
    tags: z.array(nonEmptyTrimmedString).optional(),
    historyFormatting: PresetHistoryFormattingSchema.optional(),
    sections: z.array(PresetSectionSchema),
    blocks: z.array(PresetPromptBlockSchema),
    order: z.array(z.string().min(1)),
  })
  .superRefine((preset, ctx) => {
    const sectionIds = new Set<string>();
    const controlMap = new Map<string, PresetControl>();
    const blockMap = new Map<string, (typeof preset.blocks)[number]>();

    preset.sections.forEach((section, sIdx) => {
      if (sectionIds.has(section.id)) {
        addIssue(ctx, ["sections", sIdx, "id"], `Duplicate section ID "${section.id}".`);
      }
      sectionIds.add(section.id);

      section.controls.forEach((control, cIdx) => {
        if (controlMap.has(control.id)) {
          addIssue(
            ctx,
            ["sections", sIdx, "controls", cIdx, "id"],
            `Duplicate control ID "${control.id}".`,
          );
        } else {
          controlMap.set(control.id, control);
        }
        validateControlInvariants(control, ["sections", sIdx, "controls", cIdx], ctx);
      });
    });

    preset.blocks.forEach((block, bIdx) => {
      if (controlMap.has(block.id) || blockMap.has(block.id)) {
        addIssue(
          ctx,
          ["blocks", bIdx, "id"],
          `Block ID "${block.id}" duplicates an existing control or block ID.`,
        );
      } else {
        blockMap.set(block.id, block);
      }
    });

    preset.sections.forEach((section, sIdx) => {
      if (section.showWhen) {
        validateConditionNode(section.showWhen, ["sections", sIdx, "showWhen"], 0, controlMap, ctx);
      }
      section.controls.forEach((control, cIdx) => {
        if (control.showWhen) {
          validateConditionNode(
            control.showWhen,
            ["sections", sIdx, "controls", cIdx, "showWhen"],
            0,
            controlMap,
            ctx,
          );
        }
      });
    });

    preset.blocks.forEach((block, bIdx) => {
      if (block.showWhen) {
        validateConditionNode(block.showWhen, ["blocks", bIdx, "showWhen"], 0, controlMap, ctx);
      }
    });

    const isBlockVar = (name: string) =>
      PROMPT_TEMPLATE_VAR_SET.has(name) ||
      (name.startsWith("control.") && controlMap.has(name.slice("control.".length)));
    const isControlVar = (name: string) => name === "value" || isBlockVar(name);

    validateTemplate(
      preset.historyFormatting?.speakerPrefixTemplate,
      ["historyFormatting", "speakerPrefixTemplate"],
      (name) => name === "name",
      ctx,
    );
    preset.sections.forEach((section, sIdx) => {
      section.controls.forEach((control, cIdx) => {
        const path = ["sections", sIdx, "controls", cIdx];
        if ("options" in control) {
          control.options.forEach((opt, oIdx) => {
            validateTemplate(opt.prompt, [...path, "options", oIdx, "prompt"], isControlVar, ctx);
          });
          return;
        }
        validateTemplate(control.prompt, [...path, "prompt"], isControlVar, ctx);
        if (control.type === "toggle") {
          validateTemplate(control.offPrompt, [...path, "offPrompt"], isControlVar, ctx);
        }
      });
    });
    preset.blocks.forEach((block, bIdx) => {
      validateTemplate(block.prompt, ["blocks", bIdx, "prompt"], isBlockVar, ctx);
    });

    const graphSort = sortVisibilityGraph(buildVisibilityGraph(preset.sections));
    if (!graphSort.ok) {
      addIssue(
        ctx,
        ["sections"],
        `Circular showWhen dependency detected involving ${graphSort.cycleNode}.`,
      );
    }

    const seenOrderItems = new Set<string>();
    let historyCount = 0;
    let lastMarkerRank = -1;

    preset.order.forEach((item, oIdx) => {
      if (seenOrderItems.has(item)) {
        addIssue(ctx, ["order", oIdx], `Duplicate entry "${item}" in order[].`);
      }
      seenOrderItems.add(item);

      const markerRank = MARKER_SEQUENCE.indexOf(item);
      if (markerRank !== -1) {
        if (markerRank < lastMarkerRank) {
          addIssue(
            ctx,
            ["order", oIdx],
            `"${item}" is out of order; markers must follow ${MARKER_SEQUENCE.join(", ")}.`,
          );
        }
        lastMarkerRank = Math.max(lastMarkerRank, markerRank);
      }

      if (item === "@history") {
        historyCount += 1;
        return;
      }
      if (ORDER_MARKERS.has(item)) {
        return;
      }
      if (item.startsWith("@")) {
        addIssue(ctx, ["order", oIdx], `Unknown runtime marker "${item}" in order[].`);
        return;
      }

      const control = controlMap.get(item);
      if (control) {
        if (!isPromptEmittingControl(control)) {
          addIssue(
            ctx,
            ["order", oIdx],
            `Value-only control "${item}" must not appear in order[].`,
          );
        }
        if (control.depth !== undefined) {
          addIssue(
            ctx,
            ["order", oIdx],
            `Depth-injected control "${item}" (depth ${control.depth}) must not appear in order[].`,
          );
        }
        return;
      }

      const block = blockMap.get(item);
      if (block) {
        if (block.depth !== undefined) {
          addIssue(
            ctx,
            ["order", oIdx],
            `Depth-injected block "${item}" (depth ${block.depth}) must not appear in order[].`,
          );
        }
        return;
      }

      addIssue(ctx, ["order", oIdx], `Unknown control or block ID "${item}" in order[].`);
    });

    if (historyCount !== 1) {
      addIssue(
        ctx,
        ["order"],
        `order[] must include "@history" exactly once (found ${historyCount}).`,
      );
    }

    for (const [id, control] of controlMap) {
      if (
        isPromptEmittingControl(control) &&
        control.depth === undefined &&
        !seenOrderItems.has(id)
      ) {
        addIssue(
          ctx,
          ["order"],
          `Prompt-emitting control "${id}" without depth must appear in order[].`,
        );
      }
    }

    for (const [id, block] of blockMap) {
      if (block.depth === undefined && !seenOrderItems.has(id)) {
        addIssue(ctx, ["order"], `Prompt block "${id}" without depth must appear in order[].`);
      }
    }
  });

function exceedsInputDepth(raw: unknown): boolean {
  const stack = [{ value: raw, depth: 0 }];
  for (let entry = stack.pop(); entry; entry = stack.pop()) {
    if (typeof entry.value !== "object" || entry.value === null) continue;
    if (entry.depth >= MAX_INPUT_DEPTH) return true;
    for (const child of Object.values(entry.value)) {
      stack.push({ value: child, depth: entry.depth + 1 });
    }
  }
  return false;
}

/** Validates arbitrary JSON against the canonical lazyinn-preset/v1 Zod schema. */
export function validatePresetV1(raw: unknown): PresetValidationResult {
  if (exceedsInputDepth(raw)) {
    return {
      ok: false,
      issues: [
        {
          path: [],
          message: `Preset nesting exceeds ${MAX_INPUT_DEPTH} levels.`,
          code: "custom",
        },
      ],
    };
  }
  const result = PresetV1Schema.safeParse(raw);
  if (result.success) {
    return { ok: true, preset: result.data };
  }
  return {
    ok: false,
    issues: result.error.issues.map((issue) => ({
      path: issue.path.filter(
        (segment): segment is string | number =>
          typeof segment === "string" || typeof segment === "number",
      ),
      message: issue.message,
      code: issue.code,
    })),
  };
}
