import type { StorageConfig, StorageInput } from "@thelazyinn/core";
import { type FormEvent, useState } from "react";
import { ask, platform, useQuery } from "../../lib/engine";
import { describeError } from "../../lib/errors";
import { refreshSync } from "../../lib/sync";
import { Button, Field, Segments, TextInput } from "../../ui/controls";

type Kind = StorageConfig["kind"];

const ABOUT: Record<Kind, string> = {
  drive:
    "The easiest option. Uses a hidden app folder in your Google Drive, separate from your other files.",
  webdav: "For Nextcloud, Synology, Koofr and others.",
  s3: "A storage bucket, such as Cloudflare R2 or Amazon S3. For technical users.",
  addon: "A storage service provided by an installed addon. It only ever sees encrypted files.",
};

const DRIVE_SAVING_NOTE =
  "With one device, your stories are saved to Drive every 10 minutes and when you leave the app. With more devices, they're saved more often.";

const isWeb = platform.target === "web";

const EMPTY = {
  url: "",
  name: "",
  endpoint: "",
  bucket: "",
  region: "",
  accessKeyId: "",
  password: "",
};

/** Where the synced copy is kept. The details are tried before they are saved. */
export function StorageForm({
  saved,
  onDone,
}: {
  saved?: StorageConfig | null;
  onDone: () => void;
}) {
  const { data: providers = [] } = useQuery("sync.providers", undefined, ["addons"]);
  const [kind, setKind] = useState<Kind>(saved?.kind ?? "drive");
  const [form, setForm] = useState({ ...EMPTY, ...saved });
  const [addonKey, setAddonKey] = useState(
    saved?.kind === "addon" ? `${saved.addonId}:${saved.providerId}` : "",
  );
  const [error, setError] = useState<string>();
  const [isBusy, setIsBusy] = useState(false);
  const isBlocked = kind === "webdav" && isWeb;
  const chosenProvider =
    providers.find((p) => `${p.addonId}:${p.providerId}` === addonKey) ?? providers[0];

  const field = (key: keyof typeof EMPTY, label: string, more: Record<string, string> = {}) => (
    <Field label={label}>
      {(id) => (
        <TextInput
          id={id}
          value={form[key]}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          autoComplete="off"
          {...more}
          onChange={(event) => setForm((all) => ({ ...all, [key]: event.target.value }))}
        />
      )}
    </Field>
  );

  const connect = async (event: FormEvent) => {
    event.preventDefault();
    setError(undefined);
    setIsBusy(true);
    const { url, name, endpoint, bucket, region, accessKeyId, password } = form;
    let input: StorageInput;
    if (kind === "drive") {
      input = { kind: "drive" };
    } else if (kind === "addon") {
      if (!chosenProvider) {
        setError("Choose a running sync storage addon first.");
        setIsBusy(false);
        return;
      }
      input = {
        kind: "addon",
        addonId: chosenProvider.addonId,
        providerId: chosenProvider.providerId,
        name: chosenProvider.name,
      };
    } else if (kind === "webdav") {
      input = { kind, url, name, password };
    } else {
      input = { kind, endpoint, bucket, region, accessKeyId, password };
    }
    try {
      await ask("sync.connect", input);
      await refreshSync();
      onDone();
    } catch (failed) {
      const { title, help, service } = describeError(failed);
      const code = (failed as { code?: string }).code;
      setError(
        code === "INVALID"
          ? (failed as Error).message
          : code === "KEY_REFUSED"
            ? kind === "drive"
              ? "Google Drive asked you to sign in again."
              : "The storage refused the name or password. Check them before trying again: some services block an account after several wrong tries."
            : code === "OFFLINE_OR_BLOCKED"
              ? kind === "drive"
                ? "Google Drive couldn't be reached. Check your internet and try again."
                : `The storage couldn't be reached. Check the address and your internet.${isWeb ? " In the browser, the bucket also needs a CORS setting that allows this site." : ""}`
              : [title, help, service].filter(Boolean).join(". "),
      );
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={(event) => void connect(event)}>
      <Segments
        label="Kind of storage"
        value={kind}
        onChange={(value) => {
          setKind(value as Kind);
          setError(undefined);
        }}
        options={[
          { value: "drive", label: "Google Drive" },
          { value: "webdav", label: "WebDAV" },
          { value: "s3", label: "S3" },
          ...(providers.length > 0 || saved?.kind === "addon"
            ? [{ value: "addon", label: "Addon" }]
            : []),
        ]}
      />
      <p className="text-[13px] leading-snug text-muted">{ABOUT[kind]}</p>
      {isBlocked ? (
        <p className="rounded-xl bg-bg p-3 text-[13px] leading-snug text-muted">
          WebDAV services refuse requests from web pages, so the browser app can't use them. Use the
          desktop or Android app, or choose Google Drive or S3.
        </p>
      ) : (
        <>
          {kind === "drive" ? (
            <p className="text-[13px] leading-snug text-muted">{DRIVE_SAVING_NOTE}</p>
          ) : kind === "addon" ? (
            providers.length === 0 ? (
              <p className="text-[13px] leading-snug text-muted">
                No sync storage addon is running right now. Turn one on under Addons first.
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {providers.map((provider) => {
                  const key = `${provider.addonId}:${provider.providerId}`;
                  const isPicked = chosenProvider
                    ? `${chosenProvider.addonId}:${chosenProvider.providerId}` === key
                    : false;
                  return (
                    <label
                      key={key}
                      className="flex cursor-pointer items-start gap-2 rounded-xl bg-bg p-3 text-sm"
                    >
                      <input
                        type="radio"
                        name="sync-addon"
                        checked={isPicked}
                        onChange={() => setAddonKey(key)}
                        className="mt-0.5"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium break-words">{provider.name}</span>
                        {provider.description && (
                          <span className="block text-[13px] text-muted">
                            {provider.description}
                          </span>
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
            )
          ) : kind === "webdav" ? (
            <>
              {field("url", "Address", { placeholder: "https://…/dav/", inputMode: "url" })}
              {field("name", "User name")}
              {field("password", "Password or app password", { type: "password" })}
            </>
          ) : (
            <>
              {field("endpoint", "Endpoint", { placeholder: "https://…", inputMode: "url" })}
              {field("bucket", "Bucket")}
              {field("region", "Region (leave empty if unsure)")}
              {field("accessKeyId", "Access key ID")}
              {field("password", "Secret access key", { type: "password" })}
            </>
          )}
          {error && (
            <p role="alert" className="text-[13px] leading-snug text-danger">
              {error}
            </p>
          )}
          <Button
            look="primary"
            type="submit"
            isBusy={isBusy}
            disabled={kind === "addon" && !chosenProvider}
            className="self-start"
          >
            {kind === "drive" ? "Sign in with Google" : "Test and connect"}
          </Button>
        </>
      )}
    </form>
  );
}
