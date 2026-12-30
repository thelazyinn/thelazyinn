import type { ModelRef, PersonaDraft } from "@thelazyinn/core";
import { Wand2 } from "lucide-react";
import { useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { Button, Field, TextArea, TextInput } from "../../ui/controls";
import { Avatar } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import { ModelPicker } from "../settings/ModelPicker";
import { CharacterPicker } from "../story/CharacterPicker";
import { PicturesToSee, useIsBlind } from "./AiPictures";
import { pictureOf } from "./useItemMenus";

export type WrittenPersona = PersonaDraft & { picture?: Blob };
export type PersonaSource = "words" | "character";

/** Has the AI write a persona, from a few words and pictures or from a character. Nothing is saved. */
export function PersonaWriter({
  from,
  onWritten,
}: {
  from: PersonaSource;
  onWritten: (persona: WrittenPersona) => void;
}) {
  const { attempt } = useFeedback();
  const [characterId, setCharacterId] = useState<string>();
  const [isChoosing, setChoosing] = useState(false);
  const [name, setName] = useState("");
  const [details, setDetails] = useState("");
  const [pictures, setPictures] = useState<string[]>([]);
  const [isAdding, setAdding] = useState(false);
  const [model, setModel] = useState<ModelRef | null>(null);
  const [isBusy, setBusy] = useState(false);
  const isBlind = useIsBlind(model);
  const { data: characters } = useQuery("characters.list", undefined, ["characters"]);

  const isFromCharacter = from === "character";
  const character = isFromCharacter ? characters?.find((one) => one.id === characterId) : undefined;
  const seen = isFromCharacter ? [] : pictures;
  const cantSee = isBlind && seen.length > 0;
  const hasEnough = isFromCharacter
    ? character !== undefined
    : details.trim() !== "" || seen.length > 0;

  const write = async () => {
    setBusy(true);
    const written: { current?: WrittenPersona } = {};
    await attempt(async () => {
      const draft = await ask("personas.draft", {
        name,
        details,
        characterId: character?.id ?? null,
        pictures: seen,
        model,
      });
      const picture = await pictureOf(character ? character.avatarHash : (seen[0] ?? null));
      written.current = { ...draft, ...(picture && { picture }) };
    });
    setBusy(false);
    if (written.current) onWritten(written.current);
  };

  return (
    <div className="flex flex-col gap-4">
      {isFromCharacter && (
        <div className="flex items-center gap-3">
          {character && (
            <Avatar
              name={character.name}
              hash={character.avatarHash}
              className="size-12 text-text"
            />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-label font-medium wrap-anywhere text-text">
              {character ? character.name : "Who do you want to play?"}
            </p>
            <p className="text-label leading-normal text-muted">
              Greetings and scenario are left out.
            </p>
          </div>
          <Button size="sm" disabled={isBusy} onClick={() => setChoosing(true)}>
            {character ? "Change" : "Choose"}
          </Button>
        </div>
      )}
      <Field
        label={isFromCharacter ? "What should be different?" : "Who do you want to be?"}
        help={
          isFromCharacter
            ? "Optional. Leave it empty to play them as they are."
            : "A few words or a lot. The AI fills in the rest."
        }
      >
        {(id) => (
          <TextArea
            id={id}
            rows={4}
            value={details}
            disabled={isBusy}
            placeholder={
              isFromCharacter
                ? "e.g. Older, and a sailor now."
                : "e.g. A quiet mapmaker who left the capital in a hurry."
            }
            onChange={(event) => setDetails(event.target.value)}
          />
        )}
      </Field>
      <Field
        label="Name"
        help={
          isFromCharacter ? "Optional. Theirs is used otherwise." : "Optional. The AI picks one."
        }
      >
        {(id) => (
          <TextInput
            id={id}
            value={name}
            disabled={isBusy}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      {!isFromCharacter && (
        <div className="flex flex-col gap-2">
          <div className="touch:in-[.inn-card]:px-1.5">
            <p className="text-label font-medium text-text">Pictures</p>
            <p className="text-label leading-normal text-muted">
              Optional, up to four, to write how you look. The first becomes the persona's picture.
            </p>
          </div>
          <PicturesToSee
            pictures={pictures}
            onChange={setPictures}
            isDisabled={isBusy}
            onAdding={setAdding}
          />
        </div>
      )}
      <Field
        label="Model"
        error={cantSee ? "This model can't see pictures. Choose one that can." : undefined}
      >
        {(id) => (
          <ModelPicker
            id={id}
            value={model}
            emptyLabel="Use the helper model"
            onChange={setModel}
          />
        )}
      </Field>
      <div className="flex justify-end">
        <Button
          look="primary"
          isBusy={isBusy}
          disabled={!hasEnough || cantSee || isAdding}
          onClick={() => void write()}
        >
          {!isBusy && <Wand2 aria-hidden />}
          Write persona
        </Button>
      </div>
      <CharacterPicker
        isOpen={isChoosing}
        title="Choose a character"
        onClose={() => setChoosing(false)}
        onPick={(id) => {
          setCharacterId(id);
          setChoosing(false);
        }}
      />
    </div>
  );
}
