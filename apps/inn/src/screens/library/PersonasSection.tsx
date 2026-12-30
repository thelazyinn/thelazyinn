import type { Persona } from "@thelazyinn/core";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { go, href } from "../../lib/nav";
import { saveSettings, useSettings } from "../../lib/settings";
import { Button, Field, TextArea, TextInput, Toggle } from "../../ui/controls";
import { Badge, ListRow } from "../../ui/ListRow";
import { Avatar, EmptyState, ErrorState, Loading, Page, Section } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import { LooksFields } from "../pictures/LooksFields";
import { MakePortrait } from "../pictures/PortraitTools";
import { VoiceField } from "../voice/VoicePicker";
import { PictureField, SearchBox } from "./common";
import { useDraft } from "./draft";
import { Frame, type Route } from "./Frame";
import { useImport } from "./Importer";
import { matchesQuery } from "./logic";
import { usePersonaMenu, useRemove } from "./useItemMenus";

const back = () => go("library", "personas");

export function PersonasSection({ id }: Route) {
  if (id) return <PersonaPage id={id} />;
  return <PersonaList />;
}

function PersonaList() {
  const { pick } = useImport();
  const settings = useSettings();
  const { data, error, isLoading, reload } = useQuery("personas.list", undefined, ["personas"]);
  const [query, setQuery] = useState("");
  const itemsOf = usePersonaMenu();
  const create = (
    <Button look="primary" size="sm" onClick={() => go("library", "personas", "new")}>
      <Plus className="size-4" aria-hidden />
      New
    </Button>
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
        action={
          <div className="flex gap-2">
            {create}
            <Button onClick={pick}>Import</Button>
          </div>
        }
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
  const { form, setForm, isDirty, finish } = useDraft<Form>(`personas/${persona?.id ?? "new"}`, {
    name: persona?.name ?? "",
    nickname: persona?.nickname ?? "",
    description: persona?.description ?? "",
    looks: persona?.looks ?? "",
    isDefault: wasDefault,
    picture: undefined,
  });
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
        <LooksFields
          name={form.name}
          description={form.description}
          looks={form.looks}
          onChange={(looks) => change({ looks })}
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
