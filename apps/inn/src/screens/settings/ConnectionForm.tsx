import type { Ability, ConnectionWithKey, Protocol } from "@thelazyinn/core";
import { ChevronLeft, ExternalLink, Search } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { ask, platform, useQuery } from "../../lib/engine";
import { describeError, type ErrorText } from "../../lib/errors";
import { openGuide, openPage } from "../../lib/guides";
import { Button, Chip, Choice, Field, TextInput, Toggle } from "../../ui/controls";
import { Loading } from "../../ui/layout";
import { CancelButton, useFeedback, useKeepsText } from "../../ui/overlays";
import { ABILITY_LABELS, abilityWords, findServices } from "./abilities";
import {
  CUSTOM,
  isLocalAddress,
  PROTOCOL_LABELS,
  projectIn,
  VERTEX,
  withProject,
} from "./services";

/** Adds or changes a connection, saves it and tests it. `onDone` runs once a test has worked. */
export function ConnectionForm(props: {
  existing?: ConnectionWithKey;
  onDone: (id: string, models: number) => void;
  canCancel?: boolean;
}) {
  const { data: services } = useQuery("connections.services", undefined);
  if (!services) return <Loading />;
  return <LoadedForm {...props} services={services} />;
}

type Service = {
  id: string;
  name: string;
  protocol: Protocol;
  baseUrl: string;
  usesKey: boolean;
  isLocal: boolean;
  keyPage: string | null;
  isUntried: boolean;
  can: Ability[];
};

const originOf = (address: string) =>
  URL.canParse(address.trim()) ? new URL(address.trim()).origin : address.trim();

function LoadedForm({
  existing,
  onDone,
  canCancel,
  services,
}: {
  existing?: ConnectionWithKey;
  onDone: (id: string, models: number) => void;
  canCancel?: boolean;
  services: readonly Service[];
}) {
  const { attempt, confirm } = useFeedback();
  const [serviceId, setServiceId] = useState<string | null>(existing?.service ?? null);
  const [name, setName] = useState(existing?.name ?? "");
  const [baseUrl, setBaseUrl] = useState(existing?.baseUrl ?? "");
  const [protocol, setProtocol] = useState<Protocol>(existing?.protocol ?? "openai-completions");
  const [usesKey, setUsesKey] = useState(existing?.usesKey ?? true);
  const [key, setKey] = useState("");
  const [isReplacing, setIsReplacing] = useState(false);
  const [savedId, setSavedId] = useState(existing?.id);
  const [problem, setProblem] = useState<ErrorText>();
  const [missing, setMissing] = useState<string>();
  const [isBusy, setIsBusy] = useState(false);
  const [hasLeftText, setHasLeftText] = useState(false);
  useKeepsText(serviceId === null && hasLeftText);
  const isShown = useRef(true);
  useEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
    };
  }, []);

  const service = services.find((row) => row.id === serviceId);
  // A key belongs to one server, so saving another address lets go of it.
  const isMoved =
    existing !== undefined &&
    (originOf(existing.baseUrl) !== originOf(baseUrl) || existing.protocol !== protocol);
  const hasKey = existing?.hasKey === true && usesKey && !isReplacing && !isMoved;

  const choose = (id: string) => {
    setServiceId(id);
    setProblem(undefined);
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

  const showServices = () => {
    setHasLeftText(
      key.trim() !== "" || name !== (service?.name ?? "") || baseUrl !== (service?.baseUrl ?? ""),
    );
    setServiceId(null);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (usesKey && !hasKey && !key.trim()) {
      setMissing(
        isMoved && existing?.hasKey
          ? "The address changed, so paste the key again."
          : "Paste the key from the service.",
      );
      return;
    }
    setMissing(undefined);
    setProblem(undefined);
    setIsBusy(true);
    let id = savedId;
    const saved = await attempt(async () => {
      id = (
        await ask("connections.save", {
          id: savedId,
          name,
          service: serviceId ?? undefined,
          protocol,
          baseUrl,
          usesKey,
          ...(key.trim() && usesKey && { key }),
        })
      ).id;
      setSavedId(id);
    });
    if (saved && id) {
      try {
        const { models } = await ask("connections.test", { id });
        // A form that was closed in the meantime must not close the next one.
        if (isShown.current) {
          setKey("");
          setIsReplacing(false);
          onDone(id, models);
        }
      } catch (error) {
        setProblem(describeError(error));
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
        service: serviceId ?? undefined,
        protocol,
        baseUrl,
        usesKey: false,
      });
      setUsesKey(false);
    });
  };

  const keyPage = service?.keyPage;
  const isLocal = service?.isLocal || isLocalAddress(baseUrl);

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

  if (serviceId === null) {
    return <ServiceList services={services} onPick={choose} canCancel={canCancel} />;
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
      {!existing && !savedId && (
        <Button look="quiet" size="sm" className="self-start" onClick={showServices}>
          <ChevronLeft aria-hidden />
          All services
        </Button>
      )}
      <Field label="Name">
        {(id) => (
          <TextInput id={id} value={name} onChange={(event) => setName(event.target.value)} />
        )}
      </Field>
      {serviceId === CUSTOM || (existing && !service)
        ? advanced
        : existing && (
            <details className="rounded-control border border-hairline p-3 touch:p-4">
              <summary className="cursor-pointer text-label text-muted">Advanced</summary>
              <div className="mt-3 flex flex-col gap-4">{advanced}</div>
            </details>
          )}
      {serviceId === VERTEX && !hasKey && (
        <p className="text-label leading-normal text-muted">
          This key takes a few more steps than most.{" "}
          <button
            type="button"
            onClick={() => openGuide("vertex-ai")}
            className="inline-flex items-center gap-1 text-primary underline"
          >
            Follow them in the guide
            <ExternalLink className="size-3" aria-hidden />
          </button>
        </p>
      )}
      {usesKey &&
        (hasKey ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm">
              A key is saved on this device. For safety it is never shown again.
            </p>
            <div className="flex flex-wrap gap-2">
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
      {serviceId === VERTEX && (
        <Field
          label="Google Cloud project"
          help="The project's ID or number, from the Google Cloud console. Without it Google picks a region by itself, where some models are missing."
        >
          {(id) => (
            <TextInput
              id={id}
              autoComplete="off"
              spellCheck={false}
              value={projectIn(baseUrl)}
              onChange={(event) => setBaseUrl(withProject(baseUrl, event.target.value))}
            />
          )}
        </Field>
      )}
      {isLocal && <LocalNotes serviceId={serviceId} />}
      {service?.isUntried && (
        <p className="text-label leading-normal text-muted">
          This one was built from {service.name}'s documentation and hasn't been tried with the real
          one yet. If something doesn't work, please report it on GitHub.
        </p>
      )}
      {problem && (
        <div role="alert" className="rounded-control border border-danger/50 p-3 text-sm touch:p-4">
          <p className="font-medium text-danger">{problem.title}</p>
          {problem.help && <p className="mt-0.5">{problem.help}</p>}
          {problem.service && (
            <p className="mt-1 break-words text-muted">The service said: {problem.service}</p>
          )}
        </div>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {canCancel && <CancelButton />}
        <Button type="submit" look="primary" isBusy={isBusy}>
          {isBusy ? "Connecting…" : existing || savedId ? "Save and connect" : "Connect"}
        </Button>
      </div>
    </form>
  );
}

function ServiceList({
  services,
  onPick,
  canCancel,
}: {
  services: readonly Service[];
  onPick: (id: string) => void;
  canCancel?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [ability, setAbility] = useState<Ability | null>(null);
  const abilities = [...new Set(services.flatMap((row) => row.can))];
  const found = findServices(services, query, ability);
  return (
    <div className="flex flex-col gap-3">
      <div className="relative">
        <Search
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted touch:left-4 touch:size-4.5"
          aria-hidden
        />
        <TextInput
          type="search"
          aria-label="Search services"
          placeholder="Search services"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="pl-9 touch:pl-11"
        />
      </div>
      <fieldset className="flex flex-wrap gap-2">
        <legend className="sr-only">Show services for</legend>
        <Chip isOn={ability === null} onClick={() => setAbility(null)}>
          All
        </Chip>
        {abilities.map((one) => (
          <Chip key={one} isOn={ability === one} onClick={() => setAbility(one)}>
            {ABILITY_LABELS[one]}
          </Chip>
        ))}
      </fieldset>
      <ul className="flex flex-col gap-1">
        {found.map((row) => (
          <li key={row.id}>
            <ServiceRow
              name={row.name}
              hint={
                row.isLocal
                  ? `${abilityWords(row.can)} · Runs on your own computer`
                  : abilityWords(row.can)
              }
              onPick={() => onPick(row.id)}
            />
          </li>
        ))}
        <li>
          <ServiceRow
            name="Custom address"
            hint="Any other service or server. Type its address yourself."
            onPick={() => onPick(CUSTOM)}
          />
        </li>
      </ul>
      {canCancel && (
        <div className="self-end">
          <CancelButton />
        </div>
      )}
    </div>
  );
}

function ServiceRow({ name, hint, onPick }: { name: string; hint: string; onPick: () => void }) {
  return (
    <button
      type="button"
      onClick={onPick}
      className="flex min-h-11 w-full flex-col justify-center rounded-control px-3 py-2 text-left transition-colors hover:bg-accent"
    >
      <span className="text-sm font-medium text-text">{name}</span>
      <span className="text-xs text-muted">{hint}</span>
    </button>
  );
}

function LocalNotes({ serviceId }: { serviceId: string | null }) {
  const isWeb = platform.target === "web";
  return (
    <div className="rounded-control bg-bg p-3 text-sm text-muted touch:p-4">
      <p>Plain http addresses work only for this device and your home network.</p>
      {isWeb && (
        <p className="mt-1">
          In a browser, a program on your computer must allow requests from web pages.
          {serviceId === "ollama" && " For Ollama, set OLLAMA_ORIGINS to this site's address."}
          {serviceId === "lmstudio" && " In LM Studio, turn on Enable CORS in the server settings."}
          {serviceId === "comfyui" && " Start ComfyUI with --enable-cors-header."}
          {serviceId === "koboldcpp" && " KoboldCpp allows this by default."}
          {(serviceId === CUSTOM || !serviceId) &&
            " Look for a setting called CORS or allowed origins."}{" "}
          The desktop app doesn't need this.
        </p>
      )}
    </div>
  );
}
