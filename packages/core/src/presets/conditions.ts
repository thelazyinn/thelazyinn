import type {
  PresetCondition,
  PresetControl,
  PresetControlValue,
  PresetSection,
} from "@thelazyinn/sdk";

export type VisibilityNodeId = `section:${string}` | `control:${string}`;

/** Collect every control ID referenced inside a showWhen condition tree. */
export function collectConditionControlRefs(
  condition: PresetCondition,
  out: string[] = [],
): readonly string[] {
  if ("all" in condition) {
    for (const child of condition.all) {
      collectConditionControlRefs(child, out);
    }
    return out;
  }
  if ("any" in condition) {
    for (const child of condition.any) {
      collectConditionControlRefs(child, out);
    }
    return out;
  }
  if ("not" in condition) {
    return collectConditionControlRefs(condition.not, out);
  }
  if ("control" in condition) {
    out.push(condition.control);
    return out;
  }
  if ("varNonEmpty" in condition && condition.varNonEmpty.startsWith("control.")) {
    out.push(condition.varNonEmpty.slice("control.".length));
  }
  return out;
}

export interface VisibilityGraph {
  readonly nodes: readonly VisibilityNodeId[];
  /** Maps each node to the dependency nodes that must be evaluated before it. */
  readonly dependencies: ReadonlyMap<VisibilityNodeId, readonly VisibilityNodeId[]>;
}

/** Build the dependency DAG across section and control showWhen relationships. */
export function buildVisibilityGraph(sections: readonly PresetSection[]): VisibilityGraph {
  const nodes: VisibilityNodeId[] = [];
  const dependencies = new Map<VisibilityNodeId, VisibilityNodeId[]>();

  for (const section of sections) {
    const sectionNode: VisibilityNodeId = `section:${section.id}`;
    nodes.push(sectionNode);
    const sectionDeps: VisibilityNodeId[] = section.showWhen
      ? collectConditionControlRefs(section.showWhen).map(
          (controlId): VisibilityNodeId => `control:${controlId}`,
        )
      : [];
    dependencies.set(sectionNode, sectionDeps);

    for (const control of section.controls) {
      const controlNode: VisibilityNodeId = `control:${control.id}`;
      nodes.push(controlNode);
      const controlDeps: VisibilityNodeId[] = [sectionNode];
      if (control.showWhen) {
        for (const controlId of collectConditionControlRefs(control.showWhen)) {
          controlDeps.push(`control:${controlId}`);
        }
      }
      dependencies.set(controlNode, controlDeps);
    }
  }

  return { nodes, dependencies };
}

/**
 * Topologically sorts visibility nodes so dependencies appear before dependents.
 * Returns `{ ok: false, cycleNode }` if a circular dependency exists.
 */
export function sortVisibilityGraph(graph: VisibilityGraph):
  | { readonly ok: true; readonly order: readonly VisibilityNodeId[] }
  | {
      readonly ok: false;
      readonly cycleNode: VisibilityNodeId;
    } {
  const state = new Map<VisibilityNodeId, "visiting" | "done">();
  const order: VisibilityNodeId[] = [];

  for (const root of graph.nodes) {
    if (state.has(root)) continue;
    state.set(root, "visiting");
    const stack = [{ node: root, nextDep: 0 }];

    for (let frame = stack.at(-1); frame; frame = stack.at(-1)) {
      const dep = graph.dependencies.get(frame.node)?.[frame.nextDep];
      if (dep === undefined) {
        state.set(frame.node, "done");
        order.push(frame.node);
        stack.pop();
        continue;
      }
      frame.nextDep += 1;
      if (!graph.dependencies.has(dep)) continue;
      if (state.get(dep) === "visiting") return { ok: false, cycleNode: dep };
      if (!state.has(dep)) {
        state.set(dep, "visiting");
        stack.push({ node: dep, nextDep: 0 });
      }
    }
  }

  return { ok: true, order };
}

export interface ConditionEvalContext {
  readonly controlById: ReadonlyMap<string, PresetControl>;
  readonly resolvedValues: ReadonlyMap<string, PresetControlValue>;
  readonly hiddenControlIds: ReadonlySet<string>;
  readonly rawNonEmptyBuiltins: ReadonlyMap<string, boolean>;
  readonly flags: {
    readonly isGroupChat: boolean;
    readonly hasTools: boolean;
    readonly matureContent: boolean;
    readonly isVoiceMode: boolean;
  };
}

function evalRangeCondition(
  value: PresetControlValue | undefined,
  cond: {
    readonly gt?: number;
    readonly gte?: number;
    readonly lt?: number;
    readonly lte?: number;
  },
): boolean {
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  if (cond.gt !== undefined && !(value > cond.gt)) return false;
  if (cond.gte !== undefined && !(value >= cond.gte)) return false;
  if (cond.lt !== undefined && !(value < cond.lt)) return false;
  if (cond.lte !== undefined && !(value <= cond.lte)) return false;
  return true;
}

function evalVarNonEmpty(target: string, ctx: ConditionEvalContext): boolean {
  if (!target.startsWith("control.")) {
    return ctx.rawNonEmptyBuiltins.get(target) ?? false;
  }
  const controlId = target.slice("control.".length);
  if (ctx.hiddenControlIds.has(controlId)) return false;
  const val = ctx.resolvedValues.get(controlId);
  if (typeof val === "string") return val.trim().length > 0;
  if (Array.isArray(val)) return val.some((item) => item.trim().length > 0);
  return false;
}

/** Deterministically evaluates a showWhen condition against resolved controls and turn state. */
export function evaluateCondition(condition: PresetCondition, ctx: ConditionEvalContext): boolean {
  if ("all" in condition) {
    return condition.all.every((child) => evaluateCondition(child, ctx));
  }
  if ("any" in condition) {
    return condition.any.some((child) => evaluateCondition(child, ctx));
  }
  if ("not" in condition) {
    return !evaluateCondition(condition.not, ctx);
  }
  if ("flag" in condition) {
    return ctx.flags[condition.flag];
  }
  if ("varNonEmpty" in condition) {
    return evalVarNonEmpty(condition.varNonEmpty, ctx);
  }

  if (ctx.hiddenControlIds.has(condition.control)) {
    return false;
  }

  const val = ctx.resolvedValues.get(condition.control);
  if ("eq" in condition) {
    return val === condition.eq;
  }
  if ("neq" in condition) {
    return val !== condition.neq;
  }
  if ("in" in condition) {
    return (
      (typeof val === "boolean" || typeof val === "string" || typeof val === "number") &&
      condition.in.includes(val)
    );
  }
  if ("contains" in condition) {
    if (typeof val === "string") return val.includes(condition.contains);
    if (Array.isArray(val)) return val.includes(condition.contains);
    return false;
  }
  return evalRangeCondition(val, condition);
}
