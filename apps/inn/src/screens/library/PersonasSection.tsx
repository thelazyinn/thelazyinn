import type { Persona } from "@thelazyinn/core";
import { PenLine, Plus, Trash2, Upload, UserRound, Wand2 } from "lucide-react";
import { useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { go, href } from "../../lib/nav";
import { saveSettings, useSettings } from "../../lib/settings";
import { Button, Field, TextArea, TextInput, Toggle } from "../../ui/controls";
import { Badge, ListRow } from "../../ui/ListRow";
import { Avatar, EmptyState, ErrorState, Loading, Page, Section } from "../../ui/layout";
import { Menu, useFeedback } from "../../ui/overlays";
import { LooksFields } from "../pictures/LooksFields";
import { MakePortrait } from "../pictures/PortraitTools";
import { VoiceField } from "../voice/VoicePicker";
import { PictureField, SearchBox } from "./common";
import { useDraft } from "./draft";
import { Frame, type Route } from "./Frame";
import { useImport } from "./Importer";
import { matchesQuery } from "./logic";
import { RefineButton } from "./PersonaRewrite";
import { type PersonaSource, PersonaWriter, type WrittenPersona } from "./PersonaWriter";
import { usePersonaMenu, useRemove } from "./useItemMenus";

const back = () => go("library", "personas");

/** What the AI wrote, on its way to the editor. */
let written: WrittenPersona | undefined;
const takeWritten = () => {
  const persona = written;
  written = undefined;
  return persona;
};

export function PersonasSection({ id }: Route) {
  if (id === "with-ai") return <WritePersona from="words" title="Persona with AI" />;
  if (id === "from-character") {
    return <WritePersona from="character" title="Persona from a character" />;
  }
  if (id) return <PersonaPage id={id} />;
  return <PersonaList />;
}

function WritePersona({ from, title }: { from: PersonaSource; title: string }) {
  return (
    <Page title={title} onBack={back}>
      <Section>
        <PersonaWriter
          from={from}
          onWritten={(persona) => {
            written = persona;
            go("library", "personas", "new");
          }}
        />
      </Section>
    </Page>
  );
}

function PersonaList() {
  const { pick, isBusy: isImporting } = useImport();
  const settings = useSettings();
  const { data, error, isLoading, reload } = useQuery("personas.list", undefined, ["personas"]);
  const [query, setQuery] = useState("");
  const itemsOf = usePersonaMenu();
  const create = (
    <Menu
      items={[
        {
          label: "Write it yourself",
          icon: <PenLine />,
          hint: "A name and a few lines about you",
          onSelect: () => go("library", "personas", "new"),
        },
        {
          label: "Create with AI",
          icon: <Wand2 />,
          hint: "Say who you want to be, and the AI fills in the rest",
          onSelect: () => go("library", "personas", "with-ai"),
        },
        {
          label: "Start from a character",
          icon: <UserRound />,
          hint: "Play someone from your library, as they are or changed",
          onSelect: () => go("library", "personas", "from-character"),
        },
        {
          label: "Import persona",
          icon: <Upload />,
          hint: "A file you exported or got from someone",
          isDisabled: isImporting,
          onSelect: pick,
        },
      ]}
    >
      <Button look="primary" size="sm" isBusy={isImporting}>
        <Plus className="size-4" aria-hidden />
        New
      </Button>
    </Menu>
  );
  let body = null;
  if (error) body = <ErrorState error={error} onRetry={reload} />;
  else if (isLoading || !data) body = <Loading shape="rows" label="Finding your personas" />;
  else if (data.length === 0) {
    body = (
      <EmptyState
        drawing="letter"
        title="No personas yet"
        text="A persona is who you are in a story: a name, a few lines about you and a picture."
        action={create}
      />
    );
  } else {
    const shown = data.filter((one) => matchesQuery(query, one.name, one.description));
    body = (
      <>
        {(data.length > 5 || query !== "") && (
          <div className="mb-3 flex">
            <SearchBox value={query} onChange={setQuery} label="Search personas" />
          </div>
        )}
        {shown.length === 0 && <EmptyState title="No personas match" text="Try another word." />}
        <ul className="flex flex-col gap-2">
          {shown.map((persona) => (
            <ListRow
              key={persona.id}
              href={href("library", "personas", persona.id)}
              icon={
                <Avatar
                  name={persona.name}
                  hash={persona.avatarHash}
                  className="size-12 text-text"
                />
              }
              title={persona.name}
              text={persona.description}
              badges={settings?.defaultPersonaId === persona.id && <Badge>For new stories</Badge>}
              items={itemsOf(persona)}
            />
          ))}
        </ul>
      </>
    );
  }
  return (
    <Frame section="personas" actions={data && data.length > 0 ? create : undefined}>
      {body}
    </Frame>
  );
}

function PersonaPage({ id }: { id: string }) {
  const { data, error, isLoading, reload } = useQuery(
    "personas.list",
    id === "new" ? null : undefined,
    ["personas"],
  );
  const isNew = id === "new";
  if (!isNew) {
    if (error) {
      return (
        <Page title="Persona" onBack={back}>
          <ErrorState error={error} onRetry={reload} />
        </Page>
      );
    }
    if (isLoading || !data) {
      return (
        <Page title="Persona" onBack={back}>
          <Loading />
        </Page>
      );
    }
    const persona = data.find((one) => one.id === id);
    if (!persona) {
      return (
        <Page title="Persona" onBack={back}>
          <EmptyState title="This persona isn't here" text="It may have been deleted." />
        </Page>
      );
    }
    return <PersonaEditor persona={persona} />;
  }
  return <PersonaEditor />;
}

type Form = {
  name: string;
  nickname: string;
  description: string;
  looks: string;
  isDefault: boolean;
  picture: Blob | null | undefined;
};

function PersonaEditor({ persona }: { persona?: Persona }) {
  const settings = useSettings();
  const { attempt } = useFeedback();
  const removeItem = useRemove();
  const wasDefault = !!persona && settings?.defaultPersonaId === persona.id;
  const [draft] = useState(() => (persona ? undefined : takeWritten()));
  const saved: Form = {
    name: persona?.name ?? "",
    nickname: persona?.nickname ?? "",
    description: persona?.description ?? "",
    looks: persona?.looks ?? "",
    isDefault: wasDefault,
    picture: undefined,
  };
  const { form, setForm, isDirty, finish } = useDraft<Form>(
    `personas/${persona?.id ?? "new"}`,
    saved,
    draft && { ...saved, ...draft },
  );
  const [isSaving, setIsSaving] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const change = (changes: Partial<Form>) => setForm((all) => ({ ...all, ...changes }));

  const save = async () => {
    if (!form.name.trim()) {
      setShowErrors(true);
      return;
    }
    setIsSaving(true);
    let savedId = persona?.id ?? "";
    const done = await attempt(async () => {
      savedId = (
        await ask("personas.save", {
          id: persona?.id,
          name: form.name,
          nickname: form.nickname.trim() || null,
          description: form.description,
          looks: form.looks,
          ...(form.picture !== undefined && { avatar: form.picture }),
        })
      ).id;
      if (form.isDefault !== wasDefault) {
        await saveSettings({ defaultPersonaId: form.isDefault ? savedId : null });
      }
    });
    setIsSaving(false);
    if (!done) return;
    finish();
    back();
  };

  const remove = async () => {
    if (!persona || !(await removeItem("personas", persona))) return;
    finish();
    back();
  };

  return (
    <Page
      title={persona ? `Edit ${persona.name}` : "New persona"}
      onBack={back}
      actions={
        <Button look="primary" onClick={save} isBusy={isSaving} disabled={!isDirty && !!persona}>
          Save
        </Button>
      }
    >
      <Section title="Who you are in a story">
        <PictureField
          label="Picture"
          name={form.name}
          savedHash={persona?.avatarHash ?? null}
          picture={form.picture}
          onChange={(picture) => change({ picture })}
          shape="round"
        />
        {persona && <MakePortrait personaId={persona.id} />}
        <Field
          label="Name"
          error={showErrors && !form.name.trim() ? "A persona needs a name." : undefined}
          help="This is what {{user}} turns into."
        >
          {(fieldId) => (
            <TextInput
              id={fieldId}
              value={form.name}
              onChange={(event) => change({ name: event.target.value })}
            />
          )}
        </Field>
        <Field label="Nickname" help="Optional. A shorter name characters may use.">
          {(fieldId) => (
            <TextInput
              id={fieldId}
              value={form.nickname}
              onChange={(event) => change({ nickname: event.target.value })}
            />
          )}
        </Field>
        <Field label="About you" help="What the characters should know about you.">
          {(fieldId) => (
            <TextArea
              id={fieldId}
              rows={6}
              value={form.description}
              onChange={(event) => change({ description: event.target.value })}
            />
          )}
        </Field>
        <div className="-mt-2 flex justify-end">
          <RefineButton
            persona={form}
            field="description"
            onApply={(description) => change({ description })}
          />
        </div>
        <LooksFields
          name={form.name}
          description={form.description}
          looks={form.looks}
          onChange={(looks) => change({ looks })}
          tools={
            <RefineButton persona={form} field="looks" onApply={(looks) => change({ looks })} />
          }
        />
        {persona && (
          <VoiceField
            owner={{ kind: "persona", id: persona.id }}
            label="Voice"
            help="Reads your messages aloud. Saved as soon as you choose it."
            emptyLabel="Use the usual voice"
          />
        )}
        <Toggle
          label="Use for new stories"
          help="New stories start with this persona."
          checked={form.isDefault}
          onChange={(isDefault) => change({ isDefault })}
        />
      </Section>
      {persona && (
        <Button look="danger" onClick={remove}>
          <Trash2 className="size-4" aria-hidden />
          Delete this persona
        </Button>
      )}
    </Page>
  );
}
