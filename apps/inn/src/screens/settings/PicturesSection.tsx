import type { PictureProviders } from "@thelazyinn/core";
import { Wand2 } from "lucide-react";
import { useEffect, useState } from "react";
import { ask, usePicture, useQuery } from "../../lib/engine";
import { saveSettings, useSettings } from "../../lib/settings";
import { Button, Choice, Field, Segments, TextInput } from "../../ui/controls";
import { ErrorState, Loading, Section } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import {
  addonPainter,
  BUILTIN_PAINTER,
  painterConnections,
  painterOptions,
  painterValue,
  SIZES,
  writerOptions,
} from "../pictures/logic";
import { searchModels } from "./models";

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
  const connections = useQuery("connections.list", undefined, ["connections"]);
  const chosen = settings?.picturePainter ?? null;
  const [isBuiltin, setBuiltin] = useState(chosen?.kind !== "addon");
  const [connectionId, setConnectionId] = useState(
    chosen?.kind === "builtin" ? chosen.connectionId : undefined,
  );
  const [model, setModel] = useState(chosen?.kind === "builtin" ? chosen.modelId : "");
  const savedModel = chosen?.kind === "builtin" ? chosen.modelId : undefined;
  useEffect(() => {
    if (savedModel !== undefined) setModel(savedModel);
  }, [savedModel]);
  const { data: models } = useQuery("models.list", connectionId ? { connectionId } : null, [
    "models",
  ]);

  const save = (nextConnection: string | undefined, nextModel: string) => {
    if (!nextConnection || !nextModel.trim()) return;
    void attempt(() =>
      saveSettings({
        picturePainter: {
          kind: "builtin",
          connectionId: nextConnection,
          modelId: nextModel.trim(),
        },
      }),
    );
  };

  const usable = connections.data ? painterConnections(connections.data) : [];
  const suggestions = models ? searchModels(models, model, 30).shown : [];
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
      help="The AI that paints. Use the app's own painter with a connection to an OpenAI-style or Gemini service and a model that makes images, such as gpt-image-1 or gemini-2.5-flash-image, or one an add-on provides."
    >
      {options.length > 1 && (
        <Field label="Painter">
          {(id) => <Choice id={id} value={value} options={options} onChange={choose} />}
        </Field>
      )}
      {!isBuiltin ? null : connections.error ? (
        <ErrorState error={connections.error} onRetry={connections.reload} />
      ) : !connections.data ? (
        <Loading />
      ) : usable.length === 0 ? (
        <p className="text-[13px] leading-snug text-muted">
          You have no connection that can paint yet. Add an OpenAI-style or Gemini connection first.
        </p>
      ) : (
        <>
          {chosen?.kind === "addon" && (
            <p className="text-[13px] leading-snug text-muted">
              An add-on paints for now. Choose a connection below to use the app's own painter
              instead.
            </p>
          )}
          <Field label="Connection">
            {(id) => (
              <Choice
                id={id}
                value={connectionId ?? null}
                placeholder="Choose a connection"
                options={usable.map((row) => ({ value: row.id, label: row.name }))}
                onChange={(next) => {
                  setConnectionId(next);
                  save(next, model);
                }}
              />
            )}
          </Field>
          <Field label="Model" help="Pick from the list or type the model's name.">
            {(id) => (
              <>
                <TextInput
                  id={id}
                  list={`${id}-models`}
                  value={model}
                  disabled={!connectionId}
                  placeholder="e.g. gpt-image-1"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  onChange={(event) => setModel(event.target.value)}
                  onBlur={() => save(connectionId, model)}
                />
                <datalist id={`${id}-models`}>
                  {suggestions.map((one) => (
                    <option key={one.id} value={one.id} />
                  ))}
                </datalist>
              </>
            )}
          </Field>
        </>
      )}
      {chosen && (
        <div className="flex justify-end">
          <Button
            look="quiet"
            size="sm"
            onClick={() => void attempt(() => saveSettings({ picturePainter: null }))}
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
