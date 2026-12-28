import { ChevronRight, Download, MoreHorizontal, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { go } from "../../lib/nav";
import { Button, Field, IconButton, TextArea, TextInput, Toggle } from "../../ui/controls";
import { ErrorState, Loading, Page, Section } from "../../ui/layout";
import { Menu, useFeedback } from "../../ui/overlays";
import { SearchBox, useExport } from "./common";
import { useDraft } from "./draft";
import { EntryEditor } from "./EntryEditor";
import { storiesUsing } from "./logic";
import {
  emptyEntry,
  emptyLorebook,
  filterEntries,
  formToLorebook,
  type LorebookForm,
  lorebookToForm,
} from "./lorebookLogic";

const back = () => go("library", "lorebooks");

export function LorebookEditor({ id }: { id?: string }) {
  const book = useQuery("lorebooks.get", id ? { id } : null, ["lorebooks"]);
  if (book.error) {
    return (
      <Page title="Lorebook" onBack={back}>
        <ErrorState error={book.error} onRetry={book.reload} />
      </Page>
    );
  }
  if (id && !book.data) {
    return (
      <Page title="Lorebook" onBack={back}>
        <Loading />
      </Page>
    );
  }
  return <Editor id={id} initial={book.data ? lorebookToForm(book.data) : emptyLorebook()} />;
}

function Editor({ id, initial }: { id?: string; initial: LorebookForm }) {
  const { form, setForm, isDirty, finish } = useDraft(`lorebooks/${id ?? "new"}`, initial);
  const { attempt, confirm } = useFeedback();
  const exportItem = useExport();
  const [isSaving, setIsSaving] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const change = (changes: Partial<LorebookForm>) => setForm((all) => ({ ...all, ...changes }));

  const save = async () => {
    if (!form.name.trim()) {
      setShowErrors(true);
      return;
    }
    setIsSaving(true);
    let savedId = id ?? "";
    const done = await attempt(async () => {
      savedId = (await ask("lorebooks.save", formToLorebook(form, id))).id;
      await ask("lorebooks.setLinks", {
        id: savedId,
        chatIds: form.chatIds,
        characterIds: form.characterIds,
      });
    });
    setIsSaving(false);
    if (!done) return;
    finish();
    back();
  };

  const remove = async () => {
    if (!id) return;
    const stories = await ask("library.usedBy", { kind: "lorebooks", id }).catch(() => 0);
    const yes = await confirm({
      title: `Delete ${initial.name}?`,
      text: `${stories > 0 ? `${storiesUsing(stories, "lorebook")} ` : ""}Its ${initial.entries.length} entries go with it. This can't be undone.`,
      yes: "Delete",
      isShared: true,
      isDanger: true,
    });
    if (!yes) return;
    finish();
    if (await attempt(() => ask("lorebooks.delete", { id }))) back();
  };

  const removeEntry = async (uid: string, name: string) => {
    const yes = await confirm({
      title: `Delete ${name || "this entry"}?`,
      text: "It is removed when you save.",
      yes: "Delete",
      isDanger: true,
    });
    if (yes) change({ entries: form.entries.filter((entry) => entry.uid !== uid) });
  };

  const add = () => {
    const entry = emptyEntry();
    change({ entries: [entry, ...form.entries] });
    setQuery("");
    setOpen((all) => new Set(all).add(entry.uid));
  };

  const shown = filterEntries(form.entries, query);
  return (
    <Page
      title={id ? `Edit ${initial.name}` : "New lorebook"}
      onBack={back}
      isWide
      actions={
        <>
          <Button look="primary" onClick={save} isBusy={isSaving} disabled={!isDirty && !!id}>
            Save
          </Button>
          {id && (
            <Menu
              items={[
                {
                  label: "Export",
                  icon: <Download />,
                  onSelect: () => void exportItem("lorebooks", id),
                },
                "line",
                {
                  label: "Delete",
                  icon: <Trash2 />,
                  isDanger: true,
                  onSelect: () => void remove(),
                },
              ]}
            >
              <IconButton label="More">
                <MoreHorizontal />
              </IconButton>
            </Menu>
          )}
        </>
      }
    >
      <p className="mb-4 px-1 text-label leading-snug text-muted">
        The AI gets an entry when the story mentions one of its words. You can turn lorebooks off
        for all stories under your list of lorebooks, or for one story in its details.
      </p>
      <Section title="The lorebook">
        <Field
          label="Name"
          error={showErrors && !form.name.trim() ? "A lorebook needs a name." : undefined}
        >
          {(fieldId) => (
            <TextInput
              id={fieldId}
              value={form.name}
              onChange={(event) => change({ name: event.target.value })}
            />
          )}
        </Field>
        <Field label="Description">
          {(fieldId) => (
            <TextArea
              id={fieldId}
              rows={2}
              value={form.description}
              onChange={(event) => change({ description: event.target.value })}
            />
          )}
        </Field>
        <Toggle
          label="On"
          checked={form.isEnabled}
          onChange={(isEnabled) => change({ isEnabled })}
        />
      </Section>
      <Where form={form} change={change} />
      <Section title="How it looks for keywords">
        <Field
          label="Messages to look through"
          help="How many recent messages are checked for keywords. Empty uses the usual amount."
        >
          {(fieldId) => (
            <NumberInput
              id={fieldId}
              value={form.scanDepth}
              onChange={(scanDepth) => change({ scanDepth })}
            />
          )}
        </Field>
        <Field
          label="Size limit"
          help="The most this lorebook may add at once, counted in small pieces of text (about three quarters of a word each). Empty uses the usual limit."
        >
          {(fieldId) => (
            <NumberInput
              id={fieldId}
              value={form.tokenBudget}
              onChange={(tokenBudget) => change({ tokenBudget })}
            />
          )}
        </Field>
      </Section>
      <div className="mb-2 flex items-center gap-2">
        <h2 className="flex-1 px-1 text-label font-semibold text-text">
          Entries ({form.entries.length})
        </h2>
        <Button onClick={add}>
          <Plus className="size-4" aria-hidden />
          Add an entry
        </Button>
      </div>
      {form.entries.length > 0 && (
        <div className="mb-3 flex">
          <SearchBox value={query} onChange={setQuery} label="Search entries" />
        </div>
      )}
      {form.entries.length === 0 && (
        <p className="rounded-card border border-dashed border-line px-4 py-8 text-center text-sm text-muted">
          No entries yet. Each entry is some text and the keywords that bring it into a story.
        </p>
      )}
      {form.entries.length > 0 && shown.length === 0 && (
        <p className="py-6 text-center text-sm text-muted">No entries match.</p>
      )}
      <ul className="flex flex-col gap-2">
        {shown.map((entry) => {
          const isOpen = open.has(entry.uid);
          return (
            <li
              key={entry.uid}
              className="rounded-panel border border-line bg-card shadow-[var(--shadow-card)]"
            >
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() =>
                  setOpen((all) => {
                    const next = new Set(all);
                    if (!next.delete(entry.uid)) next.add(entry.uid);
                    return next;
                  })
                }
                className="flex min-h-14 w-full items-center gap-2 px-4 py-2 text-left"
              >
                <ChevronRight
                  className={`size-4 shrink-0 text-muted transition ${isOpen ? "rotate-90" : ""}`}
                  aria-hidden
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {entry.name || "Untitled entry"}
                  </span>
                  <span className="block truncate text-xs text-muted">
                    {entry.isAlways ? "Always on" : entry.keys.join(", ") || "No keywords"}
                  </span>
                </span>
                {!entry.isEnabled && <span className="text-xs text-muted">Off</span>}
              </button>
              {isOpen && (
                <EntryEditor
                  entry={entry}
                  onChange={(changes) =>
                    change({
                      entries: form.entries.map((one) =>
                        one.uid === entry.uid ? { ...one, ...changes } : one,
                      ),
                    })
                  }
                  onRemove={() => void removeEntry(entry.uid, entry.name)}
                />
              )}
            </li>
          );
        })}
      </ul>
    </Page>
  );
}

function NumberInput({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <input
      id={id}
      type="number"
      min={1}
      inputMode="numeric"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="h-11 w-32 rounded-control border border-line bg-bg px-3 text-base pointer-fine:h-8 pointer-fine:text-label touch:h-12 touch:border-transparent touch:bg-fill"
    />
  );
}

function Where({
  form,
  change,
}: {
  form: LorebookForm;
  change: (changes: Partial<LorebookForm>) => void;
}) {
  const characters = useQuery("characters.list", undefined, ["characters"]);
  const stories = useQuery("chats.list", {}, ["chats"]);
  const toggle = (list: string[], id: string, on: boolean) =>
    on ? [...list, id] : list.filter((other) => other !== id);
  return (
    <Section title="Where it is used">
      <Toggle
        label="Used everywhere"
        help="In every story."
        checked={form.isGlobal}
        onChange={(isGlobal) => change({ isGlobal })}
      />
      {!form.isGlobal && (
        <>
          <Picker
            title="With these characters"
            empty="You have no characters yet."
            error={characters.error}
            items={characters.data?.map((one) => ({ id: one.id, name: one.name }))}
            chosen={form.characterIds}
            onToggle={(id, on) => change({ characterIds: toggle(form.characterIds, id, on) })}
          />
          <Picker
            title="In these stories"
            empty="You have no stories yet."
            error={stories.error}
            items={stories.data?.chats.map((one) => ({ id: one.id, name: one.title }))}
            chosen={form.chatIds}
            onToggle={(id, on) => change({ chatIds: toggle(form.chatIds, id, on) })}
          />
        </>
      )}
    </Section>
  );
}

function Picker({
  title,
  empty,
  error,
  items,
  chosen,
  onToggle,
}: {
  title: string;
  empty: string;
  error: unknown;
  items: { id: string; name: string }[] | undefined;
  chosen: string[];
  onToggle: (id: string, on: boolean) => void;
}) {
  return (
    <details className="rounded-control border border-line">
      <summary className="min-h-11 cursor-pointer px-3 py-2.5 text-sm font-medium">
        {title}
        {chosen.length > 0 && <span className="text-muted"> ({chosen.length})</span>}
      </summary>
      <div className="flex max-h-72 flex-col overflow-y-auto px-3 pb-2">
        {error ? (
          <ErrorState error={error} />
        ) : !items ? (
          <Loading />
        ) : items.length === 0 ? (
          <p className="py-2 text-label leading-snug text-muted">{empty}</p>
        ) : (
          items.map((item) => (
            <Toggle
              key={item.id}
              label={item.name}
              checked={chosen.includes(item.id)}
              onChange={(on) => onToggle(item.id, on)}
            />
          ))
        )}
      </div>
    </details>
  );
}
