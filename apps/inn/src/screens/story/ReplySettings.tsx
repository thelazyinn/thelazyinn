import type { Generation } from "@thelazyinn/core";
import { RotateCcw } from "lucide-react";
import { useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { href } from "../../lib/nav";
import { useSettings } from "../../lib/settings";
import { Button, Choice, Field, Range, Toggle } from "../../ui/controls";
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

/** The model and the way it writes for this one story. */
export function ReplySettings({ chatId, meta }: { chatId: string; meta: StoryMeta }) {
  const { attempt } = useFeedback();
  const hasPainter = Boolean(useSettings()?.picturePainter);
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
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[13px] font-medium text-text">Creativity</span>
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-muted tabular-nums">
              {shownTemp.toFixed(2)}
            </span>
            {isTempDefault ? (
              <span className="rounded-full border border-hairline bg-surface px-2 py-0.5 text-[11px] font-medium text-muted">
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
        <p className="text-xs leading-snug text-muted">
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
        help="Override thinking depth for this story on models that support it."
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
      <Toggle
        label="AI may make pictures"
        help={
          <>
            The AI can add a picture to a reply now and then. Each picture may cost money.
            {!hasPainter && (
              <>
                {" "}
                <a className="text-primary underline" href={href("settings", "pictures")}>
                  Choose a picture service in Settings
                </a>{" "}
                first.
              </>
            )}
          </>
        }
        checked={meta.aiPictures}
        disabled={!hasPainter}
        onChange={(on) => void attempt(() => ask("chats.update", { id: chatId, aiPictures: on }))}
      />
    </div>
  );
}

/** The preset and its controls for this one story. */
export function PresetSettings({ chatId, meta }: { chatId: string; meta: StoryMeta }) {
  const { attempt } = useFeedback();
  const presets = useQuery("presets.list", undefined, ["presets"]);
  const preset = useQuery(
    "presets.layered",
    { chatId, ...(meta.presetId && { presetId: meta.presetId }) },
    ["presets", "addons", "chats"],
  );
  return (
    <div className="flex flex-col gap-4">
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
      {preset.data && (
        <PresetControls
          preset={preset.data.layered.preset}
          layered={preset.data.layered}
          values={meta.presetValues}
          defaults={preset.data.defaults}
          onChange={(presetValues) =>
            void attempt(() => ask("chats.update", { id: chatId, presetValues }))
          }
        />
      )}
      {meta.presetId && (
        <a
          className="text-xs font-medium text-primary underline decoration-primary/45 underline-offset-2 hover:decoration-primary"
          href={href("library", "presets", meta.presetId)}
        >
          Open this preset in the library
        </a>
      )}
    </div>
  );
}
