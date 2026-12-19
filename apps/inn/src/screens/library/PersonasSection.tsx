import type { Persona } from "@thelazyinn/core";
import { Plus, Trash2, UserRound } from "lucide-react";
import { useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { go, href } from "../../lib/nav";
import { saveSettings, useSettings } from "../../lib/settings";
import { Button, Field, TextArea, TextInput, Toggle } from "../../ui/controls";
import { Avatar, EmptyState, ErrorState, Loading, Page, Section } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import { DraftLooks, MakePortrait } from "../pictures/PortraitTools";
import { PictureField } from "./common";
import { useDraft } from "./draft";
import { Frame, type Route } from "./Frame";
import { useImport } from "./Importer";
import { MAX_LOOKS, storiesUsing } from "./logic";

const back = () => go("library", "personas");

export function PersonasSection({ id }: Route) {
  if (id) return <PersonaPage id={id} />;
  return <PersonaList />;
}

function PersonaList() {
  const { pick } = useImport();
  const settings = useSettings();
  const { data, error, isLoading, reload } = useQuery("personas.list", undefined, ["personas"]);
  const create = (
    <Button look="primary" onClick={() => go("library", "personas", "new")}>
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
        icon={<UserRound />}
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
    body = (
      <ul className="flex flex-col gap-2">
        {data.map((persona) => (
          <li key={persona.id}>
            <a
              href={href("library", "personas", persona.id)}
              className="flex min-h-16 items-center gap-3 rounded-2xl border border-line bg-card p-3 shadow-[var(--shadow-card)] transition-[background-color,border-color] duration-150 hover:border-primary active:bg-accent"
            >
              <Avatar name={persona.name} hash={persona.avatarHash} className="size-12" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{persona.name}</span>
                {persona.description && (
                  <span className="line-clamp-1 text-xs text-muted">{persona.description}</span>
                )}
              </span>
              {settings?.defaultPersonaId === persona.id && (
                <span className="rounded-full bg-accent px-2.5 py-0.5 text-xs">Default</span>
              )}
            </a>
          </li>
        ))}
      </ul>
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
  const { attempt, confirm } = useFeedback();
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
    if (!persona) return;
    const stories = await ask("library.usedBy", { kind: "personas", id: persona.id }).catch(
      () => 0,
    );
    const yes = await confirm({
      title: `Delete ${persona.name}?`,
      text:
        stories > 0
          ? `${storiesUsing(stories, "persona")} Stories keep the name and picture. This can't be undone.`
          : "This can't be undone.",
      yes: "Delete",
      isShared: true,
      isDanger: true,
    });
    if (!yes) return;
    finish();
    if (await attempt(() => ask("personas.delete", { id: persona.id }))) back();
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
        <Field label="Looks" help="How you look, for pictures. Optional.">
          {(fieldId) => (
            <>
              <TextArea
                id={fieldId}
                value={form.looks}
                maxLength={MAX_LOOKS}
                onChange={(event) => change({ looks: event.target.value })}
              />
              <DraftLooks
                name={form.name}
                description={form.description}
                onDrafted={(looks) => change({ looks })}
              />
            </>
          )}
        </Field>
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
