import { Select as BSelect } from "@base-ui/react/select";
import { Slider as BSlider } from "@base-ui/react/slider";
import { Switch as BSwitch } from "@base-ui/react/switch";
import { Check, ChevronDown, LoaderCircle } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { useId } from "react";
import { SlidingPill } from "./motion";

export const cx = (...names: (string | false | null | undefined)[]): string =>
  names.filter(Boolean).join(" ");

type Look = "primary" | "soft" | "quiet" | "danger";
const LOOKS: Record<Look, string> = {
  primary: "bg-primary text-on-primary shadow-[inset_0_1px_0_oklch(1_0_0/0.18)] hover:opacity-92",
  soft: "bg-accent text-text hover:brightness-110",
  quiet: "text-text hover:bg-accent/70",
  danger: "text-danger hover:bg-danger/10",
};

type ButtonSize = "xs" | "sm" | "md" | "lg";
const BUTTON_SIZES: Record<ButtonSize, string> = {
  xs: "min-h-8 gap-1.5 rounded-lg px-2.5 text-xs md:min-h-7 [&_svg]:size-3.5",
  sm: "min-h-10 gap-1.5 rounded-lg px-3 text-[13px] md:min-h-8 [&_svg]:size-4",
  md: "min-h-11 gap-2 rounded-xl px-3.5 text-sm md:min-h-9 [&_svg]:size-4",
  lg: "min-h-12 gap-2 rounded-xl px-5 text-[15px] md:min-h-10.5 [&_svg]:size-4.5",
};

export function Button({
  look = "soft",
  size = "md",
  isBusy = false,
  className,
  children,
  disabled,
  ...rest
}: ComponentProps<"button"> & { look?: Look; size?: ButtonSize; isBusy?: boolean }) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || isBusy}
      className={cx(
        "inline-flex items-center justify-center font-medium transition-[background-color,color,border-color,opacity,transform] duration-150 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-45 disabled:active:scale-100",
        BUTTON_SIZES[size],
        LOOKS[look],
        className,
      )}
    >
      {isBusy && <LoaderCircle className="animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

type IconSize = "xs" | "sm" | "md";
const ICON_SIZES: Record<IconSize, string> = {
  xs: "relative size-7 rounded-lg after:absolute after:-inset-1.5 md:after:inset-0 [&_svg]:size-3.5",
  sm: "size-9 rounded-lg md:size-8 [&_svg]:size-4",
  md: "size-10 rounded-xl md:size-9 [&_svg]:size-[18px]",
};

/** A button with only an icon. `label` is used for accessibility and hover tooltip. */
export function IconButton({
  label,
  size = "md",
  className,
  ...rest
}: ComponentProps<"button"> & { label: string; size?: IconSize }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      {...rest}
      className={cx(
        "inline-flex shrink-0 items-center justify-center text-muted transition-[background-color,color,opacity,transform] duration-150 hover:bg-accent/80 hover:text-text active:scale-[0.95] disabled:cursor-not-allowed disabled:opacity-35 disabled:active:scale-100",
        ICON_SIZES[size],
        className,
      )}
    />
  );
}

const FIELD =
  "w-full rounded-xl border border-line-soft bg-bg px-3 text-base text-text placeholder:text-muted/65 outline-none transition-[border-color] duration-150 focus:border-primary disabled:opacity-50 md:text-sm";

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
      <label htmlFor={id} className="text-sm font-medium text-text">
        {label}
      </label>
      {children(id)}
      {error ? (
        <p role="alert" className="text-[13px] text-danger">
          {error}
        </p>
      ) : (
        help && <p className="text-[13px] leading-snug text-muted">{help}</p>
      )}
    </div>
  );
}

export const TextInput = ({ className, ...rest }: ComponentProps<"input">) => (
  <input type="text" {...rest} className={cx(FIELD, "h-11 md:h-9", className)} />
);

export const TextArea = ({ className, ...rest }: ComponentProps<"textarea">) => (
  <textarea rows={4} {...rest} className={cx(FIELD, "resize-y py-2 leading-relaxed", className)} />
);

export function Toggle({
  label,
  isLabelHidden = false,
  help,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  isLabelHidden?: boolean;
  help?: ReactNode;
  checked: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex min-h-10 items-center justify-between gap-4">
      <label htmlFor={id} className={isLabelHidden ? "sr-only" : "min-w-0 flex-1 cursor-pointer"}>
        <span className="text-sm font-medium text-text">{label}</span>
        {help && <span className="mt-0.5 block text-[13px] leading-snug text-muted">{help}</span>}
      </label>
      <BSwitch.Root
        id={id}
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        className="inline-flex h-6 w-11 shrink-0 items-center rounded-full bg-line p-0.5 transition-[background-color] duration-150 data-[checked]:bg-primary disabled:opacity-45"
      >
        <BSwitch.Thumb className="block size-5 rounded-full bg-text shadow-xs transition-[transform,background-color] duration-150 data-[checked]:translate-x-5 data-[checked]:bg-on-primary" />
      </BSwitch.Root>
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
  const items = Object.fromEntries(options.map((option) => [option.value, option.label]));
  return (
    <BSelect.Root
      value={value ?? null}
      items={items}
      onValueChange={(next) => {
        if (typeof next === "string") onChange(next);
      }}
      disabled={disabled}
    >
      <BSelect.Trigger
        id={id}
        aria-label={label}
        className={cx(FIELD, "flex h-11 items-center justify-between gap-2 text-left md:h-9")}
      >
        <span className="min-w-0 flex-1 truncate">
          <BSelect.Value placeholder={placeholder} />
        </span>
        <BSelect.Icon className="shrink-0 text-muted">
          <ChevronDown className="size-4" aria-hidden />
        </BSelect.Icon>
      </BSelect.Trigger>
      <BSelect.Portal>
        <BSelect.Positioner sideOffset={4} alignItemWithTrigger={false} className="z-50">
          <BSelect.Popup className="inn-popover max-h-(--available-height) min-w-(--anchor-width) max-w-[min(28rem,90vw)] overflow-hidden rounded-xl border border-hairline bg-card shadow-[var(--shadow-float)] outline-none">
            <BSelect.List className="max-h-72 overflow-y-auto p-1">
              {options.map((option) => (
                <BSelect.Item
                  key={option.value}
                  value={option.value}
                  className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm outline-none select-none data-[highlighted]:bg-accent md:min-h-8.5"
                >
                  <span className="min-w-0 flex-1">
                    <BSelect.ItemText>{option.label}</BSelect.ItemText>
                    {option.hint && <span className="block text-xs text-muted">{option.hint}</span>}
                  </span>
                  <BSelect.ItemIndicator>
                    <Check className="size-4 text-primary" aria-hidden />
                  </BSelect.ItemIndicator>
                </BSelect.Item>
              ))}
            </BSelect.List>
          </BSelect.Popup>
        </BSelect.Positioner>
      </BSelect.Portal>
    </BSelect.Root>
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
    <BSlider.Root
      id={id}
      value={value}
      onValueChange={(next) => {
        if (typeof next === "number") onChange(next);
      }}
      onValueCommitted={(next) => {
        if (typeof next === "number") onDone?.(next);
      }}
      min={min}
      max={max}
      step={step}
      className="relative flex w-full touch-none items-center"
    >
      <BSlider.Control className="flex h-10 w-full cursor-pointer items-center md:h-7">
        <BSlider.Track className="relative h-1.5 w-full rounded-full bg-line-soft">
          <BSlider.Indicator className="rounded-full bg-primary" />
          <BSlider.Thumb
            aria-label={label}
            className="size-4.5 rounded-full border-2 border-primary bg-bg shadow-xs transition-transform duration-150 hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          />
        </BSlider.Track>
      </BSlider.Control>
    </BSlider.Root>
  );
}

/** A few choices side by side, such as Light, Dark and Device, with a tactile sliding pill. */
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
  const layoutId = useId();
  return (
    <fieldset className="flex gap-1 rounded-xl border border-hairline bg-surface p-1">
      <legend className="sr-only">{label}</legend>
      {options.map((option) => {
        const isSelected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={isSelected}
            onClick={() => onChange(option.value)}
            className={cx(
              "relative min-h-9 flex-1 rounded-lg px-3 text-[13px] font-medium transition-[color] duration-150 md:min-h-8",
              isSelected ? "text-text" : "text-muted hover:text-text",
            )}
          >
            {isSelected && (
              <SlidingPill layoutId={layoutId} className="bg-card shadow-[var(--shadow-card)]" />
            )}
            <span className="relative z-10">{option.label}</span>
          </button>
        );
      })}
    </fieldset>
  );
}
