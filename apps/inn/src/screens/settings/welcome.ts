export type Step = "connect" | "starter";

export const STEPS: readonly Step[] = ["connect", "starter"];

/** Where setup continues, from what is already saved. Coming back lands on the right step. */
export function stepFor(saved: { hasModel: boolean; skippedConnect: boolean }): Step {
  if (!saved.hasModel && !saved.skippedConnect) return "connect";
  return "starter";
}
