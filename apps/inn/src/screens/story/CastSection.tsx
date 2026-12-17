import type { CastMember } from "@thelazyinn/core";
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  MoreHorizontal,
  Plus,
  RefreshCw,
  UserMinus,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { go } from "../../lib/nav";
import { Button, Choice, IconButton } from "../../ui/controls";
import { Portrait } from "../../ui/layout";
import { Menu, useFeedback } from "../../ui/overlays";
import { ModelPicker } from "../settings/ModelPicker";
import { CharacterPicker } from "./CharacterPicker";
import type { StoryMeta } from "./useStory";

const NONE = "__none";

/** Who is in the story: compact cast cards with clean overflow menus (no mobile truncation). */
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
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-2">
        {people.map((member, index) => (
          <li key={member.id} className="rounded-2xl border border-hairline bg-card/70 p-2">
            <div className="flex items-center gap-2.5">
              <Portrait
                name={member.name}
                hash={member.avatarHash}
                className="w-7.5"
                letterClassName="text-xs"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-text">{member.name}</p>
                {member.isMissing && (
                  <p className="text-xs text-danger">Deleted from your library</p>
                )}
                {member.isMuted && <p className="text-xs text-muted">Muted</p>}
              </div>
              {member.isMissing && (
                <Button size="xs" onClick={() => onReplacing(member.id)}>
                  Replace
                </Button>
              )}
              <Menu
                items={[
                  {
                    label: member.isMuted ? "Let speak again" : "Mute character",
                    icon: member.isMuted ? <Volume2 /> : <VolumeX />,
                    onSelect: () =>
                      void attempt(() =>
                        ask("cast.update", { chatId, id: member.id, isMuted: !member.isMuted }),
                      ),
                  },
                  people.length > 1 && {
                    label: "Move up",
                    icon: <ArrowUp />,
                    isDisabled: index === 0,
                    onSelect: () => move(index, -1),
                  },
                  people.length > 1 && {
                    label: "Move down",
                    icon: <ArrowDown />,
                    isDisabled: index === people.length - 1,
                    onSelect: () => move(index, 1),
                  },
                  member.isMissing && {
                    label: "Replace character…",
                    icon: <RefreshCw />,
                    onSelect: () => onReplacing(member.id),
                  },
                  "line",
                  {
                    label: "Remove from story",
                    icon: <UserMinus />,
                    isDanger: true,
                    isDisabled: isBusy,
                    onSelect: () => void remove(member),
                  },
                ]}
              >
                <IconButton label={`Actions for ${member.name}`} size="sm">
                  <MoreHorizontal />
                </IconButton>
              </Menu>
            </div>
            <button
              type="button"
              aria-expanded={opened === member.id}
              onClick={() => setOpened(opened === member.id ? undefined : member.id)}
              className="mt-1.5 flex min-h-7 items-center gap-1 px-0.5 text-xs font-medium text-muted transition-colors hover:text-text"
            >
              <ChevronRight
                className={`size-3.5 transition-transform duration-150 ${opened === member.id ? "rotate-90" : ""}`}
                aria-hidden
              />
              Model override
            </button>
            {opened === member.id && (
              <div className="mt-1.5">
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
        {people.length === 0 && (
          <li className="text-[13px] text-muted">Nobody is in this story.</li>
        )}
      </ul>
      <Button size="sm" onClick={() => setAdding(true)}>
        <Plus aria-hidden /> Add a character
      </Button>
      <div className="flex flex-col gap-1.5 pt-1">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted">You are</span>
          <Button look="quiet" size="xs" onClick={() => go("library", "personas", "new")}>
            <Plus aria-hidden />
            New persona
          </Button>
        </div>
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
