import type { ModelRef } from "@thelazyinn/core";
import { ImagePlus, X } from "lucide-react";
import { useState } from "react";
import { ask, platform, usePicture, useQuery } from "../../lib/engine";
import { go } from "../../lib/nav";
import { useSettings } from "../../lib/settings";
import { Button, Field, IconButton, TextArea, TextInput } from "../../ui/controls";
import { Page, Section } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import { ModelPicker } from "../settings/ModelPicker";
import { type CharacterForm, draftToForm } from "./logic";
import { setPending } from "./pendingCharacter";

const IMAGES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const MAX_PICTURES = 4;
const back = () => go("library", "characters");

export function FromPictures() {
  const settings = useSettings();
  const { attempt } = useFeedback();
  const [pictures, setPictures] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [details, setDetails] = useState("");
  const [setting, setSetting] = useState("");
  const [model, setModel] = useState<ModelRef | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [isBusy, setIsBusy] = useState(false);

  const inUse =
    model ?? settings?.tidyModel ?? settings?.helperModel ?? settings?.mainModel ?? null;
  const { data: models } = useQuery(
    "models.list",
    inUse ? { connectionId: inUse.connectionId } : null,
    ["models"],
  );
  const listed = models?.find((row) => row.id === inUse?.modelId);
  const cantSeePictures = pictures.length > 0 && listed?.info.pictures === false;

  const addPictures = async () => {
    const room = MAX_PICTURES - pictures.length;
    if (room <= 0) return;
    setIsAdding(true);
    await attempt(async () => {
      const files = await platform.pickFiles({ accept: IMAGES, multiple: true });
      for (const file of files.slice(0, room)) {
        const { hash } = await ask("files.add", { file: file.content });
        setPictures((current) =>
          current.includes(hash) || current.length >= MAX_PICTURES ? current : [...current, hash],
        );
      }
    });
    setIsAdding(false);
  };

  const removePicture = (hash: string) =>
    setPictures((current) => current.filter((item) => item !== hash));

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed || cantSeePictures || isAdding) return;
    setIsBusy(true);
    const created: { current?: CharacterForm } = {};
    const ok = await attempt(async () => {
      const drafted = await ask("pictures.draftCharacter", {
        name: trimmed,
        details,
        setting,
        pictures,
        model,
      });
      created.current = draftToForm(trimmed, drafted);
    });
    setIsBusy(false);
    if (!ok || !created.current) return;
    setPending({ form: created.current, pictures });
    go("library", "characters", "new");
  };

  return (
    <Page title="Character from pictures" onBack={back}>
      <Section title="Pictures" help="Up to four. The AI looks at them to write how they look.">
        {pictures.length > 0 && (
          <div className="flex flex-wrap gap-3">
            {pictures.map((hash) => (
              <Thumbnail
                key={hash}
                hash={hash}
                disabled={isBusy}
                onRemove={() => removePicture(hash)}
              />
            ))}
          </div>
        )}
        {pictures.length < MAX_PICTURES && (
          <div className="flex">
            <Button
              size="sm"
              isBusy={isAdding}
              disabled={isBusy}
              onClick={() => void addPictures()}
            >
              {!isAdding && <ImagePlus aria-hidden />}
              {pictures.length === 0 ? "Choose pictures" : "Add pictures"}
            </Button>
          </div>
        )}
      </Section>
      <Section title="Details">
        <Field label="Name">
          {(fieldId) => (
            <TextInput
              id={fieldId}
              value={name}
              required
              disabled={isBusy}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>
        <Field
          label="About them"
          help="Who they are, in a few words or a lot. The AI fills in the rest."
        >
          {(fieldId) => (
            <TextArea
              id={fieldId}
              rows={5}
              value={details}
              disabled={isBusy}
              onChange={(event) => setDetails(event.target.value)}
            />
          )}
        </Field>
        <Field label="Setting" help="Where and when their stories happen.">
          {(fieldId) => (
            <TextArea
              id={fieldId}
              rows={3}
              value={setting}
              disabled={isBusy}
              onChange={(event) => setSetting(event.target.value)}
            />
          )}
        </Field>
      </Section>
      <Section>
        <Field
          label="Model"
          error={
            cantSeePictures ? "This model can't see pictures. Choose one that can." : undefined
          }
        >
          {(fieldId) => (
            <ModelPicker
              id={fieldId}
              value={model}
              emptyLabel="Use the helper model"
              onChange={setModel}
            />
          )}
        </Field>
      </Section>
      <div className="flex justify-end">
        <Button
          look="primary"
          size="md"
          isBusy={isBusy}
          disabled={!name.trim() || cantSeePictures || isAdding}
          onClick={() => void submit()}
        >
          Fill in the card
        </Button>
      </div>
    </Page>
  );
}

function Thumbnail({
  hash,
  disabled,
  onRemove,
}: {
  hash: string;
  disabled: boolean;
  onRemove: () => void;
}) {
  const url = usePicture(hash);
  return (
    <div className="relative size-24 shrink-0 overflow-hidden rounded-xl border border-line bg-accent">
      {url && <img src={url} alt="" className="size-full object-cover object-top" />}
      <div className="absolute top-1 right-1">
        <IconButton
          label="Remove picture"
          size="xs"
          disabled={disabled}
          onClick={onRemove}
          className="rounded-full bg-bg/85 text-text hover:bg-bg"
        >
          <X />
        </IconButton>
      </div>
    </div>
  );
}
