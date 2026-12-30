import { useState } from "react";
import { ask } from "../../lib/engine";
import { Button, Field, TextArea, TextInput } from "../../ui/controls";
import { CancelButton, Sheet, useFeedback } from "../../ui/overlays";

/** Makes a persona right where one is needed. The library has the rest: a picture, looks, a voice. */
export function PersonaSheet({
  isOpen,
  onClose,
  onMade,
}: {
  isOpen: boolean;
  onClose: () => void;
  onMade: (id: string) => void;
}) {
  return (
    <Sheet
      isOpen={isOpen}
      onClose={onClose}
      title="New persona"
      description="Who you are in a story. You can add a picture and a voice later, in your library."
      asksFirst
    >
      <PersonaForm onMade={onMade} />
    </Sheet>
  );
}

function PersonaForm({ onMade }: { onMade: (id: string) => void }) {
  const { attempt } = useFeedback();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [isBusy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    await attempt(async () => {
      const { id } = await ask("personas.save", {
        name: name.trim(),
        nickname: null,
        description,
        looks: "",
      });
      onMade(id);
    });
    setBusy(false);
  };
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Field label="Name">
        {(id) => (
          <TextInput
            id={id}
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <Field label="About you" help="What the characters should know about you.">
        {(id) => (
          <TextArea
            id={id}
            rows={5}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        )}
      </Field>
      <div className="flex justify-end gap-2">
        <CancelButton />
        <Button look="primary" type="submit" isBusy={isBusy} disabled={!name.trim()}>
          Save persona
        </Button>
      </div>
    </form>
  );
}
