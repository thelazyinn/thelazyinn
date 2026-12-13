export type Step = "notice" | "connect" | "starter";

export const STEPS: readonly Step[] = ["notice", "connect", "starter"];

/** Where setup continues, from what is already saved. Coming back lands on the right step. */
export function stepFor(saved: {
  acceptedNotice: boolean;
  hasModel: boolean;
  skippedConnect: boolean;
}): Step {
  if (!saved.acceptedNotice) return "notice";
  if (!saved.hasModel && !saved.skippedConnect) return "connect";
  return "starter";
}
