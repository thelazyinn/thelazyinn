import type { Generation } from "@thelazyinn/core";
import { ask, useQuery } from "../../lib/engine";
import { href } from "../../lib/nav";
import { Choice, Field, Range, Toggle } from "../../ui/controls";
import { useFeedback } from "../../ui/overlays";
import { PresetControls } from "../library/PresetControls";
import { ModelPicker } from "../settings/ModelPicker";
import type { StoryMeta } from "./useStory";

const LENGTHS = [
  { value: "default", label: "Use the default" },
  { value: "300", label: "Short (a few lines)" },
  { value: "800", label: "Medium" },
  { value: "1500", label: "Long" },
  { value: "3000", label: "Very long" },
  { value: "6000", label: "As long as it likes" },
];
const DEFAULT = "__default";

const without = (generation: Generation, name: keyof Generation): Generation => {
  const { [name]: _gone, ...rest } = generation;
  return rest;
};

/** The model, the way it writes, and the preset for this one story. */
export function ReplySettings({ chatId, meta }: { chatId: string; meta: StoryMeta }) {
  const { attempt } = useFeedback();
  const { generation } = meta;
  const save = (next: Generation) =>
    void attempt(() => ask("chats.update", { id: chatId, generation: next }));
  const presets = useQuery("presets.list", undefined, ["presets"]);
  const preset = useQuery("presets.get", meta.presetId ? { id: meta.presetId } : null, ["presets"]);
  const hasTemperature = generation.temperature !== undefined;
  const length = generation.maxTokens === undefined ? "default" : String(generation.maxTokens);
  const lengths = LENGTHS.some((one) => one.value === length)
    ? LENGTHS
    : [...LENGTHS, { value: length, label: `${length} (custom)` }];

  return (
    <div className="flex flex-col gap-5">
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
      <div className="flex flex-col gap-2">
        <Toggle
          label="Use the default creativity"
          help="Higher is more surprising, lower is more predictable."
          checked={!hasTemperature}
          onChange={(isDefault) =>
            save(isDefault ? without(generation, "temperature") : { ...generation, temperature: 1 })
          }
        />
        {hasTemperature && (
          <Range
            label="Creativity"
            min={0}
            max={2}
            step={0.05}
            value={generation.temperature ?? 1}
            onChange={() => undefined}
            onDone={(temperature) => save({ ...generation, temperature })}
          />
        )}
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
      {meta.presetId && preset.data && (
        <PresetControls
          preset={preset.data.preset}
          values={meta.presetValues}
          onChange={(presetValues) =>
            void attempt(() => ask("chats.update", { id: chatId, presetValues }))
          }
        />
      )}
      {meta.presetId && (
        <a
          className="text-sm text-primary underline"
          href={href("library", "presets", meta.presetId)}
        >
          Open this preset in the library
        </a>
      )}
    </div>
  );
}
