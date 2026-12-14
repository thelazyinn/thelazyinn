import type { Action, JsonValue, Tone, View } from "@thelazyinn/sdk";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { ask } from "../../lib/engine";
import { Button, Choice, cx, Field, TextArea, TextInput, Toggle } from "../../ui/controls";
import { useFeedback } from "../../ui/overlays";
import { RichMarkdown } from "../../ui/RichMarkdown";
import { AddonIcon } from "./addonIcon";
import { OwnPanel } from "./OwnPanel";
import {
  collectInputs,
  type InputView,
  type LocalInputs,
  percent,
  readFileInput,
  reconcile,
  valuesOf,
} from "./viewLogic";

const TONE: Record<Tone, string> = {
  accent: "bg-accent text-text",
  good: "bg-primary text-on-primary",
  warning: "bg-dialogue/20 text-dialogue",
  danger: "bg-danger/15 text-danger",
};
const BAR: Record<Tone, string> = {
  accent: "bg-text/50",
  good: "bg-primary",
  warning: "bg-dialogue",
  danger: "bg-danger",
};
const TEXT_TONE: Record<Tone, string> = {
  accent: "text-text",
  good: "text-primary",
  warning: "text-dialogue",
  danger: "text-danger",
};

const assets = new Map<string, Promise<string>>();
function assetUrl(addonId: string, path: string): Promise<string> {
  const key = `${addonId}\n${path}`;
  let url = assets.get(key);
  if (!url) {
    url = ask("addons.asset", { addonId, path }).then((blob) => URL.createObjectURL(blob));
    url.catch(() => assets.delete(key));
    assets.set(key, url);
  }
  return url;
}

const files = new Map<string, Promise<string>>();
function fileUrl(hash: string): Promise<string> {
  let url = files.get(hash);
  if (!url) {
    url = ask("files.get", { hash }).then((blob) => URL.createObjectURL(blob));
    url.catch(() => files.delete(hash));
    files.set(hash, url);
  }
  return url;
}

function AddonImage({
  addonId,
  picture,
  shape,
}: {
  addonId: string;
  picture: { hash: string; alt?: string } | { asset: string; alt: string };
  shape?: "natural" | "square" | "portrait" | "wide";
}) {
  const [state, setState] = useState<{ url?: string; failed?: boolean }>({});
  const asset = "asset" in picture ? picture.asset : undefined;
  const hash = "hash" in picture ? picture.hash : undefined;
  useEffect(() => {
    let wanted = true;
    const loading = asset !== undefined ? assetUrl(addonId, asset) : fileUrl(hash ?? "");
    loading.then(
      (url) => wanted && setState({ url }),
      () => wanted && setState({ failed: true }),
    );
    return () => {
      wanted = false;
    };
  }, [addonId, asset, hash]);
  const alt = picture.alt ?? "";
  if (state.failed) return <p className="text-sm text-muted">{alt || "A picture couldn't load"}</p>;
  if (!state.url) return <div className="h-24 animate-pulse rounded-xl bg-accent" aria-hidden />;
  const shapeClass =
    shape === "square"
      ? "aspect-square w-40 object-cover"
      : shape === "portrait"
        ? "aspect-[3/4] w-40 object-cover"
        : shape === "wide"
          ? "aspect-video w-full object-cover"
          : "max-h-80 max-w-full object-contain";
  return <img src={state.url} alt={alt} className={cx("rounded-xl", shapeClass)} />;
}

function TabsNode({ tabs, ctx }: { tabs: { label: string; children: View[] }[]; ctx: Context }) {
  const [active, setActive] = useState(0);
  const current = tabs[active] ?? tabs[0];
  if (!current) return null;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-1 border-b border-line pb-1.5" role="tablist">
        {tabs.map((tab, index) => (
          <button
            // biome-ignore lint/suspicious/noArrayIndexKey: tab labels can repeat
            key={index}
            type="button"
            role="tab"
            aria-selected={index === active}
            onClick={() => setActive(index)}
            className={cx(
              "rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
              index === active
                ? "bg-primary text-on-primary"
                : "text-muted hover:bg-accent hover:text-text",
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div className="flex flex-col gap-2">
        {current.children.map((child, childIndex) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: views have no ids
          <Node key={childIndex} view={child} ctx={ctx} />
        ))}
      </div>
    </div>
  );
}

function pressProps(
  onPress: { action: string; value?: JsonValue } | undefined,
  ctx: Context,
): Record<string, unknown> {
  if (!onPress || !ctx.press) return {};
  return {
    role: "button",
    tabIndex: 0,
    onClick: () => ctx.press?.(onPress.action, onPress.value),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        ctx.press?.(onPress.action, onPress.value);
      }
    },
  };
}

type Context = {
  addonId: string;
  messageId?: string | null;
  original?: ReactNode;
  local: LocalInputs;
  setValue: (input: InputView, value: JsonValue) => void;
  press: ((action: string, value?: JsonValue) => void) | undefined;
  busy: string | null;
};

function Input({ input, ctx }: { input: InputView; ctx: Context }) {
  const value = ctx.local[input.name]?.value ?? null;
  const set = (next: JsonValue) => ctx.setValue(input, next);
  const { showError } = useFeedback();
  if (input.kind === "toggle") {
    return <Toggle label={input.label} checked={value === true} onChange={set} />;
  }
  return (
    <Field label={input.label}>
      {(id) => {
        switch (input.kind) {
          case "longText":
            return (
              <TextArea id={id} value={String(value ?? "")} onChange={(e) => set(e.target.value)} />
            );
          case "number":
            return (
              <TextInput
                id={id}
                type="number"
                inputMode="decimal"
                value={value === null ? "" : String(value)}
                onChange={(e) => set(e.target.value === "" ? null : Number(e.target.value))}
              />
            );
          case "slider":
            return (
              <input
                id={id}
                type="range"
                min={input.min ?? 0}
                max={input.max ?? 100}
                step={input.step ?? 1}
                value={typeof value === "number" ? value : (input.min ?? 0)}
                onChange={(e) => set(Number(e.target.value))}
              />
            );
          case "choice":
            return (
              <Choice
                id={id}
                value={String(value ?? "")}
                onChange={set}
                options={(input.choices ?? []).map((c) => ({ value: c.value, label: c.label }))}
              />
            );
          case "file":
            return (
              <div className="flex flex-col gap-1">
                <input
                  id={id}
                  type="file"
                  className="text-sm file:mr-3 file:min-h-9 file:rounded-xl file:border-0 file:bg-accent file:px-3 file:text-text"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return set(null);
                    readFileInput(file).then(set, (error) => {
                      e.target.value = "";
                      showError(error);
                    });
                  }}
                />
                {typeof value === "object" && value !== null && "name" in value && (
                  <span className="text-xs text-muted">{String(value.name)}</span>
                )}
              </div>
            );
          default:
            return (
              <TextInput
                id={id}
                value={String(value ?? "")}
                onChange={(e) => set(e.target.value)}
              />
            );
        }
      }}
    </Field>
  );
}

function Node({ view, ctx }: { view: View; ctx: Context }) {
  switch (view.type) {
    case "text":
      return (
        <p
          {...pressProps(view.onPress, ctx)}
          className={cx(
            "whitespace-pre-wrap break-words text-sm",
            view.style === "muted" && "text-muted",
            view.style === "small" && "text-xs text-muted",
            view.style === "heading" && "text-base font-semibold",
            view.onPress && ctx.press && "cursor-pointer hover:underline",
          )}
        >
          {view.text}
        </p>
      );
    case "markdown":
      return (
        <div className="text-sm">
          <RichMarkdown text={view.text} mode="notes" />
        </div>
      );
    case "icon":
      return (
        <span
          {...pressProps(view.onPress, ctx)}
          className={cx(
            "inline-flex items-center [&_svg]:size-4",
            view.tone ? TEXT_TONE[view.tone] : "text-text",
            view.onPress && ctx.press && "cursor-pointer",
          )}
        >
          <AddonIcon icon={view.icon} />
        </span>
      );
    case "badge":
      return (
        <span
          {...pressProps(view.onPress, ctx)}
          className={cx(
            "inline-flex w-fit items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium [&_svg]:size-3",
            TONE[view.tone ?? "accent"],
            view.onPress && ctx.press && "cursor-pointer hover:opacity-85",
          )}
        >
          {view.icon && <AddonIcon icon={view.icon} />}
          {view.text}
        </span>
      );
    case "meter":
      return (
        <div className="flex min-w-28 flex-col gap-1">
          <div className="flex justify-between gap-3 text-xs">
            <span>{view.label}</span>
            <span className="text-muted">
              {view.value} / {view.max}
            </span>
          </div>
          <div aria-hidden className="h-2 overflow-hidden rounded-full bg-line">
            <div
              className={cx("h-full rounded-full", BAR[view.tone ?? "good"])}
              style={{ width: `${percent(view.value, view.max)}%` }}
            />
          </div>
        </div>
      );
    case "progress":
      return (
        <div className="flex flex-col gap-1">
          {view.text && <p className="text-xs text-muted">{view.text}</p>}
          <div aria-hidden className="h-2 overflow-hidden rounded-full bg-line">
            <div
              className={cx(
                "h-full rounded-full bg-primary",
                view.fraction === undefined && "w-1/2 animate-pulse",
              )}
              style={
                view.fraction !== undefined
                  ? { width: `${Math.round(view.fraction * 100)}%` }
                  : undefined
              }
            />
          </div>
        </div>
      );
    case "facts":
      return (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          {view.items.map((item, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: labels can repeat
            <div key={index} className="contents">
              <dt className="text-muted">{item.label}</dt>
              <dd className="break-words">{item.value}</dd>
            </div>
          ))}
        </dl>
      );
    case "picture":
      return (
        <div
          {...pressProps(view.onPress, ctx)}
          className={cx("w-fit max-w-full", view.onPress && ctx.press && "cursor-pointer")}
        >
          <AddonImage addonId={ctx.addonId} picture={view.picture} shape={view.shape} />
        </div>
      );
    case "gallery":
      return (
        <div
          {...pressProps(view.onPress, ctx)}
          className={cx("flex flex-wrap gap-2", view.onPress && ctx.press && "cursor-pointer")}
        >
          {view.pictures.map((pic) => (
            <AddonImage key={pic.hash} addonId={ctx.addonId} picture={pic} />
          ))}
        </div>
      );
    case "button": {
      const { action, value } = view.onPress;
      const key = `${action}:${JSON.stringify(value ?? null)}`;
      const look =
        view.look === "primary" || view.tone === "good"
          ? "primary"
          : view.tone === "danger"
            ? "danger"
            : view.look === "quiet"
              ? "quiet"
              : "soft";
      return (
        <Button
          look={look}
          className={cx(view.tone === "warning" && "text-dialogue")}
          disabled={!ctx.press}
          isBusy={ctx.busy === key}
          onClick={() => {
            ctx.press?.(action, value);
          }}
        >
          {view.icon && <AddonIcon icon={view.icon} />}
          {view.label}
        </Button>
      );
    }
    case "input":
      return <Input input={view} ctx={ctx} />;
    case "divider":
      return <hr className="border-line" />;
    case "fold":
      return (
        <details open={view.isOpen} className="rounded-xl border border-line p-3">
          <summary className="cursor-pointer text-sm font-semibold">
            {view.title}
            {view.summary && <span className="ml-2 font-normal text-muted">{view.summary}</span>}
          </summary>
          <div className="mt-2 flex flex-col gap-2">
            {view.children.map((child, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: views have no ids
              <Node key={index} view={child} ctx={ctx} />
            ))}
          </div>
        </details>
      );
    case "tabs":
      return <TabsNode tabs={view.tabs} ctx={ctx} />;
    case "original":
      return <>{ctx.original ?? null}</>;
    case "frame":
      return (
        <OwnPanel
          addonId={ctx.addonId}
          frameId={view.frame}
          messageId={ctx.messageId ?? null}
          data={view.data ?? null}
          height={view.height ?? 240}
        />
      );
    case "row":
    case "column":
    case "grid":
    case "card": {
      const gap = "gap" in view ? view.gap : undefined;
      return (
        <div
          {...pressProps(view.onPress, ctx)}
          className={cx(
            "flex",
            gap === "none" ? "gap-0" : gap === "small" ? "gap-1.5" : "gap-3",
            view.type === "row"
              ? "flex-row flex-wrap items-center"
              : view.type === "grid"
                ? "grid grid-cols-2"
                : "flex-col",
            view.type === "card" && "rounded-xl border border-line p-3",
            view.onPress && ctx.press && "cursor-pointer hover:border-primary/50",
          )}
        >
          {view.type === "card" && (view.title || view.icon) && (
            <h3 className="flex w-full items-center gap-1.5 text-sm font-semibold [&_svg]:size-4">
              {view.icon && <AddonIcon icon={view.icon} />}
              {view.title}
            </h3>
          )}
          {view.children.map((child, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: views have no ids
            <Node key={index} view={child} ctx={ctx} />
          ))}
        </div>
      );
    }
    default:
      return null;
  }
}

/** Draws what an addon sent, with the app's own controls. Everything is plain text. */
export function AddonView({
  addonId,
  messageId,
  original,
  view,
  onAction,
}: {
  addonId: string;
  messageId?: string | null;
  original?: ReactNode;
  view: View;
  onAction?: (action: Action) => Promise<void>;
}) {
  const { showError } = useFeedback();
  const inputs = useMemo(() => collectInputs(view), [view]);
  const [local, setLocal] = useState<LocalInputs>({});
  const [busy, setBusy] = useState<string | null>(null);
  const current = reconcile(local, inputs);
  if (current !== local) setLocal(current);

  const ctx: Context = {
    addonId,
    messageId,
    original,
    local: current,
    busy,
    setValue: (input, value) =>
      setLocal((all) => ({
        ...all,
        [input.name]: { seen: all[input.name]?.seen ?? "", value },
      })),
    press: onAction
      ? (action, value) => {
          const key = `${action}:${JSON.stringify(value ?? null)}`;
          setBusy((was) => was ?? key);
          onAction({
            action,
            ...(value !== undefined && { value }),
            inputs: valuesOf(current, inputs),
          })
            .catch(showError)
            .finally(() => setBusy(null));
        }
      : undefined,
  };
  return <Node view={view} ctx={ctx} />;
}
