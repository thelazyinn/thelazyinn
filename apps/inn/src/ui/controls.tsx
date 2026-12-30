import { Select as BSelect } from "@base-ui/react/select";
import { Slider as BSlider } from "@base-ui/react/slider";
import { Switch as BSwitch } from "@base-ui/react/switch";
import { Tooltip as BTooltip } from "@base-ui/react/tooltip";
import { Check, ChevronDown, LoaderCircle } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { useId } from "react";
import { Glass } from "./glass";
import { SlidingPill } from "./motion";

export const cx = (...names: (string | false | null | undefined)[]): string =>
  names.filter(Boolean).join(" ");

type Look = "primary" | "tint" | "soft" | "quiet" | "danger";
const LOOKS: Record<Look, string> = {
  primary: "bg-primary text-on-primary shadow-[inset_0_1px_0_var(--inn-edge)] hover:opacity-92",
  tint: "bg-primary/12 text-primary hover:bg-primary/20",
  soft: "bg-accent text-text hover:brightness-110 touch:bg-fill",
  quiet: "text-text hover:bg-accent/70",
  danger: "text-danger hover:bg-danger/10",
};

type ButtonSize = "xs" | "sm" | "md" | "lg";
const BUTTON_SIZES: Record<ButtonSize, string> = {
  xs: "min-h-8 gap-1.5 rounded-button px-3 text-xs pointer-fine:min-h-7 relative touch:min-h-9 touch:px-3.5 touch:after:absolute touch:after:inset-x-0 touch:after:-inset-y-1 touch:text-label [&_svg]:size-3.5",
  sm: "min-h-10 gap-1.5 rounded-button px-3.5 text-label pointer-fine:min-h-8 touch:min-h-11 touch:px-4.5 [&_svg]:size-4",
  md: "min-h-11 gap-2 rounded-button px-4.5 text-sm pointer-fine:min-h-9 touch:min-h-11 touch:px-5 [&_svg]:size-4",
  lg: "min-h-12 gap-2 rounded-button px-6 text-sm pointer-fine:min-h-10.5 touch:min-h-13 touch:text-base [&_svg]:size-4.5",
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
        "inline-flex items-center justify-center whitespace-nowrap font-medium transition-[background-color,color,border-color,opacity,transform] active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100",
        BUTTON_SIZES[size],
        LOOKS[look],
        className,
      )}
    >
      {isBusy && <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden />}
      {children}
    </button>
  );
}

type IconSize = "xs" | "sm" | "md";
const ICON_SIZES: Record<IconSize, string> = {
  xs: "relative size-9 rounded-button after:absolute after:-inset-1 pointer-fine:size-7 pointer-fine:after:inset-0 [&_svg]:size-3.5 touch:[&_svg]:size-4.5",
  sm: "size-11 rounded-button pointer-fine:size-8 [&_svg]:size-4 touch:[&_svg]:size-5",
  md: "size-11 rounded-button pointer-fine:size-9 [&_svg]:size-[18px] touch:[&_svg]:size-5.5",
};

/** A button with only an icon. `label` is its accessible name and its tooltip. */
export function IconButton({
  label,
  size = "md",
  className,
  ...rest
}: ComponentProps<"button"> & { label: string; size?: IconSize }) {
  return (
    <BTooltip.Root>
      <BTooltip.Trigger
        render={
          <button
            type="button"
            aria-label={label}
            {...rest}
            className={cx(
              "inline-flex shrink-0 items-center justify-center text-muted transition-[background-color,color,opacity,transform] hover:bg-accent/80 hover:text-text active:scale-[0.95] disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100",
              ICON_SIZES[size],
              className,
            )}
          />
        }
      />
      <BTooltip.Portal>
        <BTooltip.Positioner sideOffset={6} collisionPadding={8} className="z-[60]">
          <BTooltip.Popup className="inn-popover pointer-events-none max-w-[16rem] rounded-part border border-hairline bg-card px-2 py-1 font-sans text-xs font-medium text-text shadow-[var(--shadow-float)]">
            {label}
          </BTooltip.Popup>
        </BTooltip.Positioner>
      </BTooltip.Portal>
    </BTooltip.Root>
  );
}

/** Makes tooltips wait before the first one and follow at once for its neighbours. */
export const Tooltips = ({ children }: { children: ReactNode }) => (
  <BTooltip.Provider delay={400}>{children}</BTooltip.Provider>
);

/** The track that holds `Tab`s. */
export const TAB_BAR =
  "flex gap-1 rounded-control border border-hairline bg-surface p-1 touch:gap-0 touch:rounded-panel touch:border-transparent touch:bg-fill touch:p-0.5";

const tabClass = (isCurrent: boolean) =>
  cx(
    "relative flex min-h-11 flex-1 items-center justify-center whitespace-nowrap rounded-part px-3 text-label font-medium transition-[color,scale] pointer-fine:min-h-8 touch:rounded-full touch:active:scale-[0.96]",
    isCurrent ? "text-text" : "text-muted hover:text-text",
  );

const tabFace = (isCurrent: boolean, layoutId: string, children: ReactNode) => (
  <>
    {isCurrent && <SlidingPill layoutId={layoutId} className="bg-raised shadow-sm" />}
    <span className="relative z-10">{children}</span>
  </>
);

type TabProps = { isCurrent: boolean; layoutId: string } & (
  | ({ href: string } & ComponentProps<"a">)
  | ({ href?: undefined } & ComponentProps<"button">)
);

/** One tab inside a `TAB_BAR`. */
export function Tab({ isCurrent, layoutId, ...rest }: TabProps) {
  return rest.href !== undefined ? (
    <a {...rest} className={tabClass(isCurrent)}>
      {tabFace(isCurrent, layoutId, rest.children)}
    </a>
  ) : (
    <button type="button" {...rest} className={tabClass(isCurrent)}>
      {tabFace(isCurrent, layoutId, rest.children)}
    </button>
  );
}

/** A filter for a list, such as All or Archived. */
export function Chip({ isOn, ...rest }: ComponentProps<"button"> & { isOn: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={isOn}
      {...rest}
      className={cx(
        "relative min-h-8 shrink-0 rounded-button border px-3 text-xs font-medium transition-[background-color,color,border-color,transform] after:absolute after:inset-x-0 after:-inset-y-1.5 active:scale-[0.97] pointer-fine:after:inset-y-0 touch:min-h-9.5 touch:border-transparent touch:px-4 touch:text-label",
        isOn
          ? "border-primary/50 bg-primary/12 text-text touch:bg-primary touch:text-on-primary"
          : "border-hairline text-muted hover:bg-accent/45 hover:text-text touch:bg-fill touch:text-text",
      )}
    />
  );
}

const FIELD =
  "w-full rounded-control border border-line-soft bg-bg px-3 text-base text-text placeholder:text-muted outline-none transition-[border-color] focus:border-primary disabled:opacity-40 pointer-fine:text-label touch:border-transparent touch:bg-fill touch:px-4 touch:focus:border-primary/60";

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
      <label htmlFor={id} className="text-label font-medium text-text touch:in-[.inn-card]:px-1.5">
        {label}
      </label>
      {children(id)}
      {error ? (
        <p role="alert" className="text-label text-danger touch:in-[.inn-card]:px-1.5">
          {error}
        </p>
      ) : (
        help && (
          <p className="text-label leading-normal text-muted touch:in-[.inn-card]:px-1.5">{help}</p>
        )
      )}
    </div>
  );
}

export const TextInput = ({ className, ...rest }: ComponentProps<"input">) => (
  <input
    type="text"
    {...rest}
    className={cx(FIELD, "h-11 pointer-fine:h-8 touch:h-12", className)}
  />
);

export const TextArea = ({ className, ...rest }: ComponentProps<"textarea">) => (
  <textarea
    rows={4}
    {...rest}
    className={cx(FIELD, "resize-y py-2 leading-relaxed touch:py-3", className)}
  />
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
    <div className="flex min-h-11 items-center justify-between gap-4 pointer-fine:min-h-10">
      <label
        htmlFor={id}
        className={
          isLabelHidden ? "sr-only" : "min-w-0 flex-1 cursor-pointer touch:in-[.inn-card]:pl-1.5"
        }
      >
        <span className="text-label font-medium text-text">{label}</span>
        {help && <span className="mt-0.5 block text-label leading-normal text-muted">{help}</span>}
      </label>
      <BSwitch.Root
        id={id}
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        className="group/switch relative inline-flex h-6 w-11 after:absolute after:-inset-x-1 after:-inset-y-2 pointer-fine:after:-inset-y-0.5 shrink-0 items-center rounded-full bg-line p-0.5 transition-[background-color] duration-(--inn-time-fade) data-[checked]:bg-primary disabled:opacity-40 touch:h-8 touch:w-14 touch:bg-text/15 touch:data-[checked]:bg-primary"
      >
        <BSwitch.Thumb className="block h-5 w-5 rounded-full bg-text shadow-xs transition-[translate,width,background-color] duration-(--inn-time-pop) ease-spring group-active/switch:w-6.5 data-[checked]:translate-x-5 data-[checked]:bg-on-primary data-[checked]:group-active/switch:translate-x-3.5 touch:size-7 touch:bg-knob touch:shadow-md touch:group-active/switch:w-8.5 touch:data-[checked]:translate-x-6 touch:data-[checked]:bg-knob touch:data-[checked]:group-active/switch:translate-x-4.5 motion-reduce:transition-none" />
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
  const highlightId = useId();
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
        className={cx(
          FIELD,
          "flex h-11 items-center justify-between gap-2 text-left pointer-fine:h-8 touch:h-12",
        )}
      >
        <span className="min-w-0 flex-1 truncate">
          <BSelect.Value placeholder={placeholder} />
        </span>
        <BSelect.Icon className="shrink-0 text-muted transition-transform duration-(--inn-time-pop) ease-spring data-[popup-open]:rotate-180 motion-reduce:transition-none">
          <ChevronDown className="size-4" aria-hidden />
        </BSelect.Icon>
      </BSelect.Trigger>
      <BSelect.Portal>
        <BSelect.Positioner sideOffset={4} alignItemWithTrigger={false} className="z-50">
          <BSelect.Popup
            render={
              <Glass isPanel plain="border border-hairline bg-card shadow-[var(--shadow-float)]" />
            }
            className="inn-popover max-h-(--available-height) min-w-(--anchor-width) max-w-[min(28rem,90vw)] rounded-card outline-none"
          >
            <BSelect.List className="relative isolate max-h-[min(18rem,var(--available-height))] overflow-y-auto rounded-card p-1 touch:p-1.5">
              {options.map((option) => (
                <BSelect.Item
                  key={option.value}
                  value={option.value}
                  className="relative flex min-h-10 cursor-pointer items-center gap-2 rounded-control px-2.5 py-1.5 text-sm outline-none select-none pointer-fine:min-h-8 pointer-fine:text-label touch:min-h-12 touch:px-3.5"
                  render={(props, state) => (
                    <div {...props}>
                      {state.highlighted && (
                        <SlidingPill layoutId={highlightId} className="-z-10" />
                      )}
                      {props.children}
                    </div>
                  )}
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
      <BSlider.Control className="flex h-11 w-full cursor-pointer items-center pointer-fine:h-7">
        <BSlider.Track className="relative h-1.5 w-full rounded-full bg-line-soft touch:bg-text/12">
          <BSlider.Indicator className="rounded-full bg-primary" />
          <BSlider.Thumb
            aria-label={label}
            className="size-4.5 rounded-full border-2 border-primary bg-bg shadow-xs transition-[scale] duration-(--inn-time-pop) ease-spring hover:scale-115 data-[dragging]:scale-135 motion-reduce:transition-none touch:h-6 touch:w-9 touch:border-transparent touch:bg-clip-border touch:bg-knob touch:shadow-md touch:data-[dragging]:scale-115 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          />
        </BSlider.Track>
      </BSlider.Control>
    </BSlider.Root>
  );
}

const choiceClass = (isOn: boolean) =>
  cx(
    "relative min-h-11 flex-1 whitespace-nowrap rounded-button border bg-surface px-3 text-label font-medium transition-[border-color,color,scale] active:scale-[0.97] pointer-fine:min-h-8 touch:border-transparent touch:bg-fill touch:px-2",
    isOn ? "z-1 border-transparent text-text" : "border-hairline text-muted hover:text-text",
  );

/** A few choices side by side, such as Light, Dark and Device, or tabs. The mark slides to the chosen one. */
export function Segments({
  label,
  value,
  onChange,
  options,
  kind = "radio",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly Option[];
  /** `tabs` when it switches what is shown under it. */
  kind?: "radio" | "tabs";
}) {
  const layoutId = useId();
  if (kind === "tabs")
    return (
      <div
        role="tablist"
        aria-label={label}
        className={cx(TAB_BAR, "min-w-0 flex-wrap touch:[&>button]:px-1.5")}
      >
        {options.map((option) => (
          <Tab
            key={option.value}
            layoutId={layoutId}
            isCurrent={option.value === value}
            role="tab"
            aria-selected={option.value === value}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </Tab>
        ))}
      </div>
    );
  return (
    <fieldset className="flex min-w-0 flex-wrap gap-1.5 touch:gap-2">
      <legend className="sr-only">{label}</legend>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          className={choiceClass(option.value === value)}
          onClick={() => onChange(option.value)}
        >
          {option.value === value && (
            <SlidingPill
              layoutId={layoutId}
              className="-inset-px! border border-primary bg-primary/12"
            />
          )}
          <span className="relative z-10">{option.label}</span>
        </button>
      ))}
    </fieldset>
  );
}
