import type { PresetPromptBlock, PresetV1 } from "@thelazyinn/sdk";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { describeError } from "../../lib/errors";
import { go } from "../../lib/nav";
import { Button, Choice, Field, IconButton, TextArea, TextInput, Toggle } from "../../ui/controls";
import { ErrorState, Loading, Page, Section } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import { useDraft } from "./draft";
import {
  addBlock,
  changeBlock,
  describeCondition,
  describeIssue,
  moveBlock,
  newPreset,
  orderedBlocks,
  removeBlock,
} from "./presetLogic";

const ROLES = [
  { value: "system", label: "Instruction", hint: "Tells the AI how to write" },
  { value: "user", label: "From you", hint: "Sounds like you said it" },
  { value: "assistant", label: "From the AI", hint: "Sounds like the AI said it" },
];

export function PresetTextEditor({ id }: { id: string }) {
  const isNew = id === "new";
  const { data, error, reload } = useQuery("presets.get", isNew ? null : { id }, ["presets"]);
  const back = () => (isNew ? go("library", "presets") : go("library", "presets", id));
  if (error) {
    return (
      <Page title="Edit text" onBack={back}>
        <ErrorState error={error} onRetry={reload} />
      </Page>
    );
  }
  if (!isNew && !data) {
    return (
      <Page title="Edit text" onBack={back}>
        <Loading />
      </Page>
    );
  }
  if (data?.isBuiltIn) {
    return (
      <Page title="Edit text" onBack={back}>
        <ErrorState error={new Error("A built-in preset can't be changed. Make a copy first.")} />
      </Page>
    );
  }
  return (
    <Editor
      id={isNew ? undefined : id}
      initial={data?.preset ?? newPreset("My preset")}
      back={back}
    />
  );
}

function Editor({ id, initial, back }: { id?: string; initial: PresetV1; back: () => void }) {
  const {
    form: preset,
    setForm,
    isDirty,
    finish,
  } = useDraft<PresetV1>(`presets/${id ?? "new"}`, initial);
  const { attempt, confirm } = useFeedback();
  const [problem, setProblem] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);
  const [json, setJson] = useState<{ text: string; error?: string }>();

  const save = async () => {
    setIsSaving(true);
    setProblem(undefined);
    try {
      const saved = await ask("presets.save", { id, preset });
      finish();
      go("library", "presets", saved.id);
    } catch (error) {
      const { title, help } = describeError(error);
      setProblem(describeIssue(preset, help || title));
    } finally {
      setIsSaving(false);
    }
  };

  const applyJson = () => {
    if (!json) return;
    try {
      const parsed: unknown = JSON.parse(json.text);
      setForm(parsed as PresetV1);
      setJson(undefined);
    } catch {
      setJson({ ...json, error: "That isn't valid JSON. Check for a missing quote or comma." });
    }
  };

  const blocks = orderedBlocks(preset);
  return (
    <Page
      title={id ? `Edit ${initial.name}` : "New preset"}
      onBack={back}
      actions={
        <Button
          look="primary"
          onClick={() => void attempt(save)}
          isBusy={isSaving}
          disabled={!isDirty && !!id}
        >
          Save
        </Button>
      }
    >
      {problem && (
        <p
          role="alert"
          className="mb-4 rounded-control border border-danger/50 px-4 py-3 text-sm text-danger"
        >
          {problem}
        </p>
      )}
      <Section title="The preset">
        <Field label="Name">
          {(fieldId) => (
            <TextInput
              id={fieldId}
              value={preset.name}
              onChange={(event) => setForm({ ...preset, name: event.target.value })}
            />
          )}
        </Field>
        <Field label="Description">
          {(fieldId) => (
            <TextArea
              id={fieldId}
              rows={2}
              value={preset.description ?? ""}
              onChange={(event) => setForm({ ...preset, description: event.target.value })}
            />
          )}
        </Field>
      </Section>
      <h2 className="mb-1 px-1 text-label font-semibold text-text">Text blocks</h2>
      <p className="mb-2 px-1 text-label leading-normal text-muted">
        Sent to the AI from top to bottom. Use {"{{char}}"} and {"{{user}}"} for the names.
      </p>
      <ul className="mb-4 flex flex-col gap-3">
        {blocks.map((block, index) => (
          <li key={block.id} id={`block-${block.id}`}>
            <BlockCard
              preset={preset}
              block={block}
              isFirst={index === 0}
              isLast={index === blocks.length - 1}
              onChange={(changes) => setForm(changeBlock(preset, block.id, changes))}
              onMove={(by) => setForm(moveBlock(preset, block.id, by))}
              onRemove={async () => {
                if (
                  await confirm({
                    title: `Delete ${block.name || "this block"}?`,
                    text: "It is removed when you save.",
                    yes: "Delete block",
                    isDanger: true,
                  })
                ) {
                  setForm(removeBlock(preset, block.id));
                }
              }}
            />
          </li>
        ))}
      </ul>
      <Button
        onClick={() => {
          const next = addBlock(preset);
          setForm(next);
          const added = next.blocks[next.blocks.length - 1];
          requestAnimationFrame(() =>
            document.getElementById(`block-${added?.id}`)?.scrollIntoView({ block: "center" }),
          );
        }}
      >
        <Plus className="size-4" aria-hidden />
        Add a block
      </Button>
      <details
        className="mt-8 rounded-panel border border-line bg-card shadow-[var(--shadow-card)]"
        onToggle={(event) => {
          if (event.currentTarget.open && !json) {
            setJson({ text: JSON.stringify(preset, null, 2) });
          }
        }}
      >
        <summary className="min-h-12 cursor-pointer px-4 py-3 text-sm font-semibold">
          Everything else (JSON)
        </summary>
        <div className="flex flex-col gap-3 px-3.5 pb-3.5">
          <p className="text-label leading-normal text-muted">
            Settings, conditions and the order of everything. For people who know the format.
          </p>
          <TextArea
            aria-label="Preset as JSON"
            rows={14}
            spellCheck={false}
            className="font-mono text-sm"
            value={json?.text ?? ""}
            onChange={(event) => setJson({ text: event.target.value })}
          />
          {json?.error && (
            <p role="alert" className="text-sm text-danger">
              {json.error}
            </p>
          )}
          <div className="flex gap-2">
            <Button onClick={applyJson}>Use this JSON</Button>
            <Button look="quiet" onClick={() => setJson({ text: JSON.stringify(preset, null, 2) })}>
              Reload from the editor
            </Button>
          </div>
        </div>
      </details>
    </Page>
  );
}

function BlockCard({
  preset,
  block,
  isFirst,
  isLast,
  onChange,
  onMove,
  onRemove,
}: {
  preset: PresetV1;
  block: PresetPromptBlock;
  isFirst: boolean;
  isLast: boolean;
  onChange: (changes: Partial<Omit<PresetPromptBlock, "id">>) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void | Promise<void>;
}) {
  const isOn = block.enabled !== false;
  const when = block.showWhen ? `Only when ${describeCondition(block.showWhen, preset)}` : "Always";
  return (
    <div className="flex flex-col gap-3 rounded-panel border border-line bg-card p-3.5 shadow-[var(--shadow-card)]">
      <div className="flex items-start gap-2">
        <TextInput
          aria-label="Block name"
          value={block.name}
          onChange={(event) => onChange({ name: event.target.value })}
          className="font-medium"
        />
        <IconButton label="Move up" disabled={isFirst} onClick={() => onMove(-1)}>
          <ArrowUp />
        </IconButton>
        <IconButton label="Move down" disabled={isLast} onClick={() => onMove(1)}>
          <ArrowDown />
        </IconButton>
        <IconButton label={`Delete ${block.name}`} onClick={onRemove}>
          <Trash2 />
        </IconButton>
      </div>
      <p className="text-label leading-normal text-muted">{when}</p>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <div className="min-w-[12rem] flex-1">
          <Toggle label="On" checked={isOn} onChange={(on) => onChange({ enabled: on })} />
        </div>
        <div className="min-w-[12rem] flex-1">
          <Choice
            label="Who says it"
            value={block.role ?? "system"}
            options={ROLES}
            onChange={(role) => onChange({ role: role as PresetPromptBlock["role"] })}
          />
        </div>
      </div>
      <TextArea
        aria-label={`Text of ${block.name}`}
        rows={8}
        value={block.prompt}
        onChange={(event) => onChange({ prompt: event.target.value })}
      />
    </div>
  );
}
