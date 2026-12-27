import { Trash2 } from "lucide-react";
import { Button, Choice, Field, TextArea, TextInput, Toggle } from "../../ui/controls";
import { ChipInput } from "./ChipInput";
import type { EntryForm } from "./lorebookLogic";

const POSITIONS = [
  { value: "default", label: "Standard" },
  { value: "before_char", label: "Before the character's description" },
  { value: "after_char", label: "After the character's description" },
];

/** One lorebook entry, opened. */
export function EntryEditor({
  entry,
  onChange,
  onRemove,
}: {
  entry: EntryForm;
  onChange: (changes: Partial<EntryForm>) => void;
  onRemove: () => void;
}) {
  return (
    <div className="flex flex-col gap-4 border-t border-line px-4 pt-4 pb-4">
      <Field label="Name">
        {(id) => (
          <TextInput
            id={id}
            value={entry.name}
            onChange={(event) => onChange({ name: event.target.value })}
          />
        )}
      </Field>
      <Field
        label="Keywords"
        help="When one of these appears in the story, the text below is added."
      >
        {(id) => (
          <ChipInput
            id={id}
            label="Keywords"
            value={entry.keys}
            onChange={(keys) => onChange({ keys })}
            placeholder="Type a keyword and press Enter"
          />
        )}
      </Field>
      <Field label="Text">
        {(id) => (
          <TextArea
            id={id}
            rows={6}
            value={entry.content}
            onChange={(event) => onChange({ content: event.target.value })}
          />
        )}
      </Field>
      <Toggle
        label="On"
        checked={entry.isEnabled}
        onChange={(isEnabled) => onChange({ isEnabled })}
      />
      <Toggle
        label="Always on"
        help="Added to every reply, whatever the keywords."
        checked={entry.isAlways}
        onChange={(isAlways) => onChange({ isAlways })}
      />
      <details className="rounded-control border border-line">
        <summary className="min-h-11 cursor-pointer px-3 py-2.5 text-sm font-medium">
          Advanced
        </summary>
        <div className="flex flex-col gap-4 px-3 pb-3">
          <Field
            label="Second keywords"
            help="If you add any, the entry only joins when one of these appears too."
          >
            {(id) => (
              <ChipInput
                id={id}
                label="Second keywords"
                value={entry.secondaryKeys}
                onChange={(secondaryKeys) => onChange({ secondaryKeys })}
              />
            )}
          </Field>
          <Toggle
            label="Match capital letters"
            checked={entry.isCaseSensitive}
            onChange={(isCaseSensitive) => onChange({ isCaseSensitive })}
          />
          <Toggle
            label="Keywords are patterns"
            help="Read each keyword as a regular expression."
            checked={entry.isPattern}
            onChange={(isPattern) => onChange({ isPattern })}
          />
          <Field label="Priority" help="Higher goes first when there isn't room for everything.">
            {(id) => (
              <input
                id={id}
                type="number"
                value={entry.priority}
                onChange={(event) =>
                  onChange({ priority: Number.parseInt(event.target.value, 10) || 0 })
                }
                className="h-11 w-28 rounded-control border border-line bg-bg px-3 text-base pointer-fine:h-8 pointer-fine:text-label touch:h-12 touch:border-transparent touch:bg-fill"
              />
            )}
          </Field>
          <Field label="Where it goes">
            {(id) => (
              <Choice
                id={id}
                value={entry.position || "default"}
                options={POSITIONS}
                onChange={(position) =>
                  onChange({
                    position: position === "default" ? "" : (position as EntryForm["position"]),
                  })
                }
              />
            )}
          </Field>
        </div>
      </details>
      <div>
        <Button look="danger" onClick={onRemove}>
          <Trash2 className="size-4" aria-hidden />
          Delete this entry
        </Button>
      </div>
    </div>
  );
}
