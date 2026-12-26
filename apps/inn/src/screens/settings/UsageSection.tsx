import { useEffect, useMemo, useState } from "react";
import { platform, toError, useEngineEvent, useQuery } from "../../lib/engine";
import { Segments } from "../../ui/controls";
import { EmptyState, ErrorState, Loading, Section } from "../../ui/layout";
import { formatCount } from "./models";
import {
  barWidth,
  buildUsageSeries,
  type ChartPoint,
  type DayUsage,
  describeCost,
  metricValue,
  PURPOSES,
  type Sum,
  sinceFor,
  USAGE_RANGES,
  type UsageMetric,
  type UsageRange,
} from "./usage";

type PurposeRow = Sum & { purpose: string };

function usePurposes(since: number): { rows?: PurposeRow[]; error?: unknown } {
  const [state, setState] = useState<{
    since: number;
    version: number;
    rows?: PurposeRow[];
    error?: unknown;
  }>();
  const [version, setVersion] = useState(0);
  useEngineEvent("changed", ({ what }) => what === "usage" && setVersion((n) => n + 1));
  useEffect(() => {
    let wanted = true;
    platform.db
      .query(
        "main",
        `SELECT purpose, count(*) AS requests, coalesce(sum(costUsd), 0) AS costUsd,
           coalesce(sum(inputTokens), 0) + coalesce(sum(cacheReadTokens), 0) + coalesce(sum(cacheWriteTokens), 0) AS inputTokens,
           coalesce(sum(outputTokens), 0) AS outputTokens, sum(costSource = 'unknown') AS unknownCost
         FROM usage_log WHERE createdAt >= ? GROUP BY purpose ORDER BY costUsd DESC, requests DESC`,
        [since],
      )
      .then(
        (rows) => wanted && setState({ since, version, rows: rows as unknown as PurposeRow[] }),
        (error) => wanted && setState({ since, version, error: toError(error) }),
      );
    return () => {
      wanted = false;
    };
  }, [since, version]);
  return state?.since === since ? state : {};
}

export function UsageSection() {
  const [range, setRange] = useState<UsageRange>("week");
  const [now] = useState(() => new Date());
  const since = sinceFor(range, now);
  const { data, error, reload } = useQuery("usage.summary", { since }, ["usage"]);
  const purposes = usePurposes(since);
  const total = data?.total;

  return (
    <>
      <Section
        title="What the AI costs"
        help="Counted on this device from what the services report. Nothing is sent anywhere."
      >
        <Segments
          label="Time"
          value={range}
          onChange={(value) => setRange(value as UsageRange)}
          options={USAGE_RANGES}
        />
        {error ? (
          <ErrorState error={error} onRetry={() => void reload()} />
        ) : !data || !total ? (
          <Loading />
        ) : total.requests === 0 ? (
          <EmptyState title="Nothing yet" text="No replies were written in this time." />
        ) : (
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Cost" value={describeCost(total)} />
            <Stat label="Requests" value={String(total.requests)} />
            <Stat label="Tokens in" value={formatCount(total.inputTokens)} />
            <Stat label="Tokens out" value={formatCount(total.outputTokens)} />
          </dl>
        )}
        {total && (total.unknownCost ?? 0) > 0 && total.requests > 0 && (
          <p className="text-label leading-snug text-muted">
            {total.unknownCost} {total.unknownCost === 1 ? "request has" : "requests have"} no known
            price, so the cost above may be higher. Add a price in Models if you know it.
          </p>
        )}
      </Section>
      {data && total && total.requests > 0 && (
        <>
          <UsageChart
            days={data.days}
            range={range}
            now={now}
            defaultMetric={total.costUsd > 0 ? "cost" : "tokens"}
          />
          <Bars
            title="By job"
            rows={(purposes.rows ?? []).map((row) => ({
              key: row.purpose,
              label: PURPOSES[row.purpose] ?? row.purpose,
              value: row.costUsd,
              fallback: row.requests,
              text: describeCost(row),
            }))}
          />
          <Bars
            title="By model"
            rows={data.models.map((row) => ({
              key: `${row.connectionName}:${row.modelId}`,
              label: `${row.modelId} · ${row.connectionName}`,
              value: row.costUsd,
              fallback: row.requests,
              text: describeCost(row),
            }))}
          />
          <Bars
            title="By story"
            rows={data.stories.map((row) => ({
              key: row.chatId ?? "none",
              label: row.title ?? (row.chatId ? "A deleted story" : "Not in a story"),
              value: row.costUsd,
              fallback: row.requests,
              text: describeCost(row),
            }))}
          />
        </>
      )}
    </>
  );
}

function formatAxisValue(value: number, metric: UsageMetric): string {
  if (metric === "cost") {
    if (value === 0) return "$0";
    if (value < 0.01) return "<$0.01";
    return value < 1 ? `$${value.toFixed(2)}` : `$${value.toFixed(value >= 10 ? 0 : 2)}`;
  }
  if (metric === "tokens") return formatCount(value);
  return String(Math.round(value));
}

function formatPointSummary(point: ChartPoint, metric: UsageMetric): string {
  if (metric === "cost") {
    return `${describeCost({ costUsd: point.costUsd, unknownCost: point.unknownCost, requests: point.requests })} · ${point.requests} ${point.requests === 1 ? "request" : "requests"}`;
  }
  if (metric === "tokens") {
    return `${formatCount(point.tokens)} tokens (${formatCount(point.inputTokens)} in, ${formatCount(point.outputTokens)} out)`;
  }
  return `${point.requests} ${point.requests === 1 ? "request" : "requests"} · ${formatCount(point.tokens)} tokens`;
}

function UsageChart({
  days,
  range,
  now,
  defaultMetric,
}: {
  days: readonly DayUsage[];
  range: UsageRange;
  now: Date;
  defaultMetric: UsageMetric;
}) {
  const [chosenMetric, setChosenMetric] = useState<UsageMetric>();
  const [activeDay, setActiveDay] = useState<string>();
  const metric = chosenMetric ?? defaultMetric;
  const points = useMemo(() => buildUsageSeries(days, range, now), [days, range, now]);
  if (points.length === 0) return null;

  const values = points.map((point) => metricValue(point, metric));
  const peak = Math.max(...values, 0);
  const max = peak > 0 ? peak : 1;
  const latestActiveDay = (() => {
    for (let i = points.length - 1; i >= 0; i -= 1) {
      const candidate = points[i];
      if ((values[i] ?? 0) > 0 && candidate) return candidate.day;
    }
    return points.at(-1)?.day;
  })();
  const focusedDay =
    activeDay && points.some((point) => point.day === activeDay) ? activeDay : latestActiveDay;
  const shown = points.find((point) => point.day === focusedDay) ?? points.at(-1);

  const topTick = formatAxisValue(peak, metric);
  const midTickRaw = formatAxisValue(peak / 2, metric);
  const bottomTick = formatAxisValue(0, metric);
  const midTick = midTickRaw !== topTick && midTickRaw !== bottomTick ? midTickRaw : "";
  const midIndex = points.length > 2 ? Math.floor(points.length / 2) : undefined;
  const isScrollable = points.length > 45;

  return (
    <Section title="Activity over time">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="w-full sm:w-[14rem]">
            <Segments
              label="Chart metric"
              value={metric}
              onChange={(value) => setChosenMetric(value as UsageMetric)}
              options={[
                { value: "cost", label: "Cost" },
                { value: "tokens", label: "Tokens" },
                { value: "requests", label: "Requests" },
              ]}
            />
          </div>
          {shown && (
            <p className="text-xs text-muted tabular-nums">
              <span className="font-medium text-text">{shown.label}</span>
              {" · "}
              {formatPointSummary(shown, metric)}
            </p>
          )}
        </div>

        <div className="rounded-xl bg-bg px-3 pt-3 pb-2.5">
          <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2">
            <div className="flex h-40 flex-col justify-between pt-1.5 pb-1 text-right text-tiny leading-none text-muted/85 tabular-nums">
              <span>{topTick}</span>
              <span>{midTick}</span>
              <span>{bottomTick}</span>
            </div>
            <div className={isScrollable ? "overflow-x-auto" : "min-w-0"}>
              <div
                className="relative h-40"
                style={isScrollable ? { minWidth: `${points.length * 10}px` } : undefined}
              >
                <div
                  className="pointer-events-none absolute inset-x-0 top-2 bottom-1.5 flex flex-col justify-between"
                  aria-hidden
                >
                  <span className="block border-t border-dashed border-hairline" />
                  <span className="block border-t border-dashed border-hairline" />
                  <span className="block border-t border-hairline" />
                </div>
                <fieldset
                  className="relative flex h-full items-end gap-0.5 pt-2 pb-1.5"
                  onMouseLeave={() => setActiveDay(undefined)}
                >
                  <legend className="sr-only">
                    {`Daily ${metric} chart across ${points.length} ${points.length === 1 ? "day" : "days"}`}
                  </legend>
                  {points.map((point, index) => {
                    const value = values[index] ?? 0;
                    const pct = value > 0 ? Math.max(4, (value / max) * 100) : 0;
                    const isFocused = point.day === focusedDay;
                    return (
                      <button
                        key={point.day}
                        type="button"
                        aria-label={`${point.label}: ${formatPointSummary(point, metric)}`}
                        aria-pressed={isFocused}
                        onMouseEnter={() => setActiveDay(point.day)}
                        onFocus={() => setActiveDay(point.day)}
                        onClick={() => setActiveDay(point.day)}
                        className="group relative flex h-full min-w-0 flex-1 items-end justify-center rounded-sm transition-colors hover:bg-accent/35 focus-visible:bg-accent/35"
                      >
                        <span
                          className="block w-full max-w-7 rounded-t-sm transition-opacity"
                          style={{
                            height: value > 0 ? `${pct}%` : "2px",
                            background: value > 0 ? "var(--inn-primary)" : "var(--inn-line-soft)",
                            opacity: value > 0 ? (isFocused ? 1 : 0.78) : 0.45,
                          }}
                        />
                      </button>
                    );
                  })}
                </fieldset>
              </div>
            </div>
            <div className="col-start-2 mt-1 flex items-center justify-between text-tiny text-muted/85 tabular-nums">
              <span>{points[0]?.label}</span>
              {midIndex !== undefined && <span>{points[midIndex]?.label}</span>}
              {points.length > 1 && <span>{points.at(-1)?.label}</span>}
            </div>
          </div>
        </div>
      </div>
    </Section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-bg p-3">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-1 text-xl font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

type BarRow = { key: string; label: string; value: number; fallback: number; text: string };

function Bars({ title, rows }: { title: string; rows: BarRow[] }) {
  if (rows.length === 0) return null;
  const hasCost = rows.some((row) => row.value > 0);
  const size = (row: BarRow) => (hasCost ? row.value : row.fallback);
  const largest = Math.max(...rows.map(size));
  return (
    <Section title={title}>
      <ul className="flex flex-col gap-3">
        {rows.map((row) => (
          <li key={row.key}>
            <div className="flex justify-between gap-3 text-sm">
              <span className="min-w-0 truncate">{row.label}</span>
              <span className="shrink-0 text-muted tabular-nums">{row.text}</span>
            </div>
            <div className="mt-1 h-2 rounded-full bg-bg" aria-hidden>
              <div
                className="h-full rounded-full bg-primary"
                style={{ width: `${barWidth(size(row), largest)}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}
