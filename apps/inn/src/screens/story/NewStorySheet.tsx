import { Check, PenLine, Plus, Search, Upload } from "lucide-react";
import { useMemo, useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { go } from "../../lib/nav";
import { useSettings } from "../../lib/settings";
import { Button, Choice, Segments, TextInput } from "../../ui/controls";
import { ONE_NAME } from "../../ui/ListRow";
import { ErrorState, Portrait } from "../../ui/layout";
import { CancelButton, Sheet, useFeedback } from "../../ui/overlays";
import { useImporter } from "../library/Importer";
import { PersonaSheet } from "../library/PersonaSheet";
import { StarterList, type StoryOptions } from "./StarterList";
import { STARTERS } from "./starters";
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
  const isReady = !characters.isLoading && !personas.isLoading;
  const { attempt } = useFeedback();
  const [chosen, setChosen] = useState<string[]>([]);
  const [find, setFind] = useState("");
  const [persona, setPersona] = useState(DEFAULT);
  const [start, setStart] = useState<"greeting" | "blank">("greeting");
  const [isBusy, setBusy] = useState(false);
  const [isNewPersona, setNewPersona] = useState(false);
  const importer = useImporter((items) => {
    const ids = items.flatMap((item) => (item.kind === "characters" ? [item.id] : []));
    setChosen((all) => [...new Set([...all, ...ids])]);
  });

  const shown = useMemo(
    () => matchQuery(characters.data ?? [], find, (character) => character.name),
    [characters.data, find],
  );
  const toggle = (id: string) =>
    setChosen((all) => (all.includes(id) ? all.filter((one) => one !== id) : [...all, id]));

  const options: StoryOptions = {
    folderId,
    ...(start === "blank" && { greeting: null }),
    ...(persona !== DEFAULT && { personaId: persona === NONE ? null : persona }),
  };
  const create = async () => {
    setBusy(true);
    const done = await attempt(async () => {
      const { id } = await ask("chats.create", {
        characterIds: chosen,
        ...options,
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

  const starters = STARTERS.filter(
    ({ character }) => !characters.data?.some(({ name }) => name === character.name),
  );
  const first = characters.data?.find((character) => character.id === chosen[0]);
  const others = (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" isBusy={importer.isBusy} onClick={() => void importer.pick()}>
        {!importer.isBusy && <Upload aria-hidden />}
        Import a character
      </Button>
      <Button
        size="sm"
        onClick={() => {
          onClose();
          go("library", "characters", "new");
        }}
      >
        <PenLine aria-hidden />
        Make a new one
      </Button>
    </div>
  );

  return (
    <Sheet
      isOpen={isOpen && isReady}
      onClose={onClose}
      title="New story"
      footer={
        <>
          <CancelButton />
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
      {characters.error && (
        <ErrorState error={characters.error} onRetry={() => void characters.reload()} />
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
                        <span
                          className={`block text-sm font-medium ${ONE_NAME}`}
                          title={character.name}
                        >
                          {character.name}
                        </span>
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
            <div className="mt-3">{others}</div>
          </section>
          <section>
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="text-label font-medium">Who are you?</h3>
              <Button look="quiet" size="xs" onClick={() => setNewPersona(true)}>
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
                If the character has several greetings, the arrows under the first message switch
                between them.
              </p>
            )}
          </section>
        </div>
      )}
      {characters.data && characters.data.length <= STARTERS.length && starters.length > 0 && (
        <section className="mt-5 first:mt-0">
          <h3 className="mb-2 text-label font-medium">Or begin with someone from the inn</h3>
          <StarterList starters={starters} options={options} onStarted={onClose} />
        </section>
      )}
      {characters.data?.length === 0 && <div className="mt-4 first:mt-0">{others}</div>}
      <PersonaSheet
        isOpen={isNewPersona}
        onClose={() => setNewPersona(false)}
        onMade={(id) => {
          setPersona(id);
          setNewPersona(false);
        }}
      />
      {importer.dialogs}
    </Sheet>
  );
}
