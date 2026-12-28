import { cx } from "../../ui/controls";
import { Glass } from "../../ui/glass";

export type TriggerOption = { id: string; label: string; hint?: string };

/** The list that opens above the message box for `/`, `#` and `@`. */
export function TriggerMenu({
  id,
  title,
  options,
  active,
  onPick,
}: {
  id: string;
  title: string;
  options: TriggerOption[];
  active: number;
  onPick: (option: TriggerOption) => void;
}) {
  return (
    <Glass
      isPanel
      plain="border border-line bg-card shadow-[var(--shadow-float)]"
      className="absolute inset-x-3 bottom-full z-20 mb-1 rounded-card md:right-auto md:w-[24rem]"
    >
      <p className="px-3 pt-2 pb-1 text-xs font-medium text-muted">{title}</p>
      <div id={id} role="listbox" aria-label={title} className="max-h-56 overflow-y-auto p-1">
        {options.map((option, index) => (
          <div
            key={option.id}
            id={`${id}-${index}`}
            role="option"
            aria-selected={index === active}
            tabIndex={-1}
            onMouseDown={(event) => {
              event.preventDefault();
              onPick(option);
            }}
            className={cx(
              "flex min-h-11 cursor-pointer flex-col justify-center rounded-control px-3 py-1 text-sm pointer-fine:min-h-9",
              index === active && "bg-accent",
            )}
          >
            <span className="truncate font-medium">{option.label}</span>
            {option.hint && <span className="truncate text-xs text-muted">{option.hint}</span>}
          </div>
        ))}
      </div>
    </Glass>
  );
}
