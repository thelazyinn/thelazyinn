import { Check, Plus, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { go, href } from "../../lib/nav";
import { useSettings } from "../../lib/settings";
import { Button, Choice, Segments, TextInput } from "../../ui/controls";
import { EmptyState, ErrorState, Loading, Portrait } from "../../ui/layout";
import { Sheet, useFeedback } from "../../ui/overlays";
import { matchQuery } from "./triggers";

const DEFAULT = "__default";
const NONE = "__none";

/** Pick who is in a new story, who you are, and how it begins. */
export function NewStorySheet({
  isOpen,
  folderId,
  onClose,
}: {
  isOpen: boolean;
  folderId: string | null;
  onClose: () => void;
}) {
  const showMature = useSettings()?.showMatureContent === true;
  const characters = useQuery("characters.list", isOpen ? undefined : null, ["characters"]);
  const personas = useQuery("personas.list", isOpen ? undefined : null, ["personas"]);
  const { attempt } = useFeedback();
  const [chosen, setChosen] = useState<string[]>([]);
  const [find, setFind] = useState("");
  const [persona, setPersona] = useState(DEFAULT);
  const [start, setStart] = useState<"greeting" | "blank">("greeting");
  const [isBusy, setBusy] = useState(false);

  const shown = useMemo(
    () => matchQuery(characters.data ?? [], find, (character) => character.name),
    [characters.data, find],
  );
  const toggle = (id: string) =>
    setChosen((all) => (all.includes(id) ? all.filter((one) => one !== id) : [...all, id]));

  const create = async () => {
    setBusy(true);
    const done = await attempt(async () => {
      const { id } = await ask("chats.create", {
        characterIds: chosen,
        folderId,
        ...(start === "blank" && { greeting: null }),
        ...(persona !== DEFAULT && { personaId: persona === NONE ? null : persona }),
      });
      go("story", id);
    });
    setBusy(false);
    if (done) {
      setChosen([]);
      setFind("");
      onClose();
    }
  };

  const first = characters.data?.find((character) => character.id === chosen[0]);
  return (
    <Sheet
      isOpen={isOpen}
      onClose={onClose}
      title="New story"
      footer={
        <>
          <Button look="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button
            look="primary"
            isBusy={isBusy}
            disabled={chosen.length === 0}
            onClick={() => void create()}
          >
            Start the story
          </Button>
        </>
      }
    >
      {characters.isLoading && <Loading />}
      {characters.error && (
        <ErrorState error={characters.error} onRetry={() => void characters.reload()} />
      )}
      {characters.data?.length === 0 && (
        <EmptyState
          title="No characters yet"
          text="A story starts with a character. Make or import one in your library."
          action={
            <a
              href={href("library")}
              onClick={onClose}
              className="inline-flex min-h-11 items-center rounded-button bg-primary px-4 text-sm font-medium text-on-primary pointer-fine:min-h-9"
            >
              Go to the library
            </a>
          }
        />
      )}
      {characters.data && characters.data.length > 0 && (
        <div className="flex flex-col gap-5">
          <section aria-label="Characters">
            <h3 className="mb-2 text-label font-medium">
              Who is in the story? Choose one or more.
            </h3>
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
            <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto">
              {shown.map((character) => {
                const order = chosen.indexOf(character.id);
                return (
                  <li key={character.id}>
                    <button
                      type="button"
                      aria-pressed={order >= 0}
                      onClick={() => toggle(character.id)}
                      className="flex min-h-12 w-full items-center gap-3 rounded-control px-2 text-left not-aria-pressed:hover:bg-accent not-aria-pressed:active:bg-accent aria-pressed:bg-primary/12"
                    >
                      <Portrait
                        className="w-7.5"
                        letterClassName="text-xs"
                        name={character.name}
                        hash={character.avatarHash}
                        isBlurred={character.isNsfw && !showMature}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{character.name}</span>
                        {character.summary && (showMature || !character.isNsfw) && (
                          <span className="block truncate text-xs text-muted">
                            {character.summary}
                          </span>
                        )}
                      </span>
                      {order >= 0 && (
                        <span className="flex items-center gap-1 text-xs text-primary">
                          <Check className="size-4" aria-hidden />
                          {chosen.length > 1 ? order + 1 : "Chosen"}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
              {shown.length === 0 && (
                <li className="px-2 py-3 text-sm text-muted">No character by that name.</li>
              )}
            </ul>
          </section>
          <section>
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="text-label font-medium">Who are you?</h3>
              <Button
                look="quiet"
                size="xs"
                onClick={() => {
                  onClose();
                  go("library", "personas", "new");
                }}
              >
                <Plus aria-hidden />
                New persona
              </Button>
            </div>
            <Choice
              label="Persona"
              value={persona}
              onChange={setPersona}
              options={[
                { value: DEFAULT, label: "My usual persona" },
                { value: NONE, label: "Nobody in particular" },
                ...(personas.data ?? []).map((one) => ({ value: one.id, label: one.name })),
              ]}
            />
          </section>
          <section>
            <h3 className="mb-2 text-label font-medium">How does it begin?</h3>
            <Segments
              label="How the story begins"
              value={start}
              onChange={(value) => setStart(value === "blank" ? "blank" : "greeting")}
              options={[
                { value: "greeting", label: first ? `${first.name} greets you` : "A greeting" },
                { value: "blank", label: "Empty page" },
              ]}
            />
            {start === "greeting" && (
              <p className="mt-2 text-sm text-muted">
                If the character has several greetings, swipe the first message to choose one.
              </p>
            )}
          </section>
        </div>
      )}
    </Sheet>
  );
}
