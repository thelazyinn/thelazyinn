import { useRef, useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { go } from "../../lib/nav";
import { Button, cx } from "../../ui/controls";
import { useFeedback } from "../../ui/overlays";
import { NewStorySheet } from "./NewStorySheet";
import { STARTERS, type Starter } from "./starters";

/** True once it is known that there is no story at all, archived ones included. */
export function useHasNoStory(): boolean {
  const open = useQuery("chats.list", { archived: false, limit: 1 }, ["chats"]);
  const archived = useQuery("chats.list", { archived: true, limit: 1 }, ["chats"]);
  return open.data?.chats.length === 0 && archived.data?.chats.length === 0;
}

async function begin(starter: Starter): Promise<string> {
  const mine = (await ask("characters.list")).find(
    ({ name, tags }) => name === starter.character.name && tags.includes("starter"),
  );
  let characterId = mine?.id;
  if (!characterId) {
    const response = await fetch(starter.avatarUrl);
    if (!response.ok) throw new Error(`The portrait of ${starter.character.name} didn't load.`);
    const made = await ask("characters.save", {
      ...starter.character,
      isOptimized: true,
      avatar: await response.blob(),
    });
    characterId = made.id;
  }
  return (await ask("chats.create", { characterIds: [characterId] })).id;
}

/** Fills the empty Stories page: someone to talk to, one tap away. */
export function FirstStory() {
  const { attempt } = useFeedback();
  const isStarting = useRef(false);
  const [chosen, setChosen] = useState<string>();
  const [isNew, setNew] = useState(false);

  const start = async (starter: Starter) => {
    if (isStarting.current) return;
    isStarting.current = true;
    setChosen(starter.key);
    await attempt(async () => go("story", await begin(starter)));
    isStarting.current = false;
    setChosen(undefined);
  };

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-4 px-2 py-6">
      <div className="text-center">
        <h2 className="text-base font-semibold tracking-tight">Meet someone at the inn</h2>
        <p className="mt-1 text-sm text-muted text-pretty">
          Pick who you'd like to talk to, and your first story begins.
        </p>
      </div>
      <ul data-tour="starters" className="flex flex-col gap-2 rounded-card">
        {STARTERS.map((starter) => (
          <li key={starter.key}>
            <button
              type="button"
              disabled={chosen !== undefined}
              onClick={() => void start(starter)}
              className={cx(
                "flex w-full items-center gap-3 rounded-card border border-hairline bg-card p-2 pr-3 text-left transition-[background-color,opacity,scale] hover:bg-accent/55 active:scale-[0.98]",
                chosen !== undefined && chosen !== starter.key && "opacity-40",
              )}
            >
              <span className="relative aspect-2/3 w-11 shrink-0 overflow-hidden rounded-part border border-hairline bg-accent">
                <img src={starter.avatarUrl} alt="" className="size-full object-cover object-top" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">{starter.character.name}</span>
                <span className="mt-0.5 block text-xs text-muted">{starter.tagline}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <Button look="quiet" size="sm" className="self-center" onClick={() => setNew(true)}>
        Start with someone else
      </Button>
      <NewStorySheet isOpen={isNew} folderId={null} onClose={() => setNew(false)} />
    </div>
  );
}
