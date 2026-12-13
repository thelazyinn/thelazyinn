import type { CastMember } from "@thelazyinn/core";
import { ArrowDown, ArrowUp, ChevronRight, Plus, UserMinus, Volume2, VolumeX } from "lucide-react";
import { useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { Button, Choice, IconButton } from "../../ui/controls";
import { Avatar } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import { ModelPicker } from "../settings/ModelPicker";
import { CharacterPicker } from "./CharacterPicker";
import type { StoryMeta } from "./useStory";

const NONE = "__none";

/** Who is in the story: add, remove, mute, reorder, replace and give each their own model. */
export function CastSection({
  chatId,
  meta,
  isBusy,
  replacing,
  onReplacing,
}: {
  chatId: string;
  meta: StoryMeta;
  isBusy: boolean;
  /** The member whose replacement is being chosen. */
  replacing: string | undefined;
  onReplacing: (id: string | undefined) => void;
}) {
  const { attempt, confirm } = useFeedback();
  const personas = useQuery("personas.list", undefined, ["personas"]);
  const [isAdding, setAdding] = useState(false);
  const [opened, setOpened] = useState<string>();
  const people = meta.cast.filter((member) => member.kind === "ai" && !member.hasLeft);
  const me = meta.cast.find((member) => member.id === meta.activeParticipantId);

  const move = (index: number, by: -1 | 1) => {
    const ids = people.map((member) => member.id);
    const [taken] = ids.splice(index, 1);
    if (taken) ids.splice(index + by, 0, taken);
    void attempt(() => ask("cast.reorder", { chatId, ids }));
  };
  const remove = async (member: CastMember) => {
    const yes = await confirm({
      title: `Take ${member.name} out of the story?`,
      text: "What they already said stays in the story. You can add them again later.",
      yes: "Take out",
      isDanger: true,
    });
    if (yes) await attempt(() => ask("cast.remove", { chatId, id: member.id }));
  };

  return (
    <div className="flex flex-col gap-4">
      <ul className="flex flex-col gap-2">
        {people.map((member, index) => (
          <li key={member.id} className="rounded-xl border border-line p-2">
            <div className="flex items-center gap-2">
              <Avatar name={member.name} hash={member.avatarHash} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{member.name}</p>
                {member.isMissing && (
                  <p className="text-xs text-danger">Deleted from your library</p>
                )}
                {member.isMuted && <p className="text-xs text-muted">Muted</p>}
              </div>
              {member.isMissing && <Button onClick={() => onReplacing(member.id)}>Replace</Button>}
              <IconButton
                label={member.isMuted ? `Let ${member.name} speak again` : `Mute ${member.name}`}
                onClick={() =>
                  void attempt(() =>
                    ask("cast.update", { chatId, id: member.id, isMuted: !member.isMuted }),
                  )
                }
              >
                {member.isMuted ? <VolumeX /> : <Volume2 />}
              </IconButton>
              <IconButton
                label={`Move ${member.name} up`}
                disabled={index === 0}
                onClick={() => move(index, -1)}
              >
                <ArrowUp />
              </IconButton>
              <IconButton
                label={`Move ${member.name} down`}
                disabled={index === people.length - 1}
                onClick={() => move(index, 1)}
              >
                <ArrowDown />
              </IconButton>
              <IconButton
                label={`Take ${member.name} out`}
                disabled={isBusy}
                onClick={() => void remove(member)}
              >
                <UserMinus />
              </IconButton>
            </div>
            <button
              type="button"
              aria-expanded={opened === member.id}
              onClick={() => setOpened(opened === member.id ? undefined : member.id)}
              className="mt-1 flex min-h-11 items-center gap-1 px-1 text-sm md:min-h-9 text-muted hover:text-text"
            >
              <ChevronRight
                className={`size-4 transition ${opened === member.id ? "rotate-90" : ""}`}
                aria-hidden
              />
              Model for {member.name}
            </button>
            {opened === member.id && (
              <div className="px-1 pb-1">
                <ModelPicker
                  id={`model-${member.id}`}
                  value={member.model}
                  emptyLabel="Same as the story"
                  onChange={(model) =>
                    void attempt(() => ask("cast.update", { chatId, id: member.id, model }))
                  }
                />
              </div>
            )}
          </li>
        ))}
        {people.length === 0 && <li className="text-sm text-muted">Nobody is in this story.</li>}
      </ul>
      <Button onClick={() => setAdding(true)}>
        <Plus className="size-4" aria-hidden /> Add a character
      </Button>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">You are</span>
        <Choice
          label="Your persona in this story"
          value={me?.personaId ?? NONE}
          onChange={(value) =>
            void attempt(() =>
              ask("cast.setPersona", { chatId, personaId: value === NONE ? null : value }),
            )
          }
          options={[
            { value: NONE, label: me && !me.personaId ? me.name : "Nobody in particular" },
            ...(personas.data ?? []).map((persona) => ({ value: persona.id, label: persona.name })),
          ]}
        />
      </div>
      <CharacterPicker
        isOpen={isAdding}
        title="Add a character"
        hidden={people.flatMap((member) => (member.characterId ? [member.characterId] : []))}
        onClose={() => setAdding(false)}
        onPick={(characterId) => {
          setAdding(false);
          void attempt(() => ask("cast.add", { chatId, characterId }));
        }}
      />
      <CharacterPicker
        isOpen={replacing !== undefined}
        title="Who takes their place?"
        description="Earlier messages stay as they are."
        onClose={() => onReplacing(undefined)}
        onPick={(characterId) => {
          const id = replacing;
          onReplacing(undefined);
          if (id) void attempt(() => ask("cast.replace", { chatId, id, characterId }));
        }}
      />
    </div>
  );
}
