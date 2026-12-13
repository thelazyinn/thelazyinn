import { Check, ChevronDown, LoaderCircle } from "lucide-react";
import { Select as RSelect, Slider as RSlider, Switch as RSwitch } from "radix-ui";
import type { ComponentProps, ReactNode } from "react";
import { useId } from "react";

export const cx = (...names: (string | false | null | undefined)[]): string =>
  names.filter(Boolean).join(" ");

type Look = "primary" | "soft" | "quiet" | "danger";
const LOOKS: Record<Look, string> = {
  primary: "bg-primary text-on-primary hover:opacity-90",
  soft: "bg-accent text-text hover:brightness-110",
  quiet: "text-text hover:bg-accent",
  danger: "text-danger hover:bg-danger/10",
};

export function Button({
  look = "soft",
  isBusy = false,
  className,
  children,
  disabled,
  ...rest
}: ComponentProps<"button"> & { look?: Look; isBusy?: boolean }) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || isBusy}
      className={cx(
        "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 md:min-h-9",
        LOOKS[look],
        className,
      )}
    >
      {isBusy && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

/** A button with only a picture. `label` is what a screen reader says and what hovering shows. */
export function IconButton({
  label,
  className,
  ...rest
}: ComponentProps<"button"> & { label: string }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      {...rest}
      className={cx(
        "inline-flex size-11 shrink-0 items-center justify-center rounded-xl text-muted transition hover:bg-accent hover:text-text disabled:cursor-not-allowed disabled:opacity-40 md:size-9 [&_svg]:size-5",
        className,
      )}
    />
  );
}

const FIELD =
  "w-full rounded-xl border border-line bg-bg px-3 text-base text-text placeholder:text-muted/70 disabled:opacity-50 md:text-sm";

export function Field({
  label,
  help,
  error,
  children,
}: {
  label: string;
  help?: ReactNode;
  error?: string;
  /** Gets the id that ties the label to the control. */
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children(id)}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : (
        help && <p className="text-sm text-muted">{help}</p>
      )}
    </div>
  );
}

export const TextInput = ({ className, ...rest }: ComponentProps<"input">) => (
  <input type="text" {...rest} className={cx(FIELD, "h-11 md:h-10", className)} />
);

export const TextArea = ({ className, ...rest }: ComponentProps<"textarea">) => (
  <textarea rows={4} {...rest} className={cx(FIELD, "resize-y py-2 leading-relaxed", className)} />
);

export function Toggle({
  label,
  help,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  help?: ReactNode;
  checked: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex min-h-11 items-center justify-between gap-4">
      <label htmlFor={id} className="flex-1 cursor-pointer">
        <span className="text-sm font-medium">{label}</span>
        {help && <span className="mt-0.5 block text-sm text-muted">{help}</span>}
      </label>
      <RSwitch.Root
        id={id}
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        className="h-6 w-11 shrink-0 rounded-full bg-line transition data-[state=checked]:bg-primary disabled:opacity-50"
      >
        <RSwitch.Thumb className="block size-5 translate-x-0.5 rounded-full bg-text transition-transform data-[state=checked]:translate-x-5.5 data-[state=checked]:bg-on-primary" />
      </RSwitch.Root>
    </div>
  );
}

export type Option = { value: string; label: string; hint?: string };
export function Choice({
  id,
  value,
  onChange,
  options,
  placeholder = "Choose…",
  label,
  disabled,
}: {
  id?: string;
  value: string | null;
  onChange: (value: string) => void;
  options: readonly Option[];
  placeholder?: string;
  /** For a choice without a visible label. */
  label?: string;
  disabled?: boolean;
}) {
  return (
    <RSelect.Root value={value ?? ""} onValueChange={onChange} disabled={disabled}>
      <RSelect.Trigger
        id={id}
        aria-label={label}
        className={cx(FIELD, "flex h-11 items-center justify-between gap-2 text-left md:h-10")}
      >
        <span className="truncate">
          <RSelect.Value placeholder={placeholder} />
        </span>
        <ChevronDown className="size-4 shrink-0 text-muted" aria-hidden />
      </RSelect.Trigger>
      <RSelect.Portal>
        <RSelect.Content
          position="popper"
          sideOffset={4}
          className="inn-fade z-50 max-h-(--radix-select-content-available-height) min-w-(--radix-select-trigger-width) max-w-[min(28rem,90vw)] overflow-hidden rounded-xl border border-line bg-card shadow-xl"
        >
          <RSelect.Viewport className="p-1">
            {options.map((option) => (
              <RSelect.Item
                key={option.value}
                value={option.value}
                className="flex min-h-11 items-center gap-2 rounded-lg px-3 py-1.5 text-sm outline-none data-highlighted:bg-accent md:min-h-9"
              >
                <span className="min-w-0 flex-1">
                  <RSelect.ItemText>{option.label}</RSelect.ItemText>
                  {option.hint && <span className="block text-xs text-muted">{option.hint}</span>}
                </span>
                <RSelect.ItemIndicator>
                  <Check className="size-4 text-primary" aria-hidden />
                </RSelect.ItemIndicator>
              </RSelect.Item>
            ))}
          </RSelect.Viewport>
        </RSelect.Content>
      </RSelect.Portal>
    </RSelect.Root>
  );
}

export function Range({
  id,
  label,
  value,
  onChange,
  onDone,
  min,
  max,
  step = 1,
}: {
  id?: string;
  label: string;
  value: number;
  onChange: (value: number) => void;
  /** When the user lets go. Save here, not on every step. */
  onDone?: (value: number) => void;
  min: number;
  max: number;
  step?: number;
}) {
  return (
    <RSlider.Root
      id={id}
      value={[value]}
      onValueChange={([next]) => next !== undefined && onChange(next)}
      onValueCommit={([next]) => next !== undefined && onDone?.(next)}
      min={min}
      max={max}
      step={step}
      className="relative flex h-11 w-full touch-none items-center md:h-8"
    >
      <RSlider.Track className="relative h-1.5 grow rounded-full bg-line">
        <RSlider.Range className="absolute h-full rounded-full bg-primary" />
      </RSlider.Track>
      <RSlider.Thumb
        aria-label={label}
        className="block size-5 rounded-full border-2 border-primary bg-bg"
      />
    </RSlider.Root>
  );
}

/** A few choices side by side, such as Light, Dark and Device. */
export function Segments({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly Option[];
}) {
  return (
    <fieldset className="flex gap-1 rounded-xl bg-bg p-1">
      <legend className="sr-only">{label}</legend>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={cx(
            "min-h-10 flex-1 rounded-lg px-3 text-sm font-medium transition md:min-h-8",
            option.value === value ? "bg-accent text-text" : "text-muted hover:text-text",
          )}
        >
          {option.label}
        </button>
      ))}
    </fieldset>
  );
}
