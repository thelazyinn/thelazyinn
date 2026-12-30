import { Search } from "lucide-react";
import { useMemo, useState } from "react";
import { useQuery } from "../../lib/engine";
import { href } from "../../lib/nav";
import { useSettings } from "../../lib/settings";
import { TextInput } from "../../ui/controls";
import { ONE_NAME } from "../../ui/ListRow";
import { EmptyState, ErrorState, Portrait } from "../../ui/layout";
import { Sheet } from "../../ui/overlays";
import { matchQuery } from "./triggers";

/** Pick one character from the library. */
export function CharacterPicker({
  isOpen,
  title,
  description,
  hidden = [],
  onPick,
  onClose,
}: {
  isOpen: boolean;
  title: string;
  description?: string;
  /** Characters not to offer, such as those already in the story. */
  hidden?: string[];
  onPick: (characterId: string) => void;
  onClose: () => void;
}) {
  const showMature = useSettings()?.showMatureContent === true;
  const characters = useQuery("characters.list", isOpen ? undefined : null, ["characters"]);
  const [find, setFind] = useState("");
  const shown = useMemo(
    () =>
      matchQuery(
        (characters.data ?? []).filter((character) => !hidden.includes(character.id)),
        find,
        (character) => character.name,
      ),
    [characters.data, find, hidden],
  );
  return (
    <Sheet
      isOpen={isOpen && !characters.isLoading}
      onClose={onClose}
      title={title}
      description={description}
    >
      {characters.error && (
        <ErrorState error={characters.error} onRetry={() => void characters.reload()} />
      )}
      {characters.data && characters.data.length === 0 && (
        <EmptyState
          drawing="shelf"
          title="No characters yet"
          text="Make or import one in your library first."
          action={
            <a href={href("library")} onClick={onClose} className="text-primary underline">
              Go to the library
            </a>
          }
        />
      )}
      {characters.data && characters.data.length > 0 && (
        <>
          <div className="relative mb-2">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted touch:left-4 touch:size-4.5"
              aria-hidden
            />
            <TextInput
              aria-label="Search characters"
              placeholder="Search characters"
              className="pl-9 touch:pl-11"
              value={find}
              onChange={(event) => setFind(event.target.value)}
            />
          </div>
          <ul className="flex flex-col gap-1">
            {shown.map((character) => (
              <li key={character.id}>
                <button
                  type="button"
                  onClick={() => onPick(character.id)}
                  className="flex min-h-12 w-full items-center gap-3 rounded-control px-2 text-left hover:bg-accent"
                >
                  <Portrait
                    className="w-7.5"
                    letterClassName="text-xs"
                    name={character.name}
                    hash={character.avatarHash}
                    isBlurred={character.isNsfw && !showMature}
                  />
                  <span
                    className={`min-w-0 flex-1 text-sm font-medium ${ONE_NAME}`}
                    title={character.name}
                  >
                    {character.name}
                  </span>
                </button>
              </li>
            ))}
            {shown.length === 0 && (
              <li className="px-2 py-3 text-sm text-muted">No other character to choose from.</li>
            )}
          </ul>
        </>
      )}
    </Sheet>
  );
}
