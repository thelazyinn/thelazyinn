import { normalizePassphrase } from "../../lib/passphrase";
import { Field, TextInput } from "../../ui/controls";

/** The same least length the engine asks for. */
export const MIN_PASSWORD = 8;

const INPUT = {
  autoCapitalize: "none",
  autoCorrect: "off",
  autoComplete: "off",
  spellCheck: false,
} as const;

export type NewPassword = { own: string; again: string };
export const NO_PASSWORD: NewPassword = { own: "", again: "" };

/** The password the person chose, or what is wrong with it. */
export function readPassword({
  own,
  again,
}: NewPassword): { password: string } | { error: string } {
  if (own.trim().length < MIN_PASSWORD)
    return { error: `Use at least ${MIN_PASSWORD} characters.` };
  if (own !== again) return { error: "The two passwords don't match." };
  return { password: normalizePassphrase(own) };
}

/** Two fields for a new sync password. */
export function ChoosePassword({
  value,
  onChange,
}: {
  value: NewPassword;
  onChange: (next: NewPassword) => void;
}) {
  return (
    <>
      <Field
        label="Sync password"
        help={`At least ${MIN_PASSWORD} characters. You type it once on each new device. Nobody can recover it, but any device that already syncs can set a new one.`}
      >
        {(id) => (
          <TextInput
            id={id}
            type="password"
            value={value.own}
            onChange={(event) => onChange({ ...value, own: event.target.value })}
            {...INPUT}
          />
        )}
      </Field>
      <Field label="Sync password again">
        {(id) => (
          <TextInput
            id={id}
            type="password"
            value={value.again}
            onChange={(event) => onChange({ ...value, again: event.target.value })}
            {...INPUT}
          />
        )}
      </Field>
    </>
  );
}

/** Asks for the password that was chosen on another device. */
export function EnterPassword({
  value,
  onChange,
  help,
  label = "Sync password",
}: {
  value: string;
  onChange: (next: string) => void;
  help?: string;
  label?: string;
}) {
  return (
    <Field label={label} help={help}>
      {(id) => (
        <TextInput
          id={id}
          type="password"
          value={value}
          required
          onChange={(event) => onChange(event.target.value)}
          {...INPUT}
        />
      )}
    </Field>
  );
}
