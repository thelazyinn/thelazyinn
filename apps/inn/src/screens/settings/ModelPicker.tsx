import type { Ability, ModelRef } from "@thelazyinn/core";
import { Check, ChevronDown, RefreshCw, Search } from "lucide-react";
import { useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { href } from "../../lib/nav";
import { Button, Choice, cx, TextInput } from "../../ui/controls";
import { EmptyState, ErrorState, Loading } from "../../ui/layout";
import { Sheet, useFeedback } from "../../ui/overlays";
import { ABILITY_LABELS } from "./abilities";
import {
  describeModel,
  describeOthers,
  type ListedModel,
  MAX_SHOWN,
  modelName,
  recommended,
  searchModels,
} from "./models";

type Props = {
  value: ModelRef | null;
  onChange: (value: ModelRef | null) => void;
  emptyLabel: string;
  id?: string;
  /** A small borderless trigger for a header, showing only the model's name. */
  compact?: { fallback: ModelRef | null };
  /** What the model is for. Only connections and models that can do it are offered. */
  ability?: Ability;
};

const same = (a: ModelRef | null, b: ModelRef) =>
  a !== null && a.connectionId === b.connectionId && a.modelId === b.modelId;

/** A button that opens a searchable list of models, grouped by connection. */
export function ModelPicker({ value, onChange, emptyLabel, id, compact, ability = "text" }: Props) {
  const [isOpen, setIsOpen] = useState(false);
  const [opens, setOpens] = useState(0);
  const { data: connections } = useQuery("connections.list", undefined, ["connections"]);
  const { data: models } = useQuery(
    "models.list",
    (value ?? compact?.fallback)
      ? { connectionId: (value ?? compact?.fallback)?.connectionId ?? "" }
      : null,
    ["models"],
  );
  const inUse = value ?? compact?.fallback ?? null;
  const connection = connections?.find((row) => row.id === value?.connectionId);
  const listed = models?.find((row) => row.id === inUse?.modelId);
  const shortName = inUse ? (listed ? modelName(listed) : inUse.modelId) : "Choose a model";
  const label = value
    ? `${listed ? modelName(listed) : value.modelId}${connection ? ` · ${connection.name}` : ""}`
    : emptyLabel;

  return (
    <>
      <button
        type="button"
        id={id}
        aria-label={compact ? `Model for this story: ${shortName}. Change` : undefined}
        onClick={() => {
          setOpens((count) => count + 1);
          setIsOpen(true);
        }}
        className={
          compact
            ? "relative inline-flex min-w-0 max-w-[11rem] items-center gap-1 rounded-button touch:after:absolute touch:after:inset-x-0 touch:after:-inset-y-3.5 text-xs font-medium text-muted transition-colors hover:bg-accent/70 hover:text-text pointer-fine:h-8 md:px-2"
            : "flex min-h-11 w-full items-center justify-between gap-2 rounded-control border border-line-soft bg-bg px-3 text-left text-base pointer-fine:min-h-8 pointer-fine:text-label touch:min-h-12 touch:border-transparent touch:bg-fill touch:px-4"
        }
      >
        <span className={cx("truncate", !value && !compact && "text-muted")}>
          {compact ? shortName : label}
        </span>
        <ChevronDown
          className={cx("shrink-0", compact ? "size-3" : "size-4 text-muted")}
          aria-hidden
        />
      </button>
      {opens > 0 && (
        <ModelSheet
          key={opens}
          isOpen={isOpen}
          value={value}
          emptyLabel={emptyLabel}
          ability={ability}
          onClose={() => setIsOpen(false)}
          onPick={(next) => {
            onChange(next);
            setIsOpen(false);
          }}
        />
      )}
    </>
  );
}

/** The list itself, for when something other than the picker's own button opens it. */
export function ModelSheet({
  isOpen,
  value,
  connectionId: preferred,
  emptyLabel,
  ability,
  onPick,
  onClose,
}: {
  isOpen: boolean;
  value: ModelRef | null;
  /** The connection to show first. */
  connectionId?: string;
  /** What choosing nothing means. Left out where a model has to be chosen. */
  emptyLabel?: string;
  ability: Ability;
  onPick: (value: ModelRef | null) => void;
  onClose: () => void;
}) {
  const { attempt } = useFeedback();
  const {
    data: allConnections,
    error,
    reload,
  } = useQuery("connections.list", undefined, ["connections"]);
  const connections = allConnections?.filter((row) => row.can.includes(ability));
  const [chosen, setChosen] = useState(preferred ?? value?.connectionId);
  const [query, setQuery] = useState("");
  const [isRefreshing, setIsRefreshing] = useState(false);
  // The one to start with may be for something else, such as a service with only voices.
  const listed = connections?.find((row) => row.id === chosen) ?? connections?.[0];
  const connectionId = listed?.id;
  const { data: models, error: modelsError } = useQuery(
    "models.list",
    connectionId ? { connectionId, ability } : null,
    ["models"],
  );

  const result = models ? searchModels(models, query) : undefined;
  const typed = query.trim();
  const tips = models && typed === "" ? recommended(models) : [];
  const row = (model: ListedModel, note?: string) =>
    connectionId && (
      <li key={model.id}>
        <Row
          title={modelName(model)}
          subtitle={model.info.name ? model.id : undefined}
          note={note}
          facts={describeModel(model.info, ability)}
          others={describeOthers(model, ability)}
          isChosen={same(value, { connectionId, modelId: model.id })}
          onPick={() => onPick({ connectionId, modelId: model.id })}
        />
      </li>
    );
  const canUseTyped = typed !== "" && !models?.some((model) => model.id === typed);

  const refresh = async () => {
    if (!connectionId) return;
    setIsRefreshing(true);
    await attempt(() => ask("connections.test", { id: connectionId }));
    setIsRefreshing(false);
  };

  return (
    <Sheet isOpen={isOpen} onClose={onClose} title="Choose a model" isWide>
      {error ? (
        <ErrorState error={error} onRetry={() => void reload()} />
      ) : !connections ? (
        <Loading />
      ) : connections.length === 0 ? (
        <EmptyState
          title={allConnections?.length ? "No connection can do this yet" : "No connections yet"}
          text={
            allConnections?.length
              ? `Connect a service that offers ${ABILITY_LABELS[ability].toLowerCase()} first, then choose one of its models.`
              : "Connect an AI service first, then choose one of its models."
          }
          action={
            <a
              href={href("settings", "connections")}
              onClick={onClose}
              className="inline-flex min-h-11 items-center rounded-button bg-primary px-4 text-sm font-medium text-on-primary"
            >
              Add a connection
            </a>
          }
        />
      ) : (
        <div className="flex flex-col gap-3">
          {emptyLabel && (
            <Button
              look="quiet"
              className="justify-start"
              onClick={() => onPick(null)}
              aria-current={value === null ? "true" : undefined}
            >
              {value === null && <Check className="size-4 text-primary" aria-hidden />}
              {emptyLabel}
            </Button>
          )}
          <div className="flex gap-2">
            <div className="min-w-0 flex-1">
              <Choice
                label="Connection"
                value={connectionId ?? null}
                onChange={setChosen}
                options={connections.map((row) => ({ value: row.id, label: row.name }))}
              />
            </div>
            <Button
              isBusy={isRefreshing}
              onClick={() => void refresh()}
              aria-label="Refresh the list"
            >
              <RefreshCw className="size-4" aria-hidden />
              <span className="hidden sm:inline">Refresh</span>
            </Button>
          </div>
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted touch:left-4 touch:size-4.5"
              aria-hidden
            />
            <TextInput
              type="search"
              aria-label="Search models"
              placeholder="Search or type a model name"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="pl-9 touch:pl-11"
            />
          </div>
          {modelsError ? (
            <ErrorState error={modelsError} />
          ) : !result ? (
            <Loading />
          ) : (
            <ul className="flex flex-col gap-1">
              {canUseTyped && connectionId && (
                <li>
                  <Row
                    title={`Use "${typed}"`}
                    facts={["Not in the list. Use this name as it is."]}
                    isChosen={false}
                    onPick={() => onPick({ connectionId, modelId: typed })}
                  />
                </li>
              )}
              {tips.length > 0 && (
                <li>
                  <Heading>Recommended</Heading>
                  <ul className="flex flex-col gap-1">
                    {tips.map((model) => row(model, model.tip?.why))}
                  </ul>
                  <Heading>All models</Heading>
                </li>
              )}
              {result.shown.map((model) => row(model))}
              {result.total === 0 && !canUseTyped && (
                <li className="px-2 py-6 text-center text-sm text-muted">
                  {models?.length === 0
                    ? "This connection hasn't listed any models for this. Press Refresh, or type a model name."
                    : "No model matches. Try fewer words."}
                </li>
              )}
              {result.total > result.shown.length && (
                <li className="px-2 py-3 text-center text-sm text-muted">
                  Showing {MAX_SHOWN} of {result.total}. Type to narrow the list.
                </li>
              )}
            </ul>
          )}
        </div>
      )}
    </Sheet>
  );
}

const Heading = ({ children }: { children: string }) => (
  <h3 className="px-3 pt-3 pb-1 text-xs font-medium text-muted">{children}</h3>
);

function Row({
  title,
  subtitle,
  note,
  facts,
  others,
  isChosen,
  onPick,
}: {
  title: string;
  subtitle?: string;
  note?: string;
  facts: string[];
  others?: string;
  isChosen: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onPick}
      aria-current={isChosen ? "true" : undefined}
      className={cx(
        "flex min-h-11 w-full items-start gap-2 rounded-control px-3 py-2 text-left hover:bg-accent",
        isChosen && "bg-primary/12",
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium wrap-anywhere">{title}</span>
        {subtitle && <span className="block truncate text-xs text-muted">{subtitle}</span>}
        {note && <span className="block truncate text-xs">{note}</span>}
        <span className="block text-xs text-muted">{facts.join(" · ")}</span>
        {others && <span className="block text-xs text-muted">{others}</span>}
      </span>
      {isChosen && <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />}
    </button>
  );
}
