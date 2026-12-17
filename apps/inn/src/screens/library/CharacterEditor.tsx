import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { ask, usePicture, useQuery } from "../../lib/engine";
import { go } from "../../lib/nav";
import { useSettings } from "../../lib/settings";
import { Button, Field, IconButton, TextArea, TextInput, Toggle } from "../../ui/controls";
import { ErrorState, Loading, Page, Section } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import { DraftLooks, MakePortrait } from "../pictures/PortraitTools";
import { ChipInput } from "./ChipInput";
import { PictureField } from "./common";
import { useDraft } from "./draft";
import {
  type CharacterForm,
  characterToForm,
  emptyCharacter,
  formToCharacter,
  MAX_LOOKS,
  move,
} from "./logic";
import { type PendingCharacter, takePending } from "./pendingCharacter";

type Draft = { character: CharacterForm; bookIds: string[] };

/** Loads what the editor needs, then shows it. `id` is missing when making a new character. */
export function CharacterEditor({ id }: { id?: string }) {
  const [pending] = useState(() => (id ? undefined : takePending()));
  const character = useQuery("characters.get", id ? { id } : null, ["characters"]);
  const books = useQuery("lorebooks.list", undefined, ["lorebooks"]);
  const [linked, setLinked] = useState<string[] | Error>();

  useEffect(() => {
    if (!id) {
      setLinked([]);
      return;
    }
    if (!books.data) return;
    let wanted = true;
    Promise.all(books.data.map((book) => ask("lorebooks.get", { id: book.id }))).then(
      (all) =>
        wanted &&
        setLinked(all.filter((book) => book.characterIds.includes(id)).map((book) => book.id)),
      (error) => wanted && setLinked(error instanceof Error ? error : new Error(String(error))),
    );
    return () => {
      wanted = false;
    };
  }, [id, books.data]);

  const back = () => (id ? go("library", "characters", id) : go("library", "characters"));
  const failed = character.error ?? books.error ?? (linked instanceof Error ? linked : undefined);
  if (failed) {
    return (
      <Page title="Character" onBack={back}>
        <ErrorState error={failed} onRetry={() => void character.reload()} />
      </Page>
    );
  }
  if ((id && !character.data) || !books.data || !linked) {
    return (
      <Page title="Character" onBack={back}>
        <Loading />
      </Page>
    );
  }
  return (
    <Editor
      id={id}
      avatarHash={character.data?.avatarHash ?? null}
      initial={{
        character: character.data ? characterToForm(character.data) : emptyCharacter(),
        bookIds: linked as string[],
      }}
      pending={pending}
      books={books.data}
      back={back}
    />
  );
}

function Editor({
  id,
  avatarHash,
  initial,
  pending,
  books,
  back,
}: {
  id?: string;
  avatarHash: string | null;
  initial: Draft;
  pending?: PendingCharacter;
  books: { id: string; name: string }[];
  back: () => void;
}) {
  const {
    form: draft,
    setForm,
    isDirty,
    finish,
  } = useDraft(
    `characters/${id ?? "new"}`,
    initial,
    pending ? { character: pending.form, bookIds: initial.bookIds } : undefined,
  );
  const { attempt } = useFeedback();
  const [isSaving, setIsSaving] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const form = draft.character;
  const change = (changes: Partial<CharacterForm>) =>
    setForm((all) => ({ ...all, character: { ...all.character, ...changes } }));

  const save = async () => {
    if (!form.name.trim()) {
      setShowErrors(true);
      return;
    }
    setIsSaving(true);
    const savedId = { current: id ?? "" };
    const done = await attempt(async () => {
      savedId.current = (await ask("characters.save", formToCharacter(form, id))).id;
      for (const book of books) {
        const wasLinked = initial.bookIds.includes(book.id);
        if (wasLinked === draft.bookIds.includes(book.id)) continue;
        const { characterIds } = await ask("lorebooks.get", { id: book.id });
        await ask("lorebooks.setLinks", {
          id: book.id,
          characterIds: wasLinked
            ? characterIds.filter((other) => other !== savedId.current)
            : [...characterIds, savedId.current],
        });
      }
    });
    setIsSaving(false);
    if (!done) return;
    finish();
    go("library", "characters", savedId.current);
  };

  const setGreeting = (index: number, text: string) =>
    change({ greetings: form.greetings.map((old, at) => (at === index ? text : old)) });

  return (
    <Page
      title={id ? `Edit ${initial.character.name}` : "New character"}
      onBack={back}
      actions={
        <Button look="primary" onClick={save} isBusy={isSaving} disabled={!isDirty && !!id}>
          Save
        </Button>
      }
    >
      <p className="mb-4 px-1 text-[13px] leading-snug text-muted">
        Write {"{{char}}"} for this character’s name and {"{{user}}"} for the player’s name. The app
        fills them in.
      </p>
      <Section title="Who they are">
        <PictureField
          label="Picture"
          name={form.name}
          savedHash={avatarHash}
          picture={form.picture}
          onChange={(picture) => change({ picture })}
          shape="portrait"
        />
        {pending && pending.pictures.length > 0 && (
          <PendingPictures
            pictures={pending.pictures}
            setting={pending.setting}
            form={form}
            onPick={(picture) => change({ picture })}
          />
        )}
        {id && <MakePortrait characterId={id} />}
        <Field
          label="Name"
          error={showErrors && !form.name.trim() ? "A character needs a name." : undefined}
        >
          {(fieldId) => (
            <TextInput
              id={fieldId}
              value={form.name}
              onChange={(event) => change({ name: event.target.value })}
            />
          )}
        </Field>
        <Field
          label="Nickname"
          help="A shorter name used in stories in place of {{char}}. Optional."
        >
          {(fieldId) => (
            <TextInput
              id={fieldId}
              value={form.nickname}
              onChange={(event) => change({ nickname: event.target.value })}
            />
          )}
        </Field>
        <Field label="Tags" help="Words to find them by, such as fantasy or cozy.">
          {(fieldId) => (
            <ChipInput
              id={fieldId}
              label="Tags"
              value={form.tags}
              onChange={(tags) => change({ tags })}
              placeholder="Type a tag and press Enter"
            />
          )}
        </Field>
      </Section>
      <Section title="About them">
        <TextField
          label="Description"
          help="Looks, history, anything the AI should know."
          value={form.description}
          onChange={(description) => change({ description })}
          rows={6}
        />
        <TextField
          label="Looks"
          help="How they look, for pictures: hair, eyes, build, clothes. Optional."
          value={form.looks}
          onChange={(looks) => change({ looks })}
          maxLength={MAX_LOOKS}
          action={
            <DraftLooks
              name={form.name}
              description={form.description}
              onDrafted={(looks) => change({ looks })}
            />
          }
        />
        <TextField
          label="Personality"
          value={form.personality}
          onChange={(personality) => change({ personality })}
        />
        <TextField
          label="Scenario"
          help="Where and when the story starts."
          value={form.scenario}
          onChange={(scenario) => change({ scenario })}
        />
        <TextField
          label="Example dialogue"
          help="A few lines showing how they speak."
          value={form.exampleDialogue}
          onChange={(exampleDialogue) => change({ exampleDialogue })}
          rows={6}
        />
      </Section>
      <Section
        title="Greetings"
        help="A story starts with the first greeting. The others can be chosen in the story."
      >
        {form.greetings.map((text, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: greetings have no id and can repeat
          <div key={index} className="flex flex-col gap-1.5">
            <TextArea
              aria-label={`Greeting ${index + 1}`}
              value={text}
              rows={5}
              onChange={(event) => setGreeting(index, event.target.value)}
            />
            <div className="flex justify-end">
              <IconButton
                label={`Move greeting ${index + 1} up`}
                disabled={index === 0}
                onClick={() => change({ greetings: move(form.greetings, index, index - 1) })}
              >
                <ArrowUp />
              </IconButton>
              <IconButton
                label={`Move greeting ${index + 1} down`}
                disabled={index === form.greetings.length - 1}
                onClick={() => change({ greetings: move(form.greetings, index, index + 1) })}
              >
                <ArrowDown />
              </IconButton>
              <IconButton
                label={`Remove greeting ${index + 1}`}
                disabled={form.greetings.length === 1}
                onClick={() =>
                  change({ greetings: form.greetings.filter((_, at) => at !== index) })
                }
              >
                <Trash2 />
              </IconButton>
            </div>
          </div>
        ))}
        <Button onClick={() => change({ greetings: [...form.greetings, ""] })}>
          <Plus className="size-4" aria-hidden />
          Add a greeting
        </Button>
      </Section>
      <Section
        title="Lorebooks"
        help="Notes about the world that join the story when they come up. They apply to every story with this character."
      >
        {books.length === 0 ? (
          <p className="text-[13px] leading-snug text-muted">
            You have no lorebooks yet. Make one in the Library.
          </p>
        ) : (
          books.map((book) => (
            <Toggle
              key={book.id}
              label={book.name}
              checked={draft.bookIds.includes(book.id)}
              onChange={(on) =>
                setForm((all) => ({
                  ...all,
                  bookIds: on
                    ? [...all.bookIds, book.id]
                    : all.bookIds.filter((other) => other !== book.id),
                }))
              }
            />
          ))
        )}
      </Section>
      <details className="mb-6 rounded-2xl border border-line bg-card shadow-[var(--shadow-card)]">
        <summary className="min-h-12 cursor-pointer px-4 py-3 text-sm font-semibold">
          Advanced
        </summary>
        <div className="flex flex-col gap-4 px-4 pb-4">
          <TextField
            label="Instructions for the AI"
            help="Added to the story's instructions whenever this character speaks."
            value={form.systemPrompt}
            onChange={(systemPrompt) => change({ systemPrompt })}
          />
          <TextField
            label="Reminder after each message"
            help="Sent after the story so far, so the AI keeps it in mind."
            value={form.postHistoryInstructions}
            onChange={(postHistoryInstructions) => change({ postHistoryInstructions })}
          />
          <TextField
            label="Notes from the creator"
            help="For people reading the card. Not sent to the AI."
            value={form.creatorNotes}
            onChange={(creatorNotes) => change({ creatorNotes })}
          />
        </div>
      </details>
    </Page>
  );
}

function PendingPictures({
  pictures,
  setting,
  form,
  onPick,
}: {
  pictures: readonly string[];
  setting: string;
  form: CharacterForm;
  onPick: (picture: Blob) => void;
}) {
  const settings = useSettings();
  const { attempt } = useFeedback();
  const [isPainting, setIsPainting] = useState(false);

  const pick = (hash: string) =>
    attempt(async () => {
      onPick(await ask("files.get", { hash }));
    });

  const paint = async () => {
    setIsPainting(true);
    await attempt(async () => {
      const { hash } = await ask("pictures.paintCharacter", {
        name: form.name,
        description: form.description,
        looks: form.looks,
        scenario: setting,
        references: [...pictures],
      });
      onPick(await ask("files.get", { hash }));
    });
    setIsPainting(false);
  };

  return (
    <div className="flex flex-col gap-2">
      <p className="text-[13px] font-medium text-text">Use one of your pictures</p>
      <div className="flex flex-wrap items-center gap-2">
        {pictures.map((hash) => (
          <PendingThumb
            key={hash}
            hash={hash}
            disabled={isPainting}
            onClick={() => void pick(hash)}
          />
        ))}
        {settings?.picturePainter != null && (
          <Button size="sm" isBusy={isPainting} onClick={() => void paint()}>
            Paint one from them
          </Button>
        )}
      </div>
    </div>
  );
}

function PendingThumb({
  hash,
  disabled,
  onClick,
}: {
  hash: string;
  disabled: boolean;
  onClick: () => void;
}) {
  const url = usePicture(hash);
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-label="Use this picture"
      className="size-16 shrink-0 overflow-hidden rounded-xl border border-line bg-accent transition-[border-color,opacity] duration-150 hover:border-primary disabled:cursor-not-allowed disabled:opacity-40"
    >
      {url && <img src={url} alt="" className="size-full object-cover object-top" />}
    </button>
  );
}

function TextField({
  label,
  help,
  value,
  onChange,
  rows = 4,
  maxLength,
  action,
}: {
  label: string;
  help?: string;
  value: string;
  onChange: (value: string) => void;
  rows?: number;
  maxLength?: number;
  action?: ReactNode;
}) {
  return (
    <Field label={label} help={help}>
      {(fieldId) => (
        <>
          <TextArea
            id={fieldId}
            value={value}
            rows={rows}
            maxLength={maxLength}
            onChange={(event) => onChange(event.target.value)}
          />
          {action}
        </>
      )}
    </Field>
  );
}
