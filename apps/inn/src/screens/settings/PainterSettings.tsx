import {
  type ModelKind,
  type PainterChoice,
  PICTURE_SHAPES,
  PICTURE_STYLES,
  type PictureSize,
} from "@thelazyinn/core";
import { FileUp, Wand2 } from "lucide-react";
import { useState } from "react";
import { ask, platform, usePicture, useQuery } from "../../lib/engine";
import { saveSettings, useSettings } from "../../lib/settings";
import { Button, Choice, Field, TextArea, TextInput } from "../../ui/controls";
import { useFeedback } from "../../ui/overlays";
import { SIZES } from "../pictures/logic";
import { ModelPicker } from "./ModelPicker";
import { MODEL_KIND_OPTIONS, readShape } from "./painter";

/** The model that paints, and what the app has to know about it. */
export function PainterSettings() {
  const settings = useSettings();
  const { attempt } = useFeedback();
  const chosen = settings?.picturePainter ?? null;
  const save = (picturePainter: PainterChoice | null) =>
    attempt(() => saveSettings({ picturePainter }));
  return (
    <>
      <Field
        label="Painting"
        help="Makes the pictures. One that takes reference pictures keeps faces the same."
      >
        {(id) => (
          <ModelPicker
            id={id}
            value={chosen && { connectionId: chosen.connectionId, modelId: chosen.modelId }}
            emptyLabel="Don't make pictures"
            ability="pictures"
            onChange={(next) => void save(next && { kind: "builtin", ...next })}
          />
        )}
      </Field>
      {chosen && (
        <>
          <About
            key={`${chosen.connectionId}:${chosen.modelId}`}
            chosen={chosen}
            onChange={(changes) => save({ ...chosen, ...changes })}
          />
          <TryIt />
        </>
      )}
    </>
  );
}

function About({
  chosen,
  onChange,
}: {
  chosen: PainterChoice;
  onChange: (changes: Partial<PainterChoice>) => Promise<boolean>;
}) {
  const { data: about } = useQuery("pictures.painter", undefined, ["settings", "models"]);
  if (!about) return null;
  return (
    <div className="flex flex-col gap-4 rounded-xl border border-hairline p-3">
      {about.isWorkflow && (
        <Workflow
          chosen={chosen}
          onAdd={(workflow, modelKind) => onChange({ workflow, modelKind: modelKind ?? undefined })}
        />
      )}
      <Field
        label="What kind of model is this?"
        help={
          chosen.modelKind
            ? "Decides how the picture description is written."
            : "The app's guess. It decides how the picture description is written."
        }
      >
        {(id) => (
          <Choice
            id={id}
            value={about.kind}
            options={MODEL_KIND_OPTIONS}
            onChange={(kind) =>
              void onChange({ modelKind: kind as ModelKind, leaveOut: undefined })
            }
          />
        )}
      </Field>
      {about.hasDetails && (
        <details>
          <summary className="min-h-10 cursor-pointer py-2 text-[13px] font-medium">
            What to leave out, and sizes
          </summary>
          <Details key={about.kind} chosen={chosen} kind={about.kind} onChange={onChange} />
        </details>
      )}
    </div>
  );
}

function Workflow({
  chosen,
  onAdd,
}: {
  chosen: PainterChoice;
  onAdd: (workflow: string, kind: ModelKind | null) => Promise<boolean>;
}) {
  const { attempt, toast } = useFeedback();
  const add = () =>
    attempt(async () => {
      const [file] = await platform.pickFiles({ accept: [".json", "application/json"] });
      if (!file) return;
      const text = await file.content.text();
      const { kind, pictures } = await ask("pictures.checkWorkflow", { text });
      if (!(await onAdd(text, kind))) return;
      toast(
        pictures > 0
          ? `Workflow added. It takes ${pictures} ${pictures === 1 ? "portrait" : "portraits"}`
          : "Workflow added",
      );
    });
  return (
    <div className="flex flex-col items-start gap-2">
      <p className="text-[13px] leading-snug text-muted">
        In ComfyUI, choose Export (API) and add that file here. The app finds the places for the
        description, the size and the portraits. If it can't, write {"{{prompt}}"} and{" "}
        {"{{leaveOut}}"} in the workflow where they belong.
      </p>
      <Button size="sm" look={chosen.workflow ? undefined : "primary"} onClick={() => void add()}>
        <FileUp aria-hidden />
        {chosen.workflow ? "Replace the workflow" : "Add a workflow"}
      </Button>
    </div>
  );
}

function Details({
  chosen,
  kind,
  onChange,
}: {
  chosen: PainterChoice;
  kind: ModelKind;
  onChange: (changes: Partial<PainterChoice>) => Promise<boolean>;
}) {
  const usual = PICTURE_STYLES[kind].leaveOut;
  const [leaveOut, setLeaveOut] = useState(chosen.leaveOut ?? usual);
  return (
    <div className="flex flex-col gap-4 pt-1">
      <Field label="Always leave out" help="Added to what each picture should avoid.">
        {(id) => (
          <TextArea
            id={id}
            rows={3}
            value={leaveOut}
            onChange={(event) => setLeaveOut(event.target.value)}
            onBlur={() => {
              const next = leaveOut.trim();
              if (next !== (chosen.leaveOut ?? usual)) {
                void onChange({ leaveOut: next === usual ? undefined : next });
              }
            }}
          />
        )}
      </Field>
      <div className="grid grid-cols-3 gap-2">
        {SIZES.map(({ value, label }) => (
          <Shape key={value} size={value} label={label} chosen={chosen} onChange={onChange} />
        ))}
      </div>
    </div>
  );
}

function Shape({
  size,
  label,
  chosen,
  onChange,
}: {
  size: PictureSize;
  label: string;
  chosen: PainterChoice;
  onChange: (changes: Partial<PainterChoice>) => Promise<boolean>;
}) {
  const saved = (chosen.sizes ?? PICTURE_SHAPES)[size].join(" × ");
  const [text, setText] = useState(saved);
  const [isWrong, setIsWrong] = useState(false);
  return (
    <Field label={label} error={isWrong ? "Such as 832 × 1216" : undefined}>
      {(id) => (
        <TextInput
          id={id}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onBlur={() => {
            const shape = readShape(text);
            setIsWrong(!shape);
            if (!shape) return;
            setText(shape.join(" × "));
            if (shape.join(" × ") !== saved) {
              void onChange({ sizes: { ...(chosen.sizes ?? PICTURE_SHAPES), [size]: shape } });
            }
          }}
        />
      )}
    </Field>
  );
}

function TryIt() {
  const { attempt } = useFeedback();
  const [isBusy, setBusy] = useState(false);
  const [hash, setHash] = useState<string>();
  const url = usePicture(hash);
  const test = async () => {
    setBusy(true);
    await attempt(async () => {
      setHash((await ask("pictures.try", undefined)).hash);
    });
    setBusy(false);
  };
  return (
    <div className="flex flex-col items-start gap-2">
      <Button size="sm" isBusy={isBusy} onClick={() => void test()}>
        <Wand2 aria-hidden />
        Paint a test picture
      </Button>
      <p className="text-[13px] leading-snug text-muted">This may cost a little.</p>
      {url && <img src={url} alt="The test painting" className="max-h-80 max-w-full rounded-2xl" />}
    </div>
  );
}
