import type { Generation } from "@thelazyinn/core";
import { RotateCcw } from "lucide-react";
import { useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { href } from "../../lib/nav";
import { Button, Choice, Field, Range } from "../../ui/controls";
import { useFeedback } from "../../ui/overlays";
import { PresetControls } from "../library/PresetControls";
import { ModelPicker } from "../settings/ModelPicker";
import type { StoryMeta } from "./useStory";

const LENGTHS = [
  { value: "default", label: "Default" },
  { value: "300", label: "Short (a few lines)" },
  { value: "800", label: "Medium" },
  { value: "1500", label: "Long" },
  { value: "3000", label: "Very long" },
  { value: "6000", label: "As long as it likes" },
];
const DEFAULT = "__default";
const DEFAULT_TEMP = 1;

const without = (generation: Generation, name: keyof Generation): Generation => {
  const { [name]: _gone, ...rest } = generation;
  return rest;
};

/** Everything about how the AI writes this one story. */
export function WritingSettings({ chatId, meta }: { chatId: string; meta: StoryMeta }) {
  const { attempt } = useFeedback();
  const { generation } = meta;
  const [draggingTemp, setDraggingTemp] = useState<number>();
  const save = (next: Generation) =>
    void attempt(() => ask("chats.update", { id: chatId, generation: next }));
  const isTempDefault = generation.temperature === undefined && draggingTemp === undefined;
  const shownTemp = draggingTemp ?? generation.temperature ?? DEFAULT_TEMP;
  const length = generation.maxTokens === undefined ? "default" : String(generation.maxTokens);
  const lengths = LENGTHS.some((one) => one.value === length)
    ? LENGTHS
    : [...LENGTHS, { value: length, label: `${length} (custom)` }];

  return (
    <div className="flex flex-col gap-4">
      <Field label="Model for this story" help="Characters can have their own model, further up.">
        {(id) => (
          <ModelPicker
            id={id}
            value={meta.model}
            emptyLabel="Use my main model"
            onChange={(model) => void attempt(() => ask("chats.update", { id: chatId, model }))}
          />
        )}
      </Field>
      <PresetChoice chatId={chatId} meta={meta} />
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-label font-medium text-text">Creativity</span>
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-muted tabular-nums">
              {shownTemp.toFixed(2)}
            </span>
            {isTempDefault ? (
              <span className="rounded-part border border-hairline bg-surface px-2 py-0.5 text-tiny font-medium text-muted">
                Default
              </span>
            ) : (
              <Button
                look="quiet"
                size="xs"
                onClick={() => {
                  setDraggingTemp(undefined);
                  save(without(generation, "temperature"));
                }}
              >
                <RotateCcw aria-hidden />
                Reset
              </Button>
            )}
          </div>
        </div>
        <p className="text-xs leading-normal text-muted">
          Higher is more surprising, lower is more predictable.
        </p>
        <Range
          label="Creativity"
          min={0}
          max={2}
          step={0.05}
          value={shownTemp}
          onChange={setDraggingTemp}
          onDone={(temperature) => {
            setDraggingTemp(undefined);
            save({ ...generation, temperature });
          }}
        />
      </div>
      <Field label="Reply length">
        {(id) => (
          <Choice
            id={id}
            value={length}
            options={lengths}
            onChange={(value) =>
              save(
                value === "default"
                  ? without(generation, "maxTokens")
                  : { ...generation, maxTokens: Number(value) },
              )
            }
          />
        )}
      </Field>
      <Field
        label="Thinking"
        help="Better plots, slower and costlier replies. Only some models can."
      >
        {(id) => (
          <Choice
            id={id}
            value={generation.thinking ?? "default"}
            onChange={(value) =>
              save(
                value === "default"
                  ? without(generation, "thinking")
                  : { ...generation, thinking: value as Generation["thinking"] },
              )
            }
            options={[
              { value: "default", label: "Model default" },
              { value: "off", label: "Off" },
              { value: "low", label: "Low" },
              { value: "medium", label: "Medium" },
              { value: "high", label: "High" },
            ]}
          />
        )}
      </Field>
      <PresetOptions chatId={chatId} meta={meta} />
    </div>
  );
}

function PresetChoice({ chatId, meta }: { chatId: string; meta: StoryMeta }) {
  const { attempt } = useFeedback();
  const presets = useQuery("presets.list", undefined, ["presets"]);
  return (
    <Field label="Preset for this story" help="A preset shapes how the AI is asked to write.">
      {(id) => (
        <Choice
          id={id}
          value={meta.presetId ?? DEFAULT}
          options={[
            { value: DEFAULT, label: "Use my default preset" },
            ...(presets.data ?? []).map((one) => ({ value: one.id, label: one.name })),
          ]}
          onChange={(value) =>
            void attempt(() =>
              ask("chats.update", { id: chatId, presetId: value === DEFAULT ? null : value }),
            )
          }
        />
      )}
    </Field>
  );
}

/** The switches of the preset this story uses. */
function PresetOptions({ chatId, meta }: { chatId: string; meta: StoryMeta }) {
  const { attempt } = useFeedback();
  const preset = useQuery(
    "presets.layered",
    { chatId, ...(meta.presetId && { presetId: meta.presetId }) },
    ["presets", "addons", "chats", "characters", "personas"],
  );
  return (
    <div className="flex flex-col gap-4 border-t border-hairline pt-4 empty:hidden">
      {preset.data && (
        <PresetControls
          preset={preset.data.layered.preset}
          layered={preset.data.layered}
          values={meta.presetValues}
          defaults={preset.data.defaults}
          mature={preset.data.mature}
          onChange={(presetValues) =>
            void attempt(() => ask("chats.update", { id: chatId, presetValues }))
          }
        />
      )}
      {meta.presetId && (
        <a
          className="inline-flex min-h-11 items-center text-xs font-medium text-primary underline pointer-fine:min-h-0 decoration-primary/45 underline-offset-2 hover:decoration-primary"
          href={href("library", "presets", meta.presetId)}
        >
          Open this preset in the library
        </a>
      )}
    </div>
  );
}
