import type { Generation, ModelRef } from "@thelazyinn/core";
import { RotateCcw } from "lucide-react";
import { type ReactNode, useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { saveSettings, useSettings } from "../../lib/settings";
import { Button, Field, Range, Segments, TextInput } from "../../ui/controls";
import { ErrorState, Loading, Section } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import { ModelPicker } from "./ModelPicker";
import { formatCount } from "./models";

const DEFAULT_TEMP = 1;
const DEFAULT_TOKENS = 1000;

export function ModelsSection() {
  const settings = useSettings();
  const { attempt } = useFeedback();
  const [other, setOther] = useState<ModelRef | null>();
  if (!settings) return <Loading />;
  const target = other === undefined ? settings.mainModel : other;
  return (
    <>
      <Section title="Which AI writes">
        <Field label="Main model" help="Writes every reply in your stories.">
          {(id) => (
            <ModelPicker
              id={id}
              value={settings.mainModel}
              emptyLabel="Not chosen yet"
              onChange={(value) => void attempt(() => saveSettings({ mainModel: value }))}
            />
          )}
        </Field>
        <Field
          label="Helper model"
          help="A cheaper, faster model for small jobs: naming stories, choosing who speaks next, and addons. If you don't choose one, the main model does these."
        >
          {(id) => (
            <ModelPicker
              id={id}
              value={settings.helperModel}
              emptyLabel="Use the main model"
              onChange={(value) => void attempt(() => saveSettings({ helperModel: value }))}
            />
          )}
        </Field>
      </Section>
      <Section
        title="Settings for one model"
        help="Each model keeps its own settings. Adjust any control directly, or reset it back to the provider default."
      >
        <Field label="Model">
          {(id) => (
            <ModelPicker
              id={id}
              value={target}
              emptyLabel="Choose a model"
              onChange={(value) => setOther(value)}
            />
          )}
        </Field>
        {target ? (
          <ModelSettings key={`${target.connectionId}:${target.modelId}`} target={target} />
        ) : (
          <p className="text-[13px] leading-snug text-muted">
            Choose a model to change its settings.
          </p>
        )}
      </Section>
    </>
  );
}

/** Always-visible setting block with an inline Default badge or one-click Reset button. */
function Setting({
  label,
  help,
  valueText,
  isDefault,
  onReset,
  children,
}: {
  label: string;
  help: string;
  valueText?: string;
  isDefault: boolean;
  onReset: () => void;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 border-t border-hairline pt-4 first:border-0 first:pt-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium text-text">{label}</p>
          <p className="mt-0.5 text-[13px] leading-snug text-muted">{help}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {valueText && (
            <span className="text-xs font-medium text-muted tabular-nums">{valueText}</span>
          )}
          {isDefault ? (
            <span className="rounded-full border border-hairline bg-surface px-2 py-0.5 text-[11px] font-medium text-muted">
              Default
            </span>
          ) : (
            <Button look="quiet" size="xs" onClick={onReset} title={`Reset ${label} to default`}>
              <RotateCcw aria-hidden />
              Reset
            </Button>
          )}
        </div>
      </div>
      {children}
    </div>
  );
}

const number = (text: string): number | null => {
  const value = Number(text);
  return text.trim() !== "" && Number.isFinite(value) && value >= 0 ? value : null;
};

function ModelSettings({ target }: { target: ModelRef }) {
  const { data, error, reload } = useQuery("models.get", target, ["models"]);
  if (error) return <ErrorState error={error} onRetry={() => void reload()} />;
  if (!data) return <Loading />;
  return <ModelForm target={target} data={data} />;
}

function ModelForm({
  target,
  data,
}: {
  target: ModelRef;
  data: NonNullable<ReturnType<typeof useQuery<"models.get">>["data"]>;
}) {
  const { attempt, toast } = useFeedback();
  const { generation, info } = data;
  const [temperature, setTemperature] = useState(generation.temperature);
  const [maxTokens, setMaxTokens] = useState(generation.maxTokens);
  const [thinking, setThinking] = useState(generation.thinking);
  const [limit, setLimit] = useState(
    data.memoryLimit === null ? "" : String(Math.round(data.memoryLimit / 1000)),
  );
  const [size, setSize] = useState(
    info.contextWindow === undefined ? "" : String(Math.round(info.contextWindow / 1000)),
  );
  const [inputPrice, setInputPrice] = useState(info.price ? String(info.price.input) : "");
  const [outputPrice, setOutputPrice] = useState(info.price ? String(info.price.output) : "");
  const [touched, setTouched] = useState({ size: false, price: false });

  const save = () =>
    attempt(async () => {
      const next: Generation = {
        ...(temperature !== undefined && { temperature }),
        ...(maxTokens !== undefined && { maxTokens }),
        ...(thinking !== undefined && info.thinking !== false && { thinking }),
      };
      const kilo = number(limit);
      await ask("models.saveSettings", {
        ...target,
        generation: next,
        memoryLimit: kilo !== null ? kilo * 1000 : null,
        ...(touched.size && {
          contextWindow: number(size) === null ? null : (number(size) ?? 0) * 1000,
        }),
        ...(touched.price && {
          inputPrice: number(inputPrice),
          outputPrice: number(outputPrice),
        }),
      });
      toast("Model settings saved");
    });

  return (
    <div className="flex flex-col gap-4">
      <Setting
        label="Creativity"
        help="Low is steady and predictable. High is surprising and sometimes strange."
        valueText={(temperature ?? DEFAULT_TEMP).toFixed(2)}
        isDefault={temperature === undefined}
        onReset={() => setTemperature(undefined)}
      >
        <Range
          label="Creativity"
          min={0}
          max={2}
          step={0.05}
          value={temperature ?? DEFAULT_TEMP}
          onChange={setTemperature}
        />
      </Setting>
      <Setting
        label="Reply length"
        help="The longest a single reply may be."
        valueText={`~${formatCount((maxTokens ?? DEFAULT_TOKENS) * 0.75)} words`}
        isDefault={maxTokens === undefined}
        onReset={() => setMaxTokens(undefined)}
      >
        <Range
          label="Reply length"
          min={100}
          max={8000}
          step={100}
          value={maxTokens ?? DEFAULT_TOKENS}
          onChange={setMaxTokens}
        />
      </Setting>
      {info.thinking !== false && (
        <Setting
          label="Thinking"
          help={
            info.thinking
              ? "Lets the model think before it writes. Better plots, slower and costlier replies."
              : "Lets the model think before it writes. Only enable if this model supports thinking."
          }
          isDefault={thinking === undefined || thinking === "off"}
          onReset={() => setThinking(undefined)}
        >
          <Segments
            label="Thinking"
            value={thinking ?? "off"}
            onChange={(value) =>
              setThinking(value === "off" ? undefined : (value as Generation["thinking"]))
            }
            options={[
              { value: "off", label: "Off" },
              { value: "low", label: "Low" },
              { value: "medium", label: "Medium" },
              { value: "high", label: "High" },
            ]}
          />
        </Setting>
      )}
      <Setting
        label="Memory limit"
        help="Thousands of tokens shown to the AI before older messages are trimmed. Leave blank for model default."
        isDefault={limit.trim() === ""}
        onReset={() => setLimit("")}
      >
        <TextInput
          aria-label="Memory limit in thousands"
          type="number"
          inputMode="numeric"
          min={1}
          placeholder="Model default (e.g. 100)"
          value={limit}
          onChange={(event) => setLimit(event.target.value)}
        />
      </Setting>
      <details open={!data.knowsSize || !data.knowsPrice} className="border-t border-hairline pt-3">
        <summary className="min-h-10 cursor-pointer py-2 text-sm font-medium">
          Memory size and price
        </summary>
        <p className="mb-3 text-[13px] text-muted">
          {data.knowsSize && data.knowsPrice
            ? "The app knows this model. Change these only if they are wrong."
            : "The app doesn't know everything about this model. Fill in what you know so memory and costs are shown correctly."}
        </p>
        <div className="flex flex-col gap-3">
          <Field
            label="Memory size in thousands"
            help="How much text the model can hold at once. Without it the app assumes 32."
          >
            {(id) => (
              <TextInput
                id={id}
                type="number"
                inputMode="numeric"
                min={1}
                value={size}
                onChange={(event) => {
                  setSize(event.target.value);
                  setTouched((all) => ({ ...all, size: true }));
                }}
              />
            )}
          </Field>
          <Field label="Price going in, dollars per million tokens">
            {(id) => (
              <TextInput
                id={id}
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                value={inputPrice}
                onChange={(event) => {
                  setInputPrice(event.target.value);
                  setTouched((all) => ({ ...all, price: true }));
                }}
              />
            )}
          </Field>
          <Field label="Price coming out, dollars per million tokens">
            {(id) => (
              <TextInput
                id={id}
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                value={outputPrice}
                onChange={(event) => {
                  setOutputPrice(event.target.value);
                  setTouched((all) => ({ ...all, price: true }));
                }}
              />
            )}
          </Field>
        </div>
      </details>
      <div className="flex justify-end">
        <Button look="primary" size="sm" onClick={() => void save()}>
          Save settings
        </Button>
      </div>
    </div>
  );
}
