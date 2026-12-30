/** Builds shorten `400ms` to `.4s`. */
export function milliseconds(time: string): number {
  const value = Number.parseFloat(time) || 0;
  return /[\d.]s\s*$/.test(time) ? value * 1000 : value;
}

/** The timing of index.css, for movement that a script starts. */
export function timing(kind: "sheet" | "pop" | "leave"): { duration: number; easing: string } {
  const root = getComputedStyle(document.documentElement);
  return {
    duration: milliseconds(root.getPropertyValue(`--inn-time-${kind}`)),
    easing: root.getPropertyValue("--inn-spring").trim() || "ease",
  };
}

/** How to scroll to something: gliding, or at once for someone who asked for less motion. */
export const glide = (): ScrollBehavior =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
