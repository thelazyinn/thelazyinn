import type { Ability, Generation, ModelRef } from "@thelazyinn/core";
import { RotateCcw } from "lucide-react";
import { type ReactNode, useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { saveSettings, useSettings } from "../../lib/settings";
import { Button, Choice, Field, Range, Segments, TextInput, Toggle } from "../../ui/controls";
import { ErrorState, Loading, Section } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import { Tip } from "../tour/Tip";
import { LANGUAGES } from "../voice/languages";
import { TalkSettings } from "../voice/TalkSettings";
import { DictationSettings } from "./DictationSettings";
import { ModelPicker } from "./ModelPicker";
import { formatCount } from "./models";
import { PageTabs } from "./PageTabs";
import { PainterSettings } from "./PainterSettings";
import { PictureLook } from "./PictureLook";
import { ReaderSettings } from "./ReaderSettings";

const DEFAULT_TEMP = 1;
const DEFAULT_TOKENS = 1000;

const PARTS = [
  { value: "stories", label: "Stories" },
  { value: "pictures", label: "Pictures" },
  { value: "voice", label: "Voice" },
  { value: "tuning", label: "Tuning" },
] as const;

export function ModelsSection({ part }: { part: string | undefined }) {
  return (
    <PageTabs section="models" label="Models" parts={PARTS} part={part}>
      {(shown) => <ModelsPart part={shown} />}
    </PageTabs>
  );
}

function ModelsPart({ part }: { part: (typeof PARTS)[number]["value"] }) {
  const settings = useSettings();
  const { attempt } = useFeedback();
  const [other, setOther] = useState<ModelRef | null>();
  if (!settings) return <Loading />;
  if (part === "pictures")
    return (
      <>
        <Tip id="pictures" isUsed={settings.picturePainter !== null} />
        <Section
          title="Pictures"
          guide="pictures"
          help="A story can have its own style, in its side panel."
        >
          <PainterSettings />
          {settings.picturePainter && <PictureLook />}
        </Section>
      </>
    );
  if (part === "voice")
    return (
      <>
        <Tip id="voice" isUsed={settings.speechModel !== null} />
        <Section
          title="Voice"
          guide="reading-aloud"
          help="A story can have its own way, in its side panel."
        >
          {(settings.speechModel || settings.dictationModel) && <LanguageField />}
          <ReaderSettings />
        </Section>
        <Section title="Dictation" guide="dictation">
          <DictationSettings />
        </Section>
        <Section
          title="Voice mode"
          guide="voice-mode"
          help="Talk with the people of a story out loud. Open it with the wave button in the message box."
        >
          <TalkSettings />
        </Section>
      </>
    );
  if (part === "tuning") {
    const target = other === undefined ? settings.mainModel : other;
    return (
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
          <p className="text-label leading-snug text-muted">
            Choose a model to change its settings.
          </p>
        )}
      </Section>
    );
  }
  return (
    <>
      <Section title="Stories">
        <div data-tour="main-model" className="rounded-control">
          <Role
            setting="mainModel"
            label="Main model"
            help="Writes every reply in your stories."
            emptyLabel="Not chosen yet"
          />
        </div>
        <div data-tour="helper-model" className="rounded-control">
          <Role
            setting="helperModel"
            label="Helper model"
            help="A cheaper, faster model for small jobs and addons."
            emptyLabel="Use the main model"
          />
        </div>
        <div data-tour="decision-model" className="rounded-control">
          <Role
            setting="decisionModel"
            label="Decision model"
            help="Very fast and cheap, and only picks between choices: who speaks next, how a new story is set up, which moments get a picture, and which sounds you hear. OpenRouter and NanoGPT have them."
            ability="decisions"
            emptyLabel="Use the helper model"
          />
        </div>
      </Section>
      <Section
        title="Small jobs"
        help="The helper model does these. Choose another where you want one."
      >
        <Role setting="titleModel" label="Naming stories" emptyLabel="Use the helper model" />
        <Role
          setting="tidyModel"
          label="Writing and tidying characters and presets"
          emptyLabel="Use the helper model"
        />
        <Role
          setting="pictureWriterModel"
          label="Describing pictures"
          help="Reads the story and writes what to paint."
          emptyLabel="Use the helper model"
        />
      </Section>
      <Section title="Long stories" guide="memory">
        <Toggle
          label="Remember long stories"
          help="When a story grows too long for the AI to read whole, its oldest part is kept as chapters and memories, and the ones that matter are brought up again. A story can have its own way, in its memory."
          checked={settings.rememberStories}
          onChange={(rememberStories) => void attempt(() => saveSettings({ rememberStories }))}
        />
        {settings.rememberStories && (
          <Role
            setting="memoryModel"
            label="Writing memories"
            help="It reads the story once, in parts. Without a helper model, the story's own model does this, after the app has asked you."
            emptyLabel="Use the helper model"
          />
        )}
      </Section>
      <Section title="New characters">
        <Toggle
          label="Check cards for NSFW and age"
          help="When you add or edit a character or persona, a small model reads it once and notes whether it is NSFW and whether someone in it is under 18. It uses the decision model, else the helper model, else the main model. Sexual scenes stay off in stories with anyone who hasn't been checked."
          checked={settings.checkCards}
          onChange={(checkCards) => void attempt(() => saveSettings({ checkCards }))}
        />
      </Section>
      <Section title="New stories">
        <Toggle
          label="Set stories up from the card"
          help="When a story starts, the AI reads the card, the scenario and the greeting once, and sets things like genre, mood and tense in the default preset. With mature content on, that can include the NSFW section when the card clearly asks for it and everyone is an adult. You see what it chose and can change it. Settings you chose yourself stay as they are."
          checked={settings.setUpStories}
          onChange={(setUpStories) => void attempt(() => saveSettings({ setUpStories }))}
        />
      </Section>
    </>
  );
}

const FIND_OUT = "auto";

function LanguageField() {
  const settings = useSettings();
  const { attempt } = useFeedback();
  return (
    <Field
      label="Language"
      help="What you hear and speak, for reading aloud and for dictation. Voices in this language come first, and the app picks from them."
    >
      {(id) => (
        <Choice
          id={id}
          value={settings?.voiceLanguage ?? FIND_OUT}
          options={[{ value: FIND_OUT, label: "Find out by itself" }, ...LANGUAGES]}
          onChange={(language) =>
            void attempt(() =>
              saveSettings({ voiceLanguage: language === FIND_OUT ? null : language }),
            )
          }
        />
      )}
    </Field>
  );
}

/** One of the app's jobs, and the model that does it. */
function Role({
  setting,
  label,
  help,
  emptyLabel,
  ability,
}: {
  setting:
    | "mainModel"
    | "helperModel"
    | "decisionModel"
    | "titleModel"
    | "tidyModel"
    | "pictureWriterModel"
    | "memoryModel";
  label: string;
  help?: string;
  emptyLabel: string;
  ability?: Ability;
}) {
  const settings = useSettings();
  const { attempt } = useFeedback();
  return (
    <Field label={label} help={help}>
      {(id) => (
        <ModelPicker
          id={id}
          ability={ability}
          value={settings?.[setting] ?? null}
          emptyLabel={emptyLabel}
          onChange={(value) => void attempt(() => saveSettings({ [setting]: value }))}
        />
      )}
    </Field>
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
          <p className="text-label font-medium text-text">{label}</p>
          <p className="mt-0.5 text-label leading-snug text-muted">{help}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {valueText && (
            <span className="text-xs font-medium text-muted tabular-nums">{valueText}</span>
          )}
          {isDefault ? (
            <span className="rounded-part border border-hairline bg-surface px-2 py-0.5 text-tiny font-medium text-muted">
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
        help="Thousands of tokens the AI reads at most. Leave blank for 100, or less if the model can hold less."
        isDefault={limit.trim() === ""}
        onReset={() => setLimit("")}
      >
        <TextInput
          aria-label="Memory limit in thousands"
          type="number"
          inputMode="numeric"
          min={1}
          placeholder="100"
          value={limit}
          onChange={(event) => setLimit(event.target.value)}
        />
      </Setting>
      <details open={!data.knowsSize || !data.knowsPrice} className="border-t border-hairline pt-3">
        <summary className="min-h-10 cursor-pointer py-2 text-sm font-medium">
          Memory size and price
        </summary>
        <p className="mb-3 text-label text-muted">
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
