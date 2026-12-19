import type { ConnectionWithKey, Protocol } from "@thelazyinn/core";
import { ExternalLink } from "lucide-react";
import { type FormEvent, useState } from "react";
import { ask, platform, useQuery } from "../../lib/engine";
import { describeError, type ErrorText } from "../../lib/errors";
import { Button, Choice, Field, TextInput, Toggle } from "../../ui/controls";
import { Loading } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import {
  CUSTOM,
  isLocalAddress,
  KEY_PAGES,
  LOCAL_SERVICES,
  openPage,
  PROTOCOL_LABELS,
} from "./services";

type Outcome = { ok: true; models: number } | { ok: false; why: ErrorText };

/** Adds or changes a connection, saves it and tests it. `onDone` runs once a test has worked. */
export function ConnectionForm(props: {
  existing?: ConnectionWithKey;
  onDone: (id: string) => void;
  onCancel?: () => void;
}) {
  const { data: services } = useQuery("connections.services", undefined);
  // The service of a saved connection is worked out from the list, so the list has to be here.
  if (!services) return <Loading />;
  return <LoadedForm {...props} services={services} />;
}

const sameAddress = (a: string, b: string) =>
  a.trim().replace(/\/+$/, "").toLowerCase() === b.trim().replace(/\/+$/, "").toLowerCase();

type Service = { id: string; name: string; protocol: Protocol; baseUrl: string; usesKey: boolean };

function LoadedForm({
  existing,
  onDone,
  onCancel,
  services,
}: {
  existing?: ConnectionWithKey;
  onDone: (id: string) => void;
  onCancel?: () => void;
  services: readonly Service[];
}) {
  const { attempt, confirm } = useFeedback();
  const known = existing && services.find((row) => sameAddress(row.baseUrl, existing.baseUrl));
  const [serviceId, setServiceId] = useState<string | null>(
    existing ? (known?.id ?? CUSTOM) : null,
  );
  const [name, setName] = useState(existing?.name ?? "");
  const [baseUrl, setBaseUrl] = useState(existing?.baseUrl ?? "");
  const [protocol, setProtocol] = useState<Protocol>(existing?.protocol ?? "openai-completions");
  const [usesKey, setUsesKey] = useState(existing?.usesKey ?? true);
  const [key, setKey] = useState("");
  const [isReplacing, setIsReplacing] = useState(false);
  const [savedId, setSavedId] = useState(existing?.id);
  const [outcome, setOutcome] = useState<Outcome>();
  const [missing, setMissing] = useState<string>();
  const [isBusy, setIsBusy] = useState(false);

  const service = services.find((row) => row.id === serviceId);
  const hasKey = existing?.hasKey === true && usesKey && !isReplacing;
  const needsPicking = serviceId === null;

  const choose = (id: string) => {
    setServiceId(id);
    setOutcome(undefined);
    const next = services.find((row) => row.id === id);
    if (!next) {
      if (!existing) {
        setName("");
        setBaseUrl("");
      }
      return;
    }
    setName(next.name);
    setBaseUrl(next.baseUrl);
    setProtocol(next.protocol);
    setUsesKey(next.usesKey);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (usesKey && !hasKey && !key.trim()) {
      setMissing("Paste the key from the service.");
      return;
    }
    setMissing(undefined);
    setOutcome(undefined);
    setIsBusy(true);
    let id = savedId;
    const saved = await attempt(async () => {
      id = (
        await ask("connections.save", {
          id: savedId,
          name,
          protocol,
          baseUrl,
          usesKey,
          ...(key.trim() && usesKey && { key }),
        })
      ).id;
      setSavedId(id);
      setKey("");
      setIsReplacing(false);
    });
    if (saved && id) {
      try {
        const { models } = await ask("connections.test", { id });
        setOutcome({ ok: true, models });
        onDone(id);
      } catch (error) {
        setOutcome({ ok: false, why: describeError(error) });
      }
    }
    setIsBusy(false);
  };

  const removeKey = async () => {
    if (!existing) return;
    const yes = await confirm({
      title: "Remove the saved key?",
      text: "The key is deleted from this device. You can paste it again later.",
      yes: "Remove key",
      isDanger: true,
    });
    if (!yes) return;
    await attempt(async () => {
      await ask("connections.save", {
        id: existing.id,
        name,
        protocol,
        baseUrl,
        usesKey: false,
      });
      setUsesKey(false);
    });
  };

  const keyPage = serviceId ? KEY_PAGES[serviceId] : undefined;
  const isLocal = (serviceId && LOCAL_SERVICES.has(serviceId)) || isLocalAddress(baseUrl);

  const advanced = (
    <>
      <Field
        label="Address"
        help="The web address the service gives you, such as https://api.example.com/v1"
      >
        {(id) => (
          <TextInput
            id={id}
            type="url"
            inputMode="url"
            autoComplete="off"
            value={baseUrl}
            onChange={(event) => setBaseUrl(event.target.value)}
          />
        )}
      </Field>
      {(serviceId === CUSTOM || !service) && (
        <Field label="Kind of service">
          {(id) => (
            <Choice
              id={id}
              value={protocol}
              onChange={(value) => setProtocol(value as Protocol)}
              options={Object.entries(PROTOCOL_LABELS).map(([value, label]) => ({
                value,
                label,
              }))}
            />
          )}
        </Field>
      )}
      <Toggle label="This service needs a key" checked={usesKey} onChange={setUsesKey} />
    </>
  );

  return (
    <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
      {!existing && (
        <Field label="Service">
          {(id) => (
            <Choice
              id={id}
              value={serviceId}
              onChange={choose}
              placeholder="Choose a service"
              options={[
                ...services.map((row) => ({
                  value: row.id,
                  label: row.name,
                  hint: row.usesKey ? undefined : "Runs on your own computer",
                })),
                { value: CUSTOM, label: "Another service", hint: "Type its address yourself" },
              ]}
            />
          )}
        </Field>
      )}
      {!needsPicking && (
        <>
          <Field label="Name">
            {(id) => (
              <TextInput id={id} value={name} onChange={(event) => setName(event.target.value)} />
            )}
          </Field>
          {serviceId === CUSTOM || (existing && !service)
            ? advanced
            : existing && (
                <details className="rounded-xl border border-hairline p-3">
                  <summary className="cursor-pointer text-[13px] text-muted">Advanced</summary>
                  <div className="mt-3 flex flex-col gap-4">{advanced}</div>
                </details>
              )}
          {usesKey &&
            (hasKey ? (
              <div className="flex flex-col gap-2">
                <p className="text-sm">
                  A key is saved on this device. For safety it is never shown again.
                </p>
                <div className="flex gap-2">
                  <Button onClick={() => setIsReplacing(true)}>Replace key</Button>
                  <Button look="danger" onClick={() => void removeKey()}>
                    Remove key
                  </Button>
                </div>
              </div>
            ) : (
              <Field
                label={isReplacing ? "New key" : "Key"}
                error={missing}
                help={
                  keyPage ? (
                    <>
                      The key is stored only on this device.{" "}
                      <button
                        type="button"
                        onClick={() => openPage(keyPage)}
                        className="inline-flex items-center gap-1 text-primary underline"
                      >
                        Get a key at {service?.name}
                        <ExternalLink className="size-3" aria-hidden />
                      </button>
                    </>
                  ) : (
                    "The key is stored only on this device."
                  )
                }
              >
                {(id) => (
                  <TextInput
                    id={id}
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    value={key}
                    onChange={(event) => setKey(event.target.value)}
                  />
                )}
              </Field>
            ))}
          {isLocal && <LocalNotes serviceId={serviceId} />}
          {outcome &&
            (outcome.ok ? (
              <p role="status" className="text-sm text-primary">
                Connected. The service offers {outcome.models} model
                {outcome.models === 1 ? "" : "s"}.
              </p>
            ) : (
              <div role="alert" className="rounded-xl border border-danger/50 p-3 text-sm">
                <p className="font-medium text-danger">{outcome.why.title}</p>
                {outcome.why.help && <p className="mt-0.5">{outcome.why.help}</p>}
                {outcome.why.service && (
                  <p className="mt-1 break-words text-muted">
                    The service said: {outcome.why.service}
                  </p>
                )}
              </div>
            ))}
          <div className="flex flex-wrap justify-end gap-2">
            {onCancel && (
              <Button look="quiet" onClick={onCancel}>
                {outcome?.ok ? "Close" : "Cancel"}
              </Button>
            )}
            <Button type="submit" look="primary" isBusy={isBusy}>
              {existing || savedId ? "Save and test" : "Connect"}
            </Button>
          </div>
        </>
      )}
    </form>
  );
}

function LocalNotes({ serviceId }: { serviceId: string | null }) {
  const isWeb = platform.target === "web";
  return (
    <div className="rounded-xl bg-bg p-3 text-sm text-muted">
      <p>Plain http addresses work only for this device and your home network.</p>
      {isWeb && (
        <p className="mt-1">
          In a browser, a program on your computer must allow requests from web pages.
          {serviceId === "ollama" && " For Ollama, set OLLAMA_ORIGINS to this site's address."}
          {serviceId === "lmstudio" && " In LM Studio, turn on Enable CORS in the server settings."}
          {serviceId === "koboldcpp" && " KoboldCpp allows this by default."}
          {!LOCAL_SERVICES.has(serviceId ?? "") &&
            " Look for a setting called CORS or allowed origins."}{" "}
          The desktop app doesn't need this.
        </p>
      )}
    </div>
  );
}
