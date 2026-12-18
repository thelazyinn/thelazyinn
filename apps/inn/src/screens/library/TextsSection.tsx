import { Copy, MoreHorizontal, NotebookPen, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { go, href } from "../../lib/nav";
import { Button, Field, IconButton, TextArea, TextInput } from "../../ui/controls";
import { EmptyState, ErrorState, Loading, Page, Section } from "../../ui/layout";
import { Menu, useFeedback } from "../../ui/overlays";
import { SearchBox } from "./common";
import { useDraft } from "./draft";
import { Frame, type Route } from "./Frame";
import { copyName, matchesQuery } from "./logic";

const back = () => go("library", "texts");

export function TextsSection({ id }: Route) {
  if (id) return <TextPage id={id} />;
  return <TextList />;
}

function TextList() {
  const { data, error, isLoading, reload } = useQuery("savedTexts.list", undefined, ["savedTexts"]);
  const [query, setQuery] = useState("");
  const create = (
    <Button look="primary" onClick={() => go("library", "texts", "new")}>
      <Plus className="size-4" aria-hidden />
      New
    </Button>
  );
  let body = null;
  if (error) body = <ErrorState error={error} onRetry={reload} />;
  else if (isLoading || !data) body = <Loading />;
  else if (data.length === 0) {
    body = (
      <EmptyState
        icon={<NotebookPen />}
        title="No saved texts yet"
        text="Keep a line you use often. In a story, type # and its name to add it."
        action={create}
      />
    );
  } else {
    const shown = data.filter((one) => matchesQuery(query, one.name, one.text));
    body = (
      <>
        <div className="mb-3 flex">
          <SearchBox value={query} onChange={setQuery} label="Search saved texts" />
        </div>
        {shown.length === 0 ? (
          <EmptyState title="No saved texts match" text="Try another word." />
        ) : (
          <ul className="flex flex-col gap-2">
            {shown.map((one) => (
              <li key={one.id}>
                <a
                  href={href("library", "texts", one.id)}
                  className="flex min-h-16 flex-col justify-center rounded-2xl border border-line bg-card px-4 py-3 shadow-[var(--shadow-card)] transition-[background-color,border-color] duration-150 hover:border-primary active:bg-accent"
                >
                  <span className="truncate text-sm font-medium">#{one.name}</span>
                  <span className="line-clamp-2 text-xs text-muted">{one.text}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </>
    );
  }
  return (
    <Frame section="texts" actions={data && data.length > 0 ? create : undefined}>
      {body}
    </Frame>
  );
}

function TextPage({ id }: { id: string }) {
  const isNew = id === "new";
  const { data, error, isLoading, reload } = useQuery("savedTexts.list", isNew ? null : undefined, [
    "savedTexts",
  ]);
  if (isNew) return <TextEditor />;
  if (error) {
    return (
      <Page title="Saved text" onBack={back}>
        <ErrorState error={error} onRetry={reload} />
      </Page>
    );
  }
  if (isLoading || !data) {
    return (
      <Page title="Saved text" onBack={back}>
        <Loading />
      </Page>
    );
  }
  const found = data.find((one) => one.id === id);
  if (!found) {
    return (
      <Page title="Saved text" onBack={back}>
        <EmptyState title="This text isn't here" text="It may have been deleted." />
      </Page>
    );
  }
  return <TextEditor saved={found} />;
}

function TextEditor({ saved }: { saved?: { id: string; name: string; text: string } }) {
  const { attempt, confirm, toast } = useFeedback();
  const { form, setForm, isDirty, finish } = useDraft(`texts/${saved?.id ?? "new"}`, {
    name: saved?.name ?? "",
    text: saved?.text ?? "",
  });
  const [isSaving, setIsSaving] = useState(false);
  const [showErrors, setShowErrors] = useState(false);

  const save = async () => {
    if (!form.name.trim()) {
      setShowErrors(true);
      return;
    }
    setIsSaving(true);
    const done = await attempt(() => ask("savedTexts.save", { id: saved?.id, ...form }));
    setIsSaving(false);
    if (!done) return;
    finish();
    back();
  };

  const copy = () =>
    attempt(async () => {
      const made = await ask("savedTexts.save", { name: copyName(form.name), text: form.text });
      finish();
      toast("Made a copy");
      go("library", "texts", made.id);
    });

  const remove = async () => {
    if (!saved) return;
    const yes = await confirm({
      title: `Delete #${saved.name}?`,
      text: "This can't be undone.",
      yes: "Delete",
      isShared: true,
      isDanger: true,
    });
    if (!yes) return;
    finish();
    if (await attempt(() => ask("savedTexts.delete", { id: saved.id }))) back();
  };

  return (
    <Page
      title={saved ? `Edit #${saved.name}` : "New saved text"}
      onBack={back}
      actions={
        <>
          <Button look="primary" onClick={save} isBusy={isSaving} disabled={!isDirty && !!saved}>
            Save
          </Button>
          {saved && (
            <Menu
              items={[
                { label: "Make a copy", icon: <Copy />, onSelect: () => void copy() },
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
      <Section>
        <Field
          label="Name"
          help={`In a story, type #${form.name.trim() || "name"} to add the text. Short names without spaces are easiest to type.`}
          error={showErrors && !form.name.trim() ? "A saved text needs a name." : undefined}
        >
          {(fieldId) => (
            <TextInput
              id={fieldId}
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
            />
          )}
        </Field>
        <Field label="Text">
          {(fieldId) => (
            <TextArea
              id={fieldId}
              rows={8}
              value={form.text}
              onChange={(event) => setForm({ ...form, text: event.target.value })}
            />
          )}
        </Field>
      </Section>
    </Page>
  );
}
