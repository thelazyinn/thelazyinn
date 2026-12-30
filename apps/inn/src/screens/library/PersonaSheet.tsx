import { useRef, useState } from "react";
import { ask } from "../../lib/engine";
import { Button, Field, Segments, TextArea, TextInput } from "../../ui/controls";
import { CancelButton, Sheet, useFeedback, useKeepsText } from "../../ui/overlays";
import { LooksFields } from "../pictures/LooksFields";
import { PictureField } from "./common";
import { RefineButton } from "./PersonaRewrite";
import { PersonaWriter } from "./PersonaWriter";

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

const WAYS = [
  { value: "self", label: "Write it" },
  { value: "words", label: "With AI" },
  { value: "character", label: "From a character" },
];

function PersonaForm({ onMade }: { onMade: (id: string) => void }) {
  const { attempt } = useFeedback();
  const [way, setWay] = useState("self");
  const [name, setName] = useState("");
  const [nickname, setNickname] = useState("");
  const [description, setDescription] = useState("");
  const [looks, setLooks] = useState("");
  const [picture, setPicture] = useState<Blob | null>();
  const [isWritten, setWritten] = useState(false);
  const [isBusy, setBusy] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useKeepsText(isWritten);
  const save = async () => {
    setBusy(true);
    await attempt(async () => {
      const { id } = await ask("personas.save", {
        name: name.trim(),
        nickname: nickname.trim() || null,
        description,
        looks,
        ...(picture && { avatar: picture }),
      });
      onMade(id);
    });
    setBusy(false);
  };
  return (
    <div ref={root} className="flex flex-col gap-4">
      <Segments label="How to make it" kind="tabs" value={way} onChange={setWay} options={WAYS} />
      {/* Kept while the other tab shows, with what was typed. */}
      <form
        hidden={way !== "self"}
        className="flex flex-col gap-4 [&[hidden]]:hidden"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        {isWritten && picture && (
          <PictureField
            label="Picture"
            name={name}
            savedHash={null}
            picture={picture}
            onChange={setPicture}
            shape="round"
          />
        )}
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
        <div className="-mt-2 flex justify-end">
          <RefineButton
            persona={{ name, description, looks }}
            field="description"
            onApply={(text) => {
              setDescription(text);
              setWritten(true);
            }}
          />
        </div>
        {isWritten && (
          <LooksFields name={name} description={description} looks={looks} onChange={setLooks} />
        )}
        <div className="flex justify-end gap-2">
          <CancelButton />
          <Button look="primary" type="submit" isBusy={isBusy} disabled={!name.trim()}>
            Save persona
          </Button>
        </div>
      </form>
      <div hidden={way === "self"}>
        <PersonaWriter
          from={way === "character" ? "character" : "words"}
          onWritten={(persona) => {
            setName(persona.name);
            setNickname(persona.nickname);
            setDescription(persona.description);
            setLooks(persona.looks);
            setPicture(persona.picture);
            setWritten(true);
            setWay("self");
            root.current?.parentElement?.scrollTo({ top: 0 });
          }}
        />
      </div>
    </div>
  );
}
