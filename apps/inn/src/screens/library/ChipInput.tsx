import { X } from "lucide-react";
import { useState } from "react";
import { TextInput } from "../../ui/controls";

/** Words typed one at a time, each shown as a chip. Enter or a comma adds it. */
export function ChipInput({
  id,
  label,
  value,
  onChange,
  placeholder,
  maxItems,
}: {
  id?: string;
  label: string;
  value: readonly string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
  maxItems?: number;
}) {
  const [typed, setTyped] = useState("");
  const add = (text: string) => {
    const words = text
      .split(",")
      .map((word) => word.trim())
      .filter((word) => word && !value.includes(word));
    setTyped("");
    if (words.length > 0) onChange([...value, ...words].slice(0, maxItems));
  };
  const isFull = maxItems !== undefined && value.length >= maxItems;
  return (
    <div className="flex flex-col gap-2">
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {value.map((word) => (
            <li
              key={word}
              className="flex items-center gap-1 rounded-button bg-accent py-0.5 pr-0.5 pl-3 text-label"
            >
              <span className="break-all">{word}</span>
              <button
                type="button"
                aria-label={`Remove ${word}`}
                onClick={() => onChange(value.filter((other) => other !== word))}
                className="flex size-8 items-center justify-center rounded-part touch:rounded-full text-muted hover:text-text pointer-fine:size-6"
              >
                <X className="size-4" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <TextInput
        id={id}
        aria-label={id ? undefined : label}
        value={typed}
        disabled={isFull}
        placeholder={placeholder}
        onChange={(event) => {
          const next = event.target.value;
          if (next.includes(",")) add(next);
          else setTyped(next);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            add(typed);
          } else if (event.key === "Backspace" && !typed && value.length > 0) {
            onChange(value.slice(0, -1));
          }
        }}
        onBlur={() => add(typed)}
      />
    </div>
  );
}
