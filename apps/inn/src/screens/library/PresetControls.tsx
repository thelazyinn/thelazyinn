import type {
  PresetControl,
  PresetControlValue,
  PresetControlValues,
  PresetV1,
} from "@thelazyinn/sdk";
import { ChevronRight } from "lucide-react";
import { useId } from "react";
import { Choice, cx, Range, TextArea, TextInput, Toggle } from "../../ui/controls";
import { ChipInput } from "./ChipInput";
import { hiddenParts, resolveValues } from "./presetLogic";

/** The simple controls of a preset, as the user sees them. `values` holds what they changed. */
export function PresetControls({
  preset,
  values,
  onChange,
}: {
  preset: PresetV1;
  values: PresetControlValues;
  onChange: (values: PresetControlValues) => void;
}) {
  const resolved = resolveValues(preset, values);
  const hidden = hiddenParts(preset, values);
  const set = (id: string, value: PresetControlValue) => onChange({ ...values, [id]: value });
  const sections = preset.sections.filter(
    (section) =>
      !hidden.sections.has(section.id) &&
      section.controls.some((control) => !hidden.controls.has(control.id)),
  );
  if (sections.length === 0) {
    return <p className="text-sm text-muted">This preset has no settings of its own.</p>;
  }
  return (
    <div className="flex flex-col gap-3">
      {sections.map((section) => (
        <details
          key={section.id}
          open={!section.collapsedByDefault}
          className="group rounded-2xl border border-line bg-card"
        >
          <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 py-2 [&::-webkit-details-marker]:hidden">
            <ChevronRight
              className="size-4 shrink-0 text-muted transition group-open:rotate-90"
              aria-hidden
            />
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">{section.title}</span>
              {section.description && (
                <span className="block text-sm text-muted">{section.description}</span>
              )}
            </span>
          </summary>
          <div className="flex flex-col gap-5 px-4 pt-1 pb-4">
            {section.controls
              .filter((control) => !hidden.controls.has(control.id))
              .map((control) => (
                <ControlView
                  key={control.id}
                  control={control}
                  value={resolved.get(control.id) ?? control.defaultValue}
                  onChange={(value) => set(control.id, value)}
                />
              ))}
          </div>
        </details>
      ))}
    </div>
  );
}

const texts = (value: PresetControlValue): readonly string[] =>
  Array.isArray(value) ? (value as readonly string[]) : [];

function ControlView({
  control,
  value,
  onChange,
}: {
  control: PresetControl;
  value: PresetControlValue;
  onChange: (value: PresetControlValue) => void;
}) {
  const id = useId();
  if (control.type === "toggle") {
    return (
      <Toggle
        label={control.label}
        help={control.description}
        checked={value === true}
        onChange={onChange}
      />
    );
  }
  const label = (
    <label htmlFor={id} className="text-sm font-medium">
      {control.label}
    </label>
  );
  const help = control.description && <p className="text-sm text-muted">{control.description}</p>;
  switch (control.type) {
    case "select":
      return (
        <div className="flex flex-col gap-1.5">
          {label}
          <Choice
            id={id}
            value={String(value)}
            onChange={onChange}
            options={control.options.map((o) => ({
              value: o.value,
              label: o.label,
              hint: o.description,
            }))}
          />
          {help}
        </div>
      );
    case "radio":
      return (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="text-sm font-medium">{control.label}</legend>
          {help}
          {control.options.map((option) => (
            <OptionRow
              key={option.value}
              type="radio"
              name={id}
              checked={value === option.value}
              label={option.label}
              hint={option.description}
              onChange={() => onChange(option.value)}
            />
          ))}
        </fieldset>
      );
    case "checklist": {
      const chosen = texts(value);
      return (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="text-sm font-medium">{control.label}</legend>
          {help}
          {control.options.map((option) => (
            <OptionRow
              key={option.value}
              type="checkbox"
              name={id}
              checked={chosen.includes(option.value)}
              label={option.label}
              hint={option.description}
              onChange={(on) =>
                onChange(
                  on ? [...chosen, option.value] : chosen.filter((item) => item !== option.value),
                )
              }
            />
          ))}
        </fieldset>
      );
    }
    case "slider": {
      const number = typeof value === "number" ? value : control.defaultValue;
      return (
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-3">
            {label}
            <span className="flex items-center gap-1.5">
              <input
                id={id}
                type="number"
                min={control.min}
                max={control.max}
                step={control.step}
                value={number}
                onChange={(event) => {
                  const next = event.target.valueAsNumber;
                  if (Number.isFinite(next)) {
                    onChange(Math.min(control.max, Math.max(control.min, next)));
                  }
                }}
                className="h-11 w-24 rounded-xl border border-line bg-bg px-2 text-right text-base md:h-9 md:text-sm"
              />
              {control.unit && <span className="text-sm text-muted">{control.unit}</span>}
            </span>
          </div>
          <Range
            label={control.label}
            value={number}
            onChange={onChange}
            min={control.min}
            max={control.max}
            step={control.step}
          />
          {help}
        </div>
      );
    }
    case "text":
      return (
        <div className="flex flex-col gap-1.5">
          {label}
          {control.multiline ? (
            <TextArea
              id={id}
              value={String(value)}
              maxLength={control.maxLength}
              placeholder={control.placeholder}
              onChange={(event) => onChange(event.target.value)}
            />
          ) : (
            <TextInput
              id={id}
              value={String(value)}
              maxLength={control.maxLength}
              placeholder={control.placeholder}
              onChange={(event) => onChange(event.target.value)}
            />
          )}
          {help}
        </div>
      );
    case "tags":
      return (
        <div className="flex flex-col gap-1.5">
          {label}
          <ChipInput
            id={id}
            label={control.label}
            value={texts(value)}
            onChange={onChange}
            placeholder={control.placeholder ?? "Type a word and press Enter"}
            maxItems={control.maxItems}
          />
          {help}
        </div>
      );
  }
}

function OptionRow({
  type,
  name,
  checked,
  label,
  hint,
  onChange,
}: {
  type: "radio" | "checkbox";
  name: string;
  checked: boolean;
  label: string;
  hint?: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label
      className={cx(
        "flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border px-3 py-2",
        checked ? "border-primary bg-accent" : "border-line",
      )}
    >
      <input
        type={type}
        name={name}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-1 size-4 accent-(--inn-primary)"
      />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{label}</span>
        {hint && <span className="block text-sm text-muted">{hint}</span>}
      </span>
    </label>
  );
}
