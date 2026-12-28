/**
 * How much bigger a frame has to be made to fill its place.
 *
 * Chrome's phone preview can pretend to have another pixel density than the real screen. A
 * closed-off frame then sees, and draws at, a different size than it was given. Real devices
 * always give 1.
 */
export function frameStretch({
  given,
  seen,
  now,
}: {
  given: number;
  seen: unknown;
  now: number;
}): number {
  if (typeof seen !== "number" || !(seen > 0) || !(given > 0)) return now;
  if (seen >= given - 1) return 1;
  if (Math.abs(given - seen * now) <= 2) return now;
  const stretch = given / seen;
  return stretch <= 5 ? stretch : now;
}
