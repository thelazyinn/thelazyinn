import type { PictureProviders } from "@thelazyinn/core";
import { Wand2 } from "lucide-react";
import { useState } from "react";
import { ask, usePicture, useQuery } from "../../lib/engine";
import { saveSettings, useSettings } from "../../lib/settings";
import { Button, Choice, Field, Segments, TextInput } from "../../ui/controls";
import { ErrorState, Loading, Section } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import {
  addonPainter,
  BUILTIN_PAINTER,
  PAINTER_PROTOCOLS,
  painterOptions,
  painterValue,
  SIZES,
  writerOptions,
} from "../pictures/logic";
import { ModelPicker } from "./ModelPicker";

export function PicturesSection() {
  const settings = useSettings();
  const { attempt } = useFeedback();
  const providers = useQuery("pictures.providers", undefined, ["pictures", "addons"]);
  if (!settings) return <Loading />;
  if (providers.error) return <ErrorState error={providers.error} onRetry={providers.reload} />;
  if (!providers.data) return <Loading />;
  const writers = writerOptions(providers.data, settings.pictureWriter);
  return (
    <>
      <Section
        title="Describing"
        help="Before painting, a writer turns the story into a picture description. You can change the description each time."
      >
        {writers.length > 1 && (
          <Field label="Who writes the description">
            {(id) => (
              <Choice
                id={id}
                value={settings.pictureWriter}
                options={writers}
                onChange={(pictureWriter) => void attempt(() => saveSettings({ pictureWriter }))}
              />
            )}
          </Field>
        )}
        {settings.pictureWriter === "builtin" && (
          <Field label="Model" help="Any model that writes. A small, fast one is enough.">
            {(id) => (
              <ModelPicker
                id={id}
                value={settings.pictureWriterModel}
                emptyLabel="Use the helper model"
                onChange={(pictureWriterModel) =>
                  void attempt(() => saveSettings({ pictureWriterModel }))
                }
              />
            )}
          </Field>
        )}
      </Section>
      <Painter providers={providers.data} />
      <Section title="Look">
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-medium text-text">Usual shape</span>
          <Segments
            label="Usual shape"
            value={settings.pictureSize}
            options={SIZES}
            onChange={(size) =>
              void attempt(() =>
                saveSettings({ pictureSize: size as (typeof settings)["pictureSize"] }),
              )
            }
          />
        </div>
        <StyleField />
      </Section>
      <TryIt />
    </>
  );
}

function StyleField() {
  const settings = useSettings();
  const { attempt } = useFeedback();
  const [text, setText] = useState(settings?.pictureStyle ?? "");
  return (
    <Field label="Style" help="Added to every picture, for example soft watercolour, storybook.">
      {(id) => (
        <TextInput
          id={id}
          value={text}
          placeholder="e.g. soft watercolour, storybook"
          onChange={(event) => setText(event.target.value)}
          onBlur={() => {
            if (text !== settings?.pictureStyle) {
              void attempt(() => saveSettings({ pictureStyle: text.trim() }));
            }
          }}
        />
      )}
    </Field>
  );
}

function Painter({ providers }: { providers: PictureProviders }) {
  const settings = useSettings();
  const { attempt } = useFeedback();
  const chosen = settings?.picturePainter ?? null;
  const [isBuiltin, setBuiltin] = useState(chosen?.kind !== "addon");
  const options = painterOptions(providers, chosen);
  const value = isBuiltin ? BUILTIN_PAINTER : painterValue(chosen);
  const choose = (next: string) => {
    if (next === BUILTIN_PAINTER) {
      setBuiltin(true);
      return;
    }
    const picked = addonPainter(providers, next);
    if (!picked) return;
    setBuiltin(false);
    void attempt(() => saveSettings({ picturePainter: picked }));
  };
  return (
    <Section
      title="Painting"
      help="The AI that paints: a model that makes images on an OpenAI-style or Gemini connection, such as gpt-image-1 or gemini-2.5-flash-image, or a painter an add-on provides."
    >
      {options.length > 1 && (
        <Field label="Painter">
          {(id) => <Choice id={id} value={value} options={options} onChange={choose} />}
        </Field>
      )}
      {isBuiltin ? (
        <Field label="Model">
          {(id) => (
            <ModelPicker
              id={id}
              value={
                chosen?.kind === "builtin"
                  ? { connectionId: chosen.connectionId, modelId: chosen.modelId }
                  : null
              }
              emptyLabel="Don't make pictures"
              protocols={PAINTER_PROTOCOLS}
              onChange={(next) =>
                void attempt(() =>
                  saveSettings({ picturePainter: next && { kind: "builtin", ...next } }),
                )
              }
            />
          )}
        </Field>
      ) : (
        <div className="flex justify-end">
          <Button
            look="quiet"
            size="sm"
            onClick={() => {
              setBuiltin(true);
              void attempt(() => saveSettings({ picturePainter: null }));
            }}
          >
            Stop making pictures
          </Button>
        </div>
      )}
    </Section>
  );
}

function TryIt() {
  const settings = useSettings();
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
    <Section title="Try it" help="Paints a small test picture, which may cost a little.">
      <div className="flex flex-col items-start gap-3">
        <Button isBusy={isBusy} disabled={!settings?.picturePainter} onClick={() => void test()}>
          <Wand2 aria-hidden />
          Try it
        </Button>
        {!settings?.picturePainter && (
          <p className="text-[13px] leading-snug text-muted">Choose a painter first.</p>
        )}
        {url && (
          <img src={url} alt="The test painting" className="max-h-80 max-w-full rounded-2xl" />
        )}
      </div>
    </Section>
  );
}
