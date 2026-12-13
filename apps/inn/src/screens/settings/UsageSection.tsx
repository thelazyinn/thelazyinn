import { useEffect, useState } from "react";
import { platform, toError, useEngineEvent, useQuery } from "../../lib/engine";
import { Segments } from "../../ui/controls";
import { EmptyState, ErrorState, Loading, Section } from "../../ui/layout";
import { formatCount } from "./models";
import {
  barWidth,
  describeCost,
  PURPOSES,
  type Sum,
  sinceFor,
  USAGE_RANGES,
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
          <p className="text-sm text-muted">
            {total.unknownCost} {total.unknownCost === 1 ? "request has" : "requests have"} no known
            price, so the cost above may be higher. Add a price in Models if you know it.
          </p>
        )}
      </Section>
      {data && total && total.requests > 0 && (
        <>
          <Bars
            title="By day"
            rows={data.days.map((day) => ({
              key: day.day,
              label: day.day,
              value: day.costUsd,
              fallback: day.requests,
              text: `${describeCost({ costUsd: day.costUsd, unknownCost: 0, requests: day.requests })}`,
            }))}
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

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-bg p-3">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-0.5 text-lg font-semibold">{value}</dd>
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
              <span className="shrink-0 text-muted">{row.text}</span>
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
