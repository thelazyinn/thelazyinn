import type { JsonValue, Setting } from "@thelazyinn/sdk";
import { useEffect, useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { Button, Choice, Field, TextArea, TextInput, Toggle } from "../../ui/controls";
import { ErrorState, Loading } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";

function Row({
  field,
  value,
  set,
  secret,
  setSecret,
  isSaved,
}: {
  field: Setting;
  value: JsonValue | undefined;
  set: (value: JsonValue) => void;
  secret: string;
  setSecret: (text: string) => void;
  isSaved: boolean;
}) {
  if (field.kind === "toggle") {
    return <Toggle label={field.label} help={field.help} checked={value === true} onChange={set} />;
  }
  return (
    <Field
      label={field.label}
      help={
        field.kind === "secret"
          ? `${field.help ? `${field.help} ` : ""}Kept on this device and sent only to ${field.host}. It is never shown again.`
          : field.help
      }
    >
      {(id) => {
        switch (field.kind) {
          case "longText":
            return (
              <TextArea id={id} value={String(value ?? "")} onChange={(e) => set(e.target.value)} />
            );
          case "number":
            return (
              <TextInput
                id={id}
                type="number"
                min={field.min}
                max={field.max}
                value={value === undefined ? "" : String(value)}
                onChange={(e) => e.target.value !== "" && set(Number(e.target.value))}
              />
            );
          case "choice":
            return (
              <Choice
                id={id}
                value={String(value ?? "")}
                onChange={set}
                options={field.choices.map((c) => ({ value: c.value, label: c.label }))}
              />
            );
          case "secret":
            return (
              <TextInput
                id={id}
                type="password"
                autoComplete="off"
                placeholder={isSaved ? "Saved. Type to replace it." : ""}
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
              />
            );
          case "server":
            return (
              <TextInput
                id={id}
                inputMode="url"
                placeholder="http://192.168.1.20:8080"
                value={String(value ?? "")}
                onChange={(e) => set(e.target.value)}
              />
            );
          default:
            return (
              <TextInput
                id={id}
                value={String(value ?? "")}
                onChange={(e) => set(e.target.value)}
              />
            );
        }
      }}
    </Field>
  );
}

/** The fields an addon asks for. Keys are typed here and never read back. */
export function AddonSettings({ addonId }: { addonId: string }) {
  const query = useQuery("addons.settings", { addonId }, ["addons"]);
  const { attempt, toast } = useFeedback();
  const [values, setValues] = useState<Record<string, JsonValue>>({});
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [isBusy, setIsBusy] = useState(false);
  const data = query.data;
  useEffect(() => {
    if (data) setValues(data.values);
  }, [data]);

  if (query.error) return <ErrorState error={query.error} onRetry={() => void query.reload()} />;
  if (!data) return <Loading />;
  if (data.fields.length === 0)
    return <p className="text-label leading-normal text-muted">It has no settings.</p>;

  const save = async () => {
    setIsBusy(true);
    const ok = await attempt(() =>
      ask("addons.saveSettings", {
        addonId,
        values,
        secrets: Object.fromEntries(Object.entries(secrets).filter(([, text]) => text !== "")),
      }),
    );
    setIsBusy(false);
    if (ok) {
      setSecrets({});
      toast("Settings saved");
      void query.reload();
    }
  };
  const forget = (name: string) =>
    attempt(() => ask("addons.saveSettings", { addonId, values, secrets: { [name]: "" } })).then(
      (ok) => ok && void query.reload(),
    );

  return (
    <div className="flex flex-col gap-4">
      {data.fields.map((field) => (
        <div key={field.name} className="flex flex-col gap-1">
          <Row
            field={field}
            value={values[field.name]}
            set={(value) => setValues((all) => ({ ...all, [field.name]: value }))}
            secret={secrets[field.name] ?? ""}
            setSecret={(text) => setSecrets((all) => ({ ...all, [field.name]: text }))}
            isSaved={data.savedSecrets.includes(field.name)}
          />
          {field.kind === "secret" && data.savedSecrets.includes(field.name) && (
            <Button look="danger" className="self-start" onClick={() => void forget(field.name)}>
              Forget the saved key
            </Button>
          )}
        </div>
      ))}
      <Button look="primary" isBusy={isBusy} className="self-start" onClick={save}>
        Save
      </Button>
    </div>
  );
}
