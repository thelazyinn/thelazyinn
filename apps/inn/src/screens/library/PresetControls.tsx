import type { LayeredPresetResult } from "@thelazyinn/core";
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
  defaults,
  layered,
  switches,
  onToggleAddon,
  mature,
  onChange,
}: {
  preset: PresetV1;
  values: PresetControlValues;
  defaults?: PresetControlValues;
  layered?: LayeredPresetResult;
  switches?: readonly { addonId: string; addonName: string; isEnabled: boolean }[];
  onToggleAddon?: (addonId: string, enabled: boolean) => void;
  /** Whether mature content is on, and who in the story keeps sexual scenes off. */
  mature?: {
    isOn: boolean;
    under18: readonly string[];
    unchecked: readonly string[];
  };
  onChange: (values: PresetControlValues) => void;
}) {
  const merged = defaults ? { ...defaults, ...values } : values;
  const resolved = resolveValues(preset, merged);
  const under18 = mature?.isOn ? mature.under18 : [];
  const isAllowed = mature?.isOn === true && under18.length === 0;
  const hidden = hiddenParts(preset, merged, isAllowed);
  const hidesMature = hidden.sections.size > hiddenParts(preset, merged).sections.size;
  const isKeptOff = under18.length > 0 && hidesMature;
  const set = (id: string, value: PresetControlValue) => onChange({ ...values, [id]: value });
  const sections = preset.sections.filter(
    (section) =>
      !hidden.sections.has(section.id) &&
      section.controls.some((control) => !hidden.controls.has(control.id)),
  );
  const switchByAddon = new Map((switches ?? []).map((s) => [s.addonId, s]));
  const shownAddonSwitches = new Set<string>();
  for (const section of sections) {
    const owner = layered?.addedSectionAddons[section.id];
    if (owner) shownAddonSwitches.add(owner.addonId);
  }
  const extraSwitches = (switches ?? []).filter((s) => !shownAddonSwitches.has(s.addonId));

  if (sections.length === 0 && extraSwitches.length === 0) {
    return (
      <p className="text-label leading-normal text-muted">
        This preset has no settings of its own.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {sections.map((section) => {
        const owner = layered?.addedSectionAddons[section.id];
        const addonSwitch = owner ? switchByAddon.get(owner.addonId) : undefined;
        return (
          <details
            key={section.id}
            open={!section.collapsedByDefault}
            className="group rounded-panel border border-line bg-card shadow-[var(--shadow-card)]"
          >
            <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 py-2 [&::-webkit-details-marker]:hidden">
              <ChevronRight
                className="size-4 shrink-0 text-muted transition-transform duration-(--inn-time-pop) ease-spring group-open:rotate-90 motion-reduce:transition-none"
                aria-hidden
              />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold">{section.title}</span>
                  {owner && (
                    <span className="rounded-part bg-accent px-2 py-0.5 text-tiny font-medium text-muted">
                      {owner.name}
                    </span>
                  )}
                </span>
                {section.description && (
                  <span className="block text-label leading-normal text-muted">
                    {section.description}
                  </span>
                )}
              </span>
              {addonSwitch && onToggleAddon && (
                // biome-ignore lint/a11y/useKeyWithClickEvents: stops summary toggle when switching addon
                // biome-ignore lint/a11y/noStaticElementInteractions: stops summary toggle when switching addon
                <span className="shrink-0" onClick={(e) => e.stopPropagation()}>
                  <Toggle
                    label="Use in preset"
                    checked={addonSwitch.isEnabled}
                    onChange={(enabled) => onToggleAddon(addonSwitch.addonId, enabled)}
                  />
                </span>
              )}
            </summary>
            <div className="flex flex-col gap-5 px-4 pt-1 pb-4">
              {section.controls
                .filter((control) => !hidden.controls.has(control.id))
                .map((control) => {
                  const controlOwner = layered?.addedControlAddons[control.id];
                  const hiddenBy = layered?.hiddenControls[control.id];
                  const hiddenOpts = layered?.hiddenOptions[control.id];
                  const lineEdits = (layered?.lineChanges ?? []).filter(
                    (c) =>
                      c.how !== "hide" &&
                      (c.target === control.id || c.target.startsWith(`${control.id}:`)),
                  );
                  return (
                    <div key={control.id} className="flex flex-col gap-1.5">
                      {(controlOwner && !owner) || hiddenBy?.length ? (
                        <div className="flex flex-wrap items-center gap-1.5 text-tiny text-muted">
                          {controlOwner && !owner && (
                            <span className="rounded-part bg-accent px-2 py-0.5 font-medium">
                              From {controlOwner.name}
                            </span>
                          )}
                          {hiddenBy?.length ? (
                            <span className="rounded-part bg-accent px-2 py-0.5 font-medium">
                              Hidden from prompt by {hiddenBy.map((a) => a.name).join(", ")}
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                      <ControlView
                        control={control}
                        hiddenOptions={hiddenOpts}
                        value={resolved.get(control.id) ?? control.defaultValue}
                        onChange={(value) => set(control.id, value)}
                      />
                      {lineEdits.length > 0 && (
                        <ul className="flex flex-col gap-1 pl-0.5 text-xs text-muted">
                          {lineEdits.map((edit) => {
                            const colon = edit.target.indexOf(":");
                            const optValue = colon >= 0 ? edit.target.slice(colon + 1) : undefined;
                            const optLabel =
                              optValue && "options" in control
                                ? control.options.find((o) => o.value === optValue)?.label
                                : undefined;
                            const verb =
                              edit.how === "replace"
                                ? "Replaced"
                                : edit.how === "prepend"
                                  ? "Prepended"
                                  : "Added";
                            return (
                              <li
                                key={`${edit.addonId}-${edit.target}-${edit.how}-${edit.text ?? ""}`}
                                className="rounded-part bg-surface/60 px-2.5 py-1.5"
                              >
                                <span className="font-medium text-text">
                                  {verb}
                                  {optLabel ? ` to “${optLabel}”` : ""} by {edit.addonName}:
                                </span>{" "}
                                {edit.text}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  );
                })}
            </div>
          </details>
        );
      })}
      {isKeptOff && (
        <p className="px-1 text-label leading-normal text-muted">
          Sexual scenes are off in this story, because the card or persona of {under18.join(", ")}{" "}
          reads as if someone is under 18.
        </p>
      )}
      {isAllowed && merged.nsfw === true && mature.unchecked.length > 0 && (
        <p className="px-1 text-label leading-normal text-muted">
          Sexual scenes stay off until the app has checked {mature.unchecked.join(", ")} for age.
          That needs card checks to be on in Settings, Writing, and a model that answers.
        </p>
      )}
      {extraSwitches.length > 0 && onToggleAddon && (
        <div className="flex flex-col gap-2">
          {extraSwitches.map((sw) => (
            <div
              key={sw.addonId}
              className="flex items-center justify-between gap-3 rounded-card border border-line bg-card px-4 py-2 shadow-[var(--shadow-card)] touch:py-3"
            >
              <div className="min-w-0">
                <span className="block truncate text-sm font-semibold">{sw.addonName}</span>
                <span className="block text-xs text-muted">
                  {sw.isEnabled ? "Addon additions active" : "Off for this preset"}
                </span>
              </div>
              <Toggle
                label="Use in preset"
                checked={sw.isEnabled}
                onChange={(enabled) => onToggleAddon(sw.addonId, enabled)}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const texts = (value: PresetControlValue): readonly string[] =>
  Array.isArray(value) ? (value as readonly string[]) : [];

function ControlView({
  control,
  hiddenOptions,
  value,
  onChange,
}: {
  control: PresetControl;
  hiddenOptions?: Readonly<Record<string, readonly { addonId: string; name: string }[]>>;
  value: PresetControlValue;
  onChange: (value: PresetControlValue) => void;
}) {
  const optionHint = (optValue: string, desc: string | undefined) => {
    const by = hiddenOptions?.[optValue];
    if (!by?.length) return desc;
    const note = `Hidden from prompt by ${by.map((a) => a.name).join(", ")}`;
    return desc ? `${desc} · ${note}` : note;
  };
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
    <label htmlFor={id} className="text-label font-medium">
      {control.label}
    </label>
  );
  const help = control.description && (
    <p className="text-label leading-normal text-muted">{control.description}</p>
  );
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
              hint: optionHint(o.value, o.description),
            }))}
          />
          {help}
        </div>
      );
    case "radio":
      return (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="text-label font-medium">{control.label}</legend>
          {help}
          {control.options.map((option) => (
            <OptionRow
              key={option.value}
              type="radio"
              name={id}
              checked={value === option.value}
              label={option.label}
              hint={optionHint(option.value, option.description)}
              onChange={() => onChange(option.value)}
            />
          ))}
        </fieldset>
      );
    case "checklist": {
      const chosen = texts(value);
      return (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="text-label font-medium">{control.label}</legend>
          {help}
          {control.options.map((option) => (
            <OptionRow
              key={option.value}
              type="checkbox"
              name={id}
              checked={chosen.includes(option.value)}
              label={option.label}
              hint={optionHint(option.value, option.description)}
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
                className="h-11 w-24 rounded-control border border-line bg-bg px-2 text-right text-base pointer-fine:h-8 pointer-fine:text-label touch:h-12 touch:border-transparent touch:bg-fill"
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
        "flex min-h-11 cursor-pointer items-start gap-3 rounded-control border px-3 py-2 touch:px-4 touch:py-3",
        checked ? "border-primary bg-primary/12" : "border-line",
      )}
    >
      <input
        type={type}
        name={name}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="inn-check mt-0.5"
      />
      <span className="min-w-0 flex-1">
        <span className="block text-label font-medium">{label}</span>
        {hint && <span className="block text-xs leading-normal text-muted">{hint}</span>}
      </span>
    </label>
  );
}
