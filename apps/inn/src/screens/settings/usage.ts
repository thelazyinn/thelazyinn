export type UsageRange = "today" | "week" | "month" | "all";

export const USAGE_RANGES: readonly { value: UsageRange; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "week", label: "7 days" },
  { value: "month", label: "30 days" },
  { value: "all", label: "All time" },
];

const DAY = 86_400_000;

/** The start of a range as a time in milliseconds. Today starts at midnight where the user is. */
export function sinceFor(range: UsageRange, now: Date): number {
  if (range === "all") return 0;
  if (range === "week") return now.getTime() - 7 * DAY;
  if (range === "month") return now.getTime() - 30 * DAY;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

export type Sum = {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  unknownCost: number | null;
};

const dollars = (n: number) => `$${n.toFixed(2)}`;

/** What a sum cost. Requests whose price isn't known are said out loud, never counted as free. */
export function describeCost(sum: Pick<Sum, "costUsd" | "unknownCost" | "requests">): string {
  const unknown = sum.unknownCost ?? 0;
  const known =
    sum.costUsd === 0 ? "$0" : sum.costUsd < 0.01 ? "under $0.01" : dollars(sum.costUsd);
  if (unknown === 0) return known;
  if (unknown >= sum.requests) return "Price unknown";
  return `${known}, plus some unknown`;
}

/** The width of a bar from 0 to 100. A value that isn't nothing never vanishes. */
export function barWidth(value: number, largest: number): number {
  if (value <= 0 || largest <= 0) return 0;
  return Math.max(2, Math.min(100, (value / largest) * 100));
}

export const PURPOSES: Record<string, string> = {
  reply: "Replies",
  continue: "Continued replies",
  title: "Story titles",
  speaker: "Choosing who speaks",
  writeAsMe: "Write as me",
  addon: "Addons",
  test: "Connection tests",
};

export const REMIND_BACKUP_AFTER_DAYS = 14;

/** Days since the last backup, or null when there has never been one. */
export function daysSince(time: number | null, now: number): number | null {
  return time === null ? null : Math.floor((now - time) / DAY);
}
