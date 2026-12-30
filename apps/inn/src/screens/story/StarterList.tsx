import { useRef, useState } from "react";
import { ask } from "../../lib/engine";
import { go } from "../../lib/nav";
import { cx } from "../../ui/controls";
import { useFeedback } from "../../ui/overlays";
import { STARTERS, type Starter } from "./starters";

/** What was chosen for the story beside who is in it. */
export type StoryOptions = {
  folderId?: string | null;
  personaId?: string | null;
  /** Null starts with an empty page. */
  greeting?: null;
};

async function begin(starter: Starter, options: StoryOptions): Promise<string> {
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
  return (await ask("chats.create", { characterIds: [characterId], ...options })).id;
}

/** The people who come with the app. Choosing one begins a story with them. */
export function StarterList({
  starters = STARTERS,
  options = {},
  onStarted,
}: {
  starters?: readonly Starter[];
  options?: StoryOptions;
  onStarted?: () => void;
}) {
  const { attempt } = useFeedback();
  const isStarting = useRef(false);
  const [chosen, setChosen] = useState<string>();

  const start = async (starter: Starter) => {
    if (isStarting.current) return;
    isStarting.current = true;
    setChosen(starter.key);
    const isDone = await attempt(async () => go("story", await begin(starter, options)));
    isStarting.current = false;
    setChosen(undefined);
    if (isDone) onStarted?.();
  };

  return (
    <ul className="flex flex-col gap-2">
      {starters.map((starter) => (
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
  );
}
