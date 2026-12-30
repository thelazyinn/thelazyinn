import type {
  Character,
  CharacterFields,
  CleanupResult,
  ModelRef,
  RewritableField,
} from "@thelazyinn/core";
import { AlertTriangle, LoaderCircle, RefreshCw, Sparkles, Wand2 } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { ask } from "../../lib/engine";
import { go } from "../../lib/nav";
import { Button, Field, TextArea, Toggle } from "../../ui/controls";
import { CancelButton, Sheet, SheetPresence, useFeedback } from "../../ui/overlays";
import { Problem } from "../pictures/PictureSheet";
import { ModelPicker } from "../settings/ModelPicker";
import { copyName } from "./logic";

const CLEANUP_LABELS: { key: keyof CharacterFields; label: string }[] = [
  { key: "name", label: "Name" },
  { key: "nickname", label: "Nickname" },
  { key: "description", label: "Description" },
  { key: "looks", label: "Looks" },
  { key: "personality", label: "Personality" },
  { key: "scenario", label: "Scenario" },
  { key: "exampleDialogue", label: "Example dialogue" },
  { key: "tags", label: "Tags" },
  { key: "greetings", label: "Greetings" },
];

const REWRITE_LABELS: Record<RewritableField, string> = {
  description: "Description",
  looks: "Looks",
  personality: "Personality",
  scenario: "Scenario",
  exampleDialogue: "Example dialogue",
};

const formatField = (value: CharacterFields[keyof CharacterFields]): string =>
  Array.isArray(value)
    ? value.join(value.length > 0 && value[0]?.includes("\n") ? "\n\n---\n\n" : ", ")
    : value;

const formatForDiff = (
  key: keyof CharacterFields,
  value: CharacterFields[keyof CharacterFields],
): string => {
  if (key === "tags" && Array.isArray(value)) return value.join(", ");
  if (key === "greetings" && Array.isArray(value)) {
    return value.map((g, i) => `(${i + 1}) ${g}`).join("\n\n");
  }
  return formatField(value);
};

const sameField = (
  a: CharacterFields[keyof CharacterFields],
  b: CharacterFields[keyof CharacterFields],
): boolean => JSON.stringify(a) === JSON.stringify(b);

function stripMeta(character: Character): CharacterFields {
  const { id: _id, avatarHash: _avatar, isOptimized: _opt, ...fields } = character;
  return fields;
}

/** Runs deterministic + helper-model cleanup on a character card and previews changed fields before saving. */
export function CleanupSheet({
  character,
  isOpen,
  onClose,
}: {
  character: Character;
  isOpen: boolean;
  onClose: () => void;
}) {
  return (
    <SheetPresence>
      {isOpen && <OpenCleanup character={character} onClose={onClose} />}
    </SheetPresence>
  );
}

function OpenCleanup({ character, onClose }: { character: Character; onClose: () => void }) {
  const { attempt } = useFeedback();
  const [model, setModel] = useState<ModelRef | null>(null);
  const [rewriteGreetings, setRewriteGreetings] = useState(false);
  const [result, setResult] = useState<CleanupResult>();
  const [error, setError] = useState<unknown>();
  const [isRunning, setRunning] = useState(false);
  const [isSaving, setSaving] = useState(false);
  const [kept, setKept] = useState<Set<keyof CharacterFields>>(new Set());
  const [showingBefore, setShowingBefore] = useState<Set<keyof CharacterFields>>(new Set());
  const [clearPrompts, setClearPrompts] = useState(false);
  const runId = useRef(0);

  const run = useCallback(
    async (chosenModel: ModelRef | null, withGreetings: boolean) => {
      const mine = ++runId.current;
      setRunning(true);
      setError(undefined);
      try {
        const next = await ask("characters.cleanup", {
          characterId: character.id,
          model: chosenModel,
          rewriteGreetings: withGreetings,
        });
        if (mine !== runId.current) return;
        const changed = new Set<keyof CharacterFields>();
        for (const { key } of CLEANUP_LABELS) {
          if (!sameField(character[key], next.cleaned[key])) changed.add(key);
        }
        setResult(next);
        setKept(changed);
        setShowingBefore(new Set());
        setClearPrompts(false);
      } catch (err) {
        if (mine === runId.current) setError(err);
      } finally {
        if (mine === runId.current) setRunning(false);
      }
    },
    [character],
  );

  useEffect(() => {
    void run(null, false);
    return () => {
      runId.current += 1;
    };
  }, [run]);

  const changedFields = result
    ? CLEANUP_LABELS.filter(({ key }) => !sameField(character[key], result.cleaned[key]))
    : [];

  const apply = async () => {
    if (!result) return;
    setSaving(true);
    const next: CharacterFields = { ...stripMeta(character) };
    for (const key of kept) {
      (next as Record<string, unknown>)[key] = result.cleaned[key];
    }
    if (clearPrompts) {
      next.systemPrompt = "";
      next.postHistoryInstructions = "";
    }
    const ok = await attempt(() =>
      ask("characters.save", { ...next, id: character.id, isOptimized: true }),
    );
    setSaving(false);
    if (!ok) return;
    onClose();
  };

  return (
    <Sheet
      isOpen
      onClose={onClose}
      title="Tidy up card"
      description="Formats messy card fields and macros without changing who they are. Nothing changes until you apply."
      isTall
      isWide
      footer={
        <>
          <Button look="quiet" size="sm" disabled={isSaving} onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={isRunning || isSaving}
            onClick={() => void run(model, rewriteGreetings)}
          >
            <RefreshCw aria-hidden />
            Run again
          </Button>
          <Button
            look="primary"
            size="sm"
            isBusy={isSaving}
            disabled={isRunning || !result}
            onClick={() => void apply()}
          >
            <Sparkles aria-hidden />
            {changedFields.length === 0 && !clearPrompts ? "Mark as tidied" : "Apply changes"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-3 border-b border-hairline pb-4">
          <Field label="Model">
            {(id) => (
              <ModelPicker
                id={id}
                value={model}
                emptyLabel="Use the helper model"
                onChange={setModel}
              />
            )}
          </Field>
          <Toggle
            label="Also tidy greetings with AI"
            help="Off by default so long opening messages keep their exact wording. Broken macros and blank lines are still fixed."
            checked={rewriteGreetings}
            onChange={setRewriteGreetings}
          />
        </div>

        {isRunning && <WritingNote>Tidying up {character.name}…</WritingNote>}

        {!isRunning && error !== undefined && <Problem error={error} />}

        {!isRunning && result && (
          <>
            {result.notes.length > 0 && (
              <div className="rounded-card border border-hairline bg-surface/60 p-3 touch:p-4">
                <p className="mb-1.5 text-xs font-semibold text-text">What changed</p>
                <ul className="list-disc space-y-1 pl-4 text-label leading-normal text-muted">
                  {result.notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              </div>
            )}

            {result.hasPromptInstructions && (
              <div className="flex flex-col gap-2 rounded-control border border-hairline bg-surface/70 p-3 touch:p-4">
                <p className="flex items-center gap-2 text-label font-medium text-text">
                  <AlertTriangle className="size-4 shrink-0 text-primary" aria-hidden />
                  This card includes built-in AI instructions
                </p>
                <p className="text-xs leading-normal text-muted">
                  Imported cards sometimes ship with jailbreak or formatting rules that conflict
                  with your presets.
                </p>
                <Toggle
                  label="Clear instructions for the AI and post-history reminder"
                  checked={clearPrompts}
                  onChange={setClearPrompts}
                />
              </div>
            )}

            {changedFields.length === 0 ? (
              <p className="text-label text-muted">
                Everything already looks clean. You can still mark this card as tidied.
              </p>
            ) : (
              <ul className="flex flex-col gap-3">
                {changedFields.map(({ key, label }) => {
                  const isKept = kept.has(key);
                  const isBefore = showingBefore.has(key);
                  return (
                    <li
                      key={key}
                      className="flex flex-col gap-2 rounded-card border border-hairline bg-card p-2 touch:p-3"
                    >
                      <div className="flex items-center justify-between gap-2 px-1.5 pt-0.5">
                        <label className="flex cursor-pointer items-center gap-2 text-label font-semibold text-text">
                          <input
                            type="checkbox"
                            checked={isKept}
                            onChange={(event) => {
                              const next = new Set(kept);
                              if (event.target.checked) next.add(key);
                              else next.delete(key);
                              setKept(next);
                            }}
                            className="inn-check"
                          />
                          {label}
                        </label>
                        <Button
                          size="xs"
                          look="quiet"
                          onClick={() => {
                            const next = new Set(showingBefore);
                            if (isBefore) next.delete(key);
                            else next.add(key);
                            setShowingBefore(next);
                          }}
                        >
                          {isBefore ? "Show after" : "Show before"}
                        </Button>
                      </div>
                      <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-part border border-hairline bg-surface/65 p-2.5 font-sans text-label leading-relaxed text-text/90">
                        {formatForDiff(key, isBefore ? character[key] : result.cleaned[key]) ||
                          "(empty)"}
                      </pre>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}

/** Says that the AI is at work. */
export function WritingNote({ children }: { children: ReactNode }) {
  return (
    <p
      role="status"
      className="flex items-center gap-2 rounded-control bg-surface px-3 py-2.5 text-label text-muted touch:px-4 touch:py-3"
    >
      <LoaderCircle
        className="size-4 shrink-0 animate-spin motion-reduce:animate-none"
        aria-hidden
      />
      <span>{children}</span>
    </p>
  );
}

/** What the AI wrote, to change by hand, with a look at what it replaces. */
export function OldAndNew({
  label,
  original,
  value,
  onChange,
  isDisabled,
  showsOriginal,
  onShowOriginal,
}: {
  label: string;
  original: string;
  value: string;
  onChange: (value: string) => void;
  isDisabled: boolean;
  showsOriginal: boolean;
  onShowOriginal: (shows: boolean) => void;
}) {
  const name = label.toLowerCase();
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="text-label font-medium text-text">
          {showsOriginal ? `Original ${name}` : `New ${name}`}
        </span>
        <Button size="xs" look="quiet" onClick={() => onShowOriginal(!showsOriginal)}>
          {showsOriginal ? "Show new" : "Show original"}
        </Button>
      </div>
      {showsOriginal ? (
        <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-control border border-hairline bg-surface/65 p-3 font-sans text-label leading-relaxed text-muted touch:p-4">
          {original || "(empty)"}
        </pre>
      ) : (
        <TextArea
          aria-label={`New ${name}`}
          rows={7}
          disabled={isDisabled}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </>
  );
}

/** Rewrites one field of a character card with the helper model, letting the user apply or save as a copy. */
export function RewriteSheet({
  character,
  field,
  onClose,
}: {
  character: Character;
  field: RewritableField | undefined;
  onClose: () => void;
}) {
  return (
    <SheetPresence>
      {field && <OpenRewrite character={character} field={field} onClose={onClose} />}
    </SheetPresence>
  );
}

function OpenRewrite({
  character,
  field,
  onClose,
}: {
  character: Character;
  field: RewritableField;
  onClose: () => void;
}) {
  const { attempt } = useFeedback();
  const isScenario = field === "scenario";
  const [instruction, setInstruction] = useState("");
  const [model, setModel] = useState<ModelRef | null>(null);
  const [updateGreeting, setUpdateGreeting] = useState(isScenario);
  const [draft, setDraft] = useState<string>();
  const [draftGreeting, setDraftGreeting] = useState<string>();
  const [showOriginal, setShowOriginal] = useState(false);
  const [error, setError] = useState<unknown>();
  const [isBusy, setBusy] = useState(false);
  const [isSaving, setSaving] = useState(false);

  const label = REWRITE_LABELS[field];

  const generate = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const next = await ask("characters.rewriteField", {
        characterId: character.id,
        field,
        instruction,
        updateGreeting: isScenario && updateGreeting,
        model,
      });
      setDraft(next.value);
      setDraftGreeting(next.greeting);
      setShowOriginal(false);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const save = async (asCopy: boolean) => {
    if (draft === undefined || !draft.trim()) return;
    setSaving(true);
    const fields = stripMeta(character);
    const greetings =
      isScenario && updateGreeting && draftGreeting?.trim()
        ? [draftGreeting.trim(), ...fields.greetings.slice(1)]
        : fields.greetings;
    const nextFields: CharacterFields = {
      ...fields,
      [field]: draft.trim(),
      greetings,
      ...(asCopy && { name: copyName(character.name) }),
    };
    const createdId: { current?: string } = {};
    const ok = await attempt(async () => {
      if (asCopy) {
        createdId.current = (
          await ask("characters.save", {
            ...nextFields,
            copyFromId: character.id,
            isOptimized: character.isOptimized,
          })
        ).id;
      } else {
        await ask("characters.save", { ...nextFields, id: character.id });
      }
    });
    setSaving(false);
    if (!ok) return;
    onClose();
    if (asCopy && createdId.current) go("library", "characters", createdId.current);
  };

  const hasDraft = draft !== undefined;

  return (
    <Sheet
      isOpen
      onClose={onClose}
      asksFirst
      isChanged={hasDraft}
      title={`Rewrite ${label.toLowerCase()}`}
      description={`The AI reads the rest of ${character.name}'s card so the change stays in character.`}
      isTall
      footer={
        hasDraft ? (
          <>
            <CancelButton size="sm" disabled={isSaving || isBusy} />
            <Button size="sm" disabled={isBusy || isSaving} onClick={() => void generate()}>
              <RefreshCw aria-hidden />
              Try again
            </Button>
            <Button
              size="sm"
              disabled={isBusy || isSaving || !draft.trim()}
              onClick={() => void save(true)}
            >
              Save as copy
            </Button>
            <Button
              look="primary"
              size="sm"
              isBusy={isSaving}
              disabled={isBusy || !draft.trim()}
              onClick={() => void save(false)}
            >
              Apply
            </Button>
          </>
        ) : (
          <>
            <CancelButton size="sm" disabled={isBusy} />
            <Button look="primary" size="sm" isBusy={isBusy} onClick={() => void generate()}>
              {!isBusy && <Wand2 aria-hidden />}
              Write
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-4">
        <Field
          label="What should change?"
          help="Leave blank for a fresh take that still fits the character."
        >
          {(id) => (
            <TextArea
              id={id}
              rows={3}
              disabled={isBusy}
              value={instruction}
              placeholder={
                isScenario
                  ? "e.g. Move it to a rain-soaked train station; they're meeting as rivals."
                  : "e.g. Make them slightly warmer and more guarded about their past."
              }
              onChange={(event) => setInstruction(event.target.value)}
            />
          )}
        </Field>
        <Field label="Model">
          {(id) => (
            <ModelPicker
              id={id}
              value={model}
              emptyLabel="Use the helper model"
              onChange={setModel}
            />
          )}
        </Field>
        {isScenario && (
          <Toggle
            label="Also update opening greeting to match"
            help="Rewrites the first greeting so it opens in the new scenario."
            checked={updateGreeting}
            onChange={setUpdateGreeting}
          />
        )}

        {isBusy && <WritingNote>Writing a new {label.toLowerCase()}…</WritingNote>}

        {!isBusy && error !== undefined && <Problem error={error} />}

        {hasDraft && (
          <div className="flex flex-col gap-3">
            <OldAndNew
              label={label}
              original={character[field]}
              value={draft}
              onChange={setDraft}
              isDisabled={isBusy || isSaving}
              showsOriginal={showOriginal}
              onShowOriginal={setShowOriginal}
            />
            {!showOriginal && isScenario && updateGreeting && draftGreeting !== undefined && (
              <Field label="Updated opening greeting">
                {(id) => (
                  <TextArea
                    id={id}
                    rows={5}
                    disabled={isBusy || isSaving}
                    value={draftGreeting}
                    onChange={(event) => setDraftGreeting(event.target.value)}
                  />
                )}
              </Field>
            )}
          </div>
        )}
      </div>
    </Sheet>
  );
}
