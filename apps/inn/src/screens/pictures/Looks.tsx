import type { CastMember } from "@thelazyinn/core";
import { Pencil } from "lucide-react";
import { useState } from "react";
import { ask } from "../../lib/engine";
import { Button, TextArea } from "../../ui/controls";
import { Portrait } from "../../ui/layout";
import { Sheet, useFeedback } from "../../ui/overlays";
import { MAX_LOOKS } from "../library/logic";
import { DraftLooks } from "./PortraitTools";

/** Someone in a story whose Looks can be read and changed. */
export type LooksOf = {
  name: string;
  description: string;
  looks: string;
  avatarHash: string | null;
} & (
  | { characterId: string; personaId?: undefined }
  | { personaId: string; characterId?: undefined }
);

/** Saves only the Looks; everything else the character or persona has stays as it is. */
export async function saveLooks(person: LooksOf, looks: string): Promise<void> {
  if (person.characterId) {
    const character = await ask("characters.get", { id: person.characterId });
    await ask("characters.save", { ...character, id: person.characterId, looks });
    return;
  }
  const persona = (await ask("personas.list", undefined)).find(
    (one) => one.id === person.personaId,
  );
  if (!persona) return;
  await ask("personas.save", { ...persona, looks });
}

/** The people in a story with their Looks, the persona last. */
export async function storyPeople(cast: readonly CastMember[]): Promise<LooksOf[]> {
  const present = cast.filter((member) => !member.hasLeft);
  const people: LooksOf[] = [];
  for (const member of present) {
    if (!member.characterId) continue;
    const character = await ask("characters.get", { id: member.characterId });
    people.push({
      characterId: member.characterId,
      name: member.name,
      description: character.description,
      looks: character.looks,
      avatarHash: member.avatarHash,
    });
  }
  const personaId = present.find((member) => member.personaId)?.personaId;
  if (personaId) {
    const persona = (await ask("personas.list", undefined)).find((one) => one.id === personaId);
    if (persona) {
      people.push({
        personaId,
        name: persona.name,
        description: persona.description,
        looks: persona.looks,
        avatarHash: persona.avatarHash,
      });
    }
  }
  return people;
}

/** Shows what someone looks like, with a way to write or draft it when it's empty. */
export function LooksPanel({ person }: { person: LooksOf }) {
  const { attempt } = useFeedback();
  const [text, setText] = useState<string>();
  const [isSaving, setSaving] = useState(false);
  const save = async () => {
    if (text === undefined) return;
    setSaving(true);
    const ok = await attempt(() => saveLooks(person, text.trim()));
    setSaving(false);
    if (ok) setText(undefined);
  };
  if (text !== undefined) {
    return (
      <div className="flex flex-col gap-2">
        <TextArea
          aria-label={`What ${person.name} looks like`}
          rows={4}
          maxLength={MAX_LOOKS}
          value={text}
          placeholder="Age, build, face, hair, eyes, usual clothes…"
          onChange={(event) => setText(event.target.value)}
        />
        <DraftLooks name={person.name} description={person.description} onDrafted={setText} />
        <div className="flex justify-end gap-1.5">
          <Button size="sm" look="quiet" onClick={() => setText(undefined)}>
            Cancel
          </Button>
          <Button size="sm" look="primary" isBusy={isSaving} onClick={() => void save()}>
            Save
          </Button>
        </div>
      </div>
    );
  }
  return person.looks.trim() ? (
    <div className="flex items-start gap-2">
      <p className="min-w-0 flex-1 whitespace-pre-wrap text-sm leading-relaxed text-text/90">
        {person.looks}
      </p>
      <Button
        size="xs"
        look="quiet"
        aria-label={`Change what ${person.name} looks like`}
        onClick={() => setText(person.looks)}
      >
        <Pencil aria-hidden />
      </Button>
    </div>
  ) : (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-[13px] text-muted">Not written yet. Pictures use this to draw them.</p>
      <Button size="sm" onClick={() => setText("")}>
        <Pencil aria-hidden />
        Add looks
      </Button>
    </div>
  );
}

/** Before the first picture in a story, offers to fill in the Looks nobody has written. */
export function MissingLooksSheet({
  people,
  onDone,
  onCancel,
}: {
  people: LooksOf[] | undefined;
  /** Saved or skipped: go on and make the picture. */
  onDone: () => void;
  onCancel: () => void;
}) {
  const { attempt } = useFeedback();
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [isSaving, setSaving] = useState(false);
  const keyOf = (person: LooksOf) => person.characterId ?? person.personaId;
  const save = async () => {
    setSaving(true);
    const ok = await attempt(async () => {
      for (const person of people ?? []) {
        const text = texts[keyOf(person)]?.trim();
        if (text) await saveLooks(person, text);
      }
    });
    setSaving(false);
    if (ok) onDone();
  };
  const hasAny = Object.values(texts).some((text) => text.trim());
  return (
    <Sheet
      isOpen={people !== undefined}
      onClose={onCancel}
      title="Add looks first?"
      isTall
      footer={
        <>
          <Button size="sm" look="quiet" onClick={onDone}>
            Skip
          </Button>
          <Button
            size="sm"
            look="primary"
            isBusy={isSaving}
            disabled={!hasAny}
            onClick={() => void save()}
          >
            Save and make the picture
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <p className="text-[13px] leading-snug text-muted">
          Pictures come out closer when each person's looks are written down. These have none yet.
        </p>
        {people?.map((person) => {
          const key = keyOf(person);
          return (
            <div key={key} className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <Portrait name={person.name} hash={person.avatarHash} className="w-8 rounded-lg" />
                <span className="text-sm font-medium">{person.name}</span>
                {person.personaId && <span className="text-xs text-muted">You</span>}
              </div>
              <TextArea
                aria-label={`What ${person.name} looks like`}
                rows={3}
                maxLength={MAX_LOOKS}
                value={texts[key] ?? ""}
                placeholder="Age, build, face, hair, eyes, usual clothes…"
                onChange={(event) =>
                  setTexts((before) => ({ ...before, [key]: event.target.value }))
                }
              />
              <DraftLooks
                name={person.name}
                description={person.description}
                onDrafted={(looks) => setTexts((before) => ({ ...before, [key]: looks }))}
              />
            </div>
          );
        })}
      </div>
    </Sheet>
  );
}
