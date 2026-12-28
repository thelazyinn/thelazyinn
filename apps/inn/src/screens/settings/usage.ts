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
  setup: "Setting up stories",
  memory: "Writing memories",
  recall: "Finding memories",
  writeAsMe: "Write as me",
  addon: "Addons",
  speech: "Reading aloud",
  script: "Writing the performance",
  dictation: "Dictation",
  words: "Finding words for dictation",
  picture: "Pictures",
  pictureWriter: "Writing what to paint",
  cardCheck: "Checking new cards",
  pictureChoice: "Choosing moments to paint",
  sounds: "Choosing sounds",
  presetTidy: "Tidying presets",
  test: "Connection tests",
};

export const REMIND_BACKUP_AFTER_DAYS = 14;

/** Days since the last backup, or null when there has never been one. */
export function daysSince(time: number | null, now: number): number | null {
  return time === null ? null : Math.floor((now - time) / DAY);
}

export type DayUsage = {
  day: string;
  costUsd: number;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  unknownCost: number | null;
};

export type UsageMetric = "cost" | "tokens" | "requests";

export type ChartPoint = {
  day: string;
  label: string;
  costUsd: number;
  unknownCost: number;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  tokens: number;
};

const pad2 = (n: number) => String(n).padStart(2, "0");

/** Formats a local Date as YYYY-MM-DD to match SQLite's `date(..., 'localtime')`. */
export function formatDayKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Short axis label like "Dec 14" from a YYYY-MM-DD key. */
export function shortDayLabel(day: string): string {
  const parts = day.split("-").map(Number);
  const month = parts[1];
  const date = parts[2];
  if (!month || !date || month < 1 || month > 12) return day;
  return `${MONTHS[month - 1]} ${date}`;
}

const toPoint = (day: string, row?: DayUsage): ChartPoint => {
  const inputTokens = row?.inputTokens ?? 0;
  const outputTokens = row?.outputTokens ?? 0;
  return {
    day,
    label: shortDayLabel(day),
    costUsd: row?.costUsd ?? 0,
    unknownCost: row?.unknownCost ?? 0,
    requests: row?.requests ?? 0,
    inputTokens,
    outputTokens,
    tokens: inputTokens + outputTokens,
  };
};

/** Continuous daily chart points for the active range, filling empty days for 7-day and 30-day views. */
export function buildUsageSeries(
  days: readonly DayUsage[],
  range: UsageRange,
  now: Date,
): ChartPoint[] {
  const byDay = new Map(days.map((row) => [row.day, row]));
  if (range === "today") {
    const key = formatDayKey(now);
    const match = byDay.get(key) ?? days.at(-1);
    return match ? [toPoint(match.day, match)] : [toPoint(key)];
  }
  if (range === "week" || range === "month") {
    const span = range === "week" ? 7 : 30;
    // sinceFor(week/month) starts `span * 24h` ago, which can reach one calendar day earlier than `span - 1`.
    const boundaryKey = formatDayKey(
      new Date(now.getFullYear(), now.getMonth(), now.getDate() - span),
    );
    const startOffset = byDay.has(boundaryKey) ? span : span - 1;
    const points: ChartPoint[] = [];
    for (let offset = startOffset; offset >= 0; offset -= 1) {
      const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
      const key = formatDayKey(date);
      points.push(toPoint(key, byDay.get(key)));
    }
    return points;
  }
  if (days.length === 0) return [];
  const first = days[0]?.day;
  const last = days.at(-1)?.day;
  if (!first || !last) return [];
  const [fy = 0, fm = 1, fd = 1] = first.split("-").map(Number);
  const [ly = 0, lm = 1, ld = 1] = last.split("-").map(Number);
  const start = new Date(fy, fm - 1, fd);
  const end = new Date(ly, lm - 1, ld);
  const spanDays = Math.round((end.getTime() - start.getTime()) / DAY) + 1;
  if (spanDays <= 1 || spanDays > 60) {
    return days.map((row) => toPoint(row.day, row));
  }
  const points: ChartPoint[] = [];
  for (let i = 0; i < spanDays; i += 1) {
    const date = new Date(fy, fm - 1, fd + i);
    const key = formatDayKey(date);
    points.push(toPoint(key, byDay.get(key)));
  }
  return points;
}

export function metricValue(point: ChartPoint, metric: UsageMetric): number {
  if (metric === "cost") return point.costUsd;
  if (metric === "tokens") return point.tokens;
  return point.requests;
}
