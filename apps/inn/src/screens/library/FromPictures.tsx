import type { ModelRef } from "@thelazyinn/core";
import { useState } from "react";
import { ask } from "../../lib/engine";
import { go } from "../../lib/nav";
import { Button, Field, TextArea, TextInput } from "../../ui/controls";
import { Page, Section } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import { ModelPicker } from "../settings/ModelPicker";
import { PicturesToSee, useIsBlind } from "./AiPictures";
import { type CharacterForm, draftToForm } from "./logic";
import { setPending } from "./pendingCharacter";

const back = () => go("library", "characters");

export function FromPictures() {
  const { attempt } = useFeedback();
  const [pictures, setPictures] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [details, setDetails] = useState("");
  const [setting, setSetting] = useState("");
  const [model, setModel] = useState<ModelRef | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [isBusy, setIsBusy] = useState(false);

  const cantSeePictures = useIsBlind(model) && pictures.length > 0;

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
        <PicturesToSee
          pictures={pictures}
          onChange={setPictures}
          isDisabled={isBusy}
          onAdding={setIsAdding}
        />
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
