import { useState } from "react";
import { useQuery } from "../../lib/engine";
import { Button } from "../../ui/controls";
import { Drawing } from "../../ui/drawings";
import { NewStorySheet } from "./NewStorySheet";
import { StarterList } from "./StarterList";

/** True once it is known that there is no story at all, archived ones included. */
export function useHasNoStory(): boolean {
  const open = useQuery("chats.list", { archived: false, limit: 1 }, ["chats"]);
  const archived = useQuery("chats.list", { archived: true, limit: 1 }, ["chats"]);
  return open.data?.chats.length === 0 && archived.data?.chats.length === 0;
}

/** Fills the empty Stories page: someone to talk to, one tap away. */
export function FirstStory() {
  const [isNew, setNew] = useState(false);
  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-4 px-2 py-6">
      <div className="flex flex-col items-center text-center">
        <Drawing name="hearth" size="first" className="mb-2" />
        <h2 className="font-reading text-xl font-semibold tracking-tight">
          Meet someone at the inn
        </h2>
        <p className="mt-1 text-sm text-muted text-pretty">
          Pick who you'd like to talk to, and your first story begins. An AI writes their replies,
          and it can make things up.
        </p>
      </div>
      <div data-tour="starters" className="rounded-card">
        <StarterList />
      </div>
      <Button look="quiet" size="sm" className="self-center" onClick={() => setNew(true)}>
        Start with someone else
      </Button>
      <NewStorySheet isOpen={isNew} folderId={null} onClose={() => setNew(false)} />
    </div>
  );
}
