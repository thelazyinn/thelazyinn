import type { AddonAction, JsonValue, Tone, View } from "@thelazyinn/sdk";
import { useEffect, useMemo, useState } from "react";
import { ask } from "../../lib/engine";
import { Button, Choice, cx, Field, TextArea, TextInput, Toggle } from "../../ui/controls";
import { useFeedback } from "../../ui/overlays";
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

function AddonImage({ addonId, asset, alt }: { addonId: string; asset: string; alt: string }) {
  const [state, setState] = useState<{ url?: string; failed?: boolean }>({});
  useEffect(() => {
    let wanted = true;
    assetUrl(addonId, asset).then(
      (url) => wanted && setState({ url }),
      () => wanted && setState({ failed: true }),
    );
    return () => {
      wanted = false;
    };
  }, [addonId, asset]);
  if (state.failed) return <p className="text-sm text-muted">{alt || "A picture couldn't load"}</p>;
  if (!state.url) return <div className="h-24 animate-pulse rounded-xl bg-accent" aria-hidden />;
  return (
    <img src={state.url} alt={alt} className="max-h-80 max-w-full rounded-xl object-contain" />
  );
}

type Context = {
  addonId: string;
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
          className={cx(
            "whitespace-pre-wrap break-words text-sm",
            view.style === "muted" && "text-muted",
            view.style === "heading" && "text-base font-semibold",
          )}
        >
          {view.text}
        </p>
      );
    case "badge":
      return (
        <span
          className={cx(
            "inline-block w-fit rounded-full px-2.5 py-0.5 text-xs font-medium",
            TONE[view.tone ?? "accent"],
          )}
        >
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
    case "image":
      return <AddonImage addonId={ctx.addonId} asset={view.asset} alt={view.alt} />;
    case "button": {
      const key = `${view.action}:${JSON.stringify(view.value ?? null)}`;
      const look = view.tone === "good" ? "primary" : view.tone === "danger" ? "danger" : "soft";
      return (
        <Button
          look={look}
          className={cx(view.tone === "warning" && "text-dialogue")}
          disabled={!ctx.press}
          isBusy={ctx.busy === key}
          onClick={() => {
            ctx.press?.(view.action, view.value);
          }}
        >
          {view.label}
        </Button>
      );
    }
    case "input":
      return <Input input={view} ctx={ctx} />;
    default:
      return (
        <div
          className={cx(
            "flex gap-3",
            view.type === "row" ? "flex-row flex-wrap items-center" : "flex-col",
            view.type === "section" && "rounded-xl border border-line p-3",
          )}
        >
          {view.title && <h3 className="w-full text-sm font-semibold">{view.title}</h3>}
          {view.children.map((child, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: views have no ids
            <Node key={index} view={child} ctx={ctx} />
          ))}
        </div>
      );
  }
}

/** Draws what an addon sent, with the app's own controls. Everything is plain text. */
export function AddonView({
  addonId,
  view,
  onAction,
}: {
  addonId: string;
  view: View;
  onAction?: (action: AddonAction) => Promise<void>;
}) {
  const { showError } = useFeedback();
  const inputs = useMemo(() => collectInputs(view), [view]);
  const [local, setLocal] = useState<LocalInputs>({});
  const [busy, setBusy] = useState<string | null>(null);
  const current = reconcile(local, inputs);
  if (current !== local) setLocal(current);

  const ctx: Context = {
    addonId,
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
