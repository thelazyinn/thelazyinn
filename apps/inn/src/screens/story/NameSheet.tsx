import { useState } from "react";
import { Button, Field, TextInput } from "../../ui/controls";
import { CancelButton, Sheet } from "../../ui/overlays";

/** Gives something a name. `onSave` says whether it worked, so the sheet can close. */
export function NameSheet({
  isOpen,
  title,
  name,
  onSave,
  onClose,
}: {
  isOpen: boolean;
  title: string;
  name: string;
  onSave: (name: string) => Promise<boolean>;
  onClose: () => void;
}) {
  return (
    <Sheet isOpen={isOpen} onClose={onClose} title={title} asksFirst>
      <NameForm name={name} onSave={onSave} onDone={onClose} />
    </Sheet>
  );
}

function NameForm({
  name,
  onSave,
  onDone,
}: {
  name: string;
  onSave: (name: string) => Promise<boolean>;
  onDone: () => void;
}) {
  const [text, setText] = useState(name);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void onSave(text.trim()).then((isSaved) => isSaved && onDone());
      }}
    >
      <Field label="Name">
        {(id) => (
          <TextInput id={id} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
        )}
      </Field>
      <div className="flex justify-end gap-2">
        <CancelButton />
        <Button look="primary" type="submit" disabled={!text.trim()}>
          Save
        </Button>
      </div>
    </form>
  );
}
