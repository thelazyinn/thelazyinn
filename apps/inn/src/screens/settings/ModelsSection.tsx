import type { Generation, ModelRef } from "@thelazyinn/core";
import { type ReactNode, useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { saveSettings, useSettings } from "../../lib/settings";
import { Button, Field, Range, Segments, TextInput, Toggle } from "../../ui/controls";
import { ErrorState, Loading, Section } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import { ModelPicker } from "./ModelPicker";
import { formatCount } from "./models";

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
        help="Each model keeps its own settings. Anything left on default uses what the service recommends."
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
          <p className="text-sm text-muted">Choose a model to change its settings.</p>
        )}
      </Section>
    </>
  );
}

function Setting({
  label,
  help,
  isDefault,
  onDefault,
  children,
}: {
  label: string;
  help: string;
  isDefault: boolean;
  onDefault: (on: boolean) => void;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1 border-t border-line pt-3 first:border-0 first:pt-0">
      <p className="text-sm font-medium">{label}</p>
      <p className="text-sm text-muted">{help}</p>
      <Toggle label="Use default" checked={isDefault} onChange={onDefault} />
      {!isDefault && children}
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
  const [hasLimit, setHasLimit] = useState(data.memoryLimit !== null);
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
        ...(thinking !== undefined && info.thinking && { thinking }),
      };
      const kilo = number(limit);
      await ask("models.saveSettings", {
        ...target,
        generation: next,
        memoryLimit: hasLimit && kilo !== null ? kilo * 1000 : null,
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
    <div className="flex flex-col gap-3">
      <Setting
        label="Creativity"
        help="Low is steady and predictable. High is surprising and sometimes strange."
        isDefault={temperature === undefined}
        onDefault={(on) => setTemperature(on ? undefined : 1)}
      >
        <Range
          label="Creativity"
          min={0}
          max={2}
          step={0.05}
          value={temperature ?? 1}
          onChange={setTemperature}
        />
        <p className="text-sm text-muted">{(temperature ?? 1).toFixed(2)}</p>
      </Setting>
      <Setting
        label="Reply length"
        help="The longest a single reply may be."
        isDefault={maxTokens === undefined}
        onDefault={(on) => setMaxTokens(on ? undefined : 1000)}
      >
        <Range
          label="Reply length"
          min={100}
          max={8000}
          step={100}
          value={maxTokens ?? 1000}
          onChange={setMaxTokens}
        />
        <p className="text-sm text-muted">About {formatCount((maxTokens ?? 1000) * 0.75)} words</p>
      </Setting>
      {info.thinking && (
        <Setting
          label="Thinking"
          help="Lets the model think before it writes. Better plots, slower and costlier replies."
          isDefault={thinking === undefined}
          onDefault={(on) => setThinking(on ? undefined : "off")}
        >
          <Segments
            label="Thinking"
            value={thinking ?? "off"}
            onChange={(value) => setThinking(value as Generation["thinking"])}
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
        help="How much of a story the AI is shown. A long story leaves out its oldest messages once it passes this. Lower means cheaper."
        isDefault={!hasLimit}
        onDefault={(on) => {
          setHasLimit(!on);
          if (!on && limit === "") setLimit("100");
        }}
      >
        <Field label="Memory limit in thousands">
          {(id) => (
            <TextInput
              id={id}
              type="number"
              inputMode="numeric"
              min={1}
              value={limit}
              onChange={(event) => setLimit(event.target.value)}
            />
          )}
        </Field>
      </Setting>
      <details open={!data.knowsSize || !data.knowsPrice} className="border-t border-line pt-3">
        <summary className="min-h-11 cursor-pointer py-2 text-sm font-medium">
          Memory size and price
        </summary>
        <p className="mb-3 text-sm text-muted">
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
        <Button look="primary" onClick={() => void save()}>
          Save settings
        </Button>
      </div>
    </div>
  );
}
