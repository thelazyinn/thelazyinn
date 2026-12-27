import type { AddonOrigin, DependencyResolver } from "@thelazyinn/core";
import { type ReactNode, useCallback, useState } from "react";
import { ask, platform, type RequestResult } from "../../lib/engine";
import { Button, TextInput, Toggle } from "../../ui/controls";
import { Sheet, useFeedback } from "../../ui/overlays";
import { fetchItemFile, fetchRegistry, type Registry, registryAddress } from "../discover/registry";
import { reloadAddons } from "./addonStore";
import { checkAddress, fetchBytes, LIMITS } from "./download";
import { LEAK_WARNING, NOT_REVIEWED, originText, permissionLines } from "./words";

type Inspected = RequestResult<"addons.inspect">;
type Pending = { info: Inspected; origin: AddonOrigin };

/** The install screen: everything the addon may do, then Add. */
function InstallScreen({
  pending,
  onClose,
  onDone,
}: {
  pending: Pending | undefined;
  onClose: () => void;
  onDone: (name: string, id: string) => void;
}) {
  const { attempt } = useFeedback();
  const [isSame, setIsSame] = useState(false);
  const [keepExtras, setKeepExtras] = useState<Record<string, boolean>>({});
  const [isBusy, setIsBusy] = useState(false);
  const info = pending?.info;
  const old = info?.installed;
  const manifest = info?.manifest;
  const isSameSource = old?.isSameSource === true;
  const isUpdate = isSameSource && !old?.isRemoved;
  const isOther = old != null && !old.isSameSource;
  const checked = pending?.origin.kind === "registry";

  const add = async () => {
    if (!pending || !info) return;
    setIsBusy(true);
    const ok = await attempt(() =>
      ask("addons.install", {
        id: info.id,
        origin: pending.origin,
        keepData: isSameSource || (isOther && isSame),
        keepExtraData: keepExtras,
      }),
    );
    setIsBusy(false);
    if (ok) onDone(info.manifest.name, info.manifest.id);
  };

  return (
    <Sheet
      isOpen={pending !== undefined}
      onClose={onClose}
      title={manifest ? `${isUpdate ? "Update" : "Add"} ${manifest.name}` : ""}
      description={manifest?.description}
      footer={
        <>
          <Button look="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button look="primary" isBusy={isBusy} onClick={add}>
            {isUpdate ? "Update" : "Add it"}
          </Button>
        </>
      }
    >
      {manifest && pending && (
        <div className="flex flex-col gap-4 text-sm">
          <p className="text-muted">
            Version {manifest.version}
            {manifest.author && ` by ${manifest.author}`}
            {manifest.license && `, ${manifest.license}`}. From {originText(pending.origin)}.
          </p>
          {info?.canLeak && (
            <p
              role="alert"
              className="rounded-control border border-danger/60 bg-danger/10 p-3 font-medium text-danger touch:p-4"
            >
              {LEAK_WARNING}
            </p>
          )}
          {!checked && (
            <p className="rounded-control border border-line bg-bg p-3 touch:p-4">{NOT_REVIEWED}</p>
          )}
          <div>
            <h3 className="mb-1 font-semibold">It may</h3>
            {permissionLines(manifest).length === 0 ? (
              <p className="text-muted">
                Nothing beyond adding buttons and panels. It can't read your stories.
              </p>
            ) : (
              <ul className="list-disc space-y-1 pl-5">
                {permissionLines(manifest).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            )}
          </div>
          {info && info.extras.length > 0 && (
            <div className="flex flex-col gap-3 rounded-control border border-line p-3 touch:p-4">
              <h3 className="font-semibold">This also installs</h3>
              {info.extras.map((extra) => (
                <div key={extra.manifest.id} className="flex flex-col gap-1">
                  <p className="font-medium">
                    {extra.manifest.name} ({extra.manifest.version})
                    {extra.installed ? ` — updates ${extra.installed.version}` : ""}
                  </p>
                  {extra.canLeak && <p className="text-xs text-danger">{LEAK_WARNING}</p>}
                  {permissionLines(extra.manifest).length > 0 && (
                    <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted">
                      {permissionLines(extra.manifest).map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  )}
                  {extra.installed && !extra.installed.isSameSource && (
                    <div className="mt-1 flex flex-col gap-1.5 rounded-part border border-line p-2 text-xs">
                      <p>
                        You already have {extra.manifest.name} ({extra.installed.version}) from{" "}
                        {originText(extra.installed.origin)}. It doesn't get the old one's data or
                        keys unless you say it's the same addon.
                      </p>
                      <Toggle
                        label="This is the same addon. Keep its data and keys."
                        checked={Boolean(keepExtras[extra.manifest.id])}
                        onChange={(checked) =>
                          setKeepExtras((all) => ({ ...all, [extra.manifest.id]: checked }))
                        }
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          {info && info.kept.length > 0 && (
            <p className="text-xs text-muted">
              Already installed and kept as-is: {info.kept.map((k) => k.name).join(", ")}.
            </p>
          )}
          {isUpdate && old && (
            <p>
              This updates the version you have ({old.version}).
              {old.asksForMore && " It asks for more than before, so please read the list above."}
            </p>
          )}
          {isSameSource && old?.isRemoved && <p>It gets back the data you kept.</p>}
          {isOther && old && (
            <div className="flex flex-col gap-2 rounded-control border border-line p-3 touch:p-4">
              <p>
                {old.isRemoved ? "You kept the data of" : "You already have"} an addon with this
                name, version {old.version}, from {originText(old.origin)}. This one comes from{" "}
                {originText(pending.origin)}, so it is treated as a new addon. It needs your
                approval, and it doesn't get the old one's data or keys.
              </p>
              <Toggle
                label="This is the same addon. Keep its data and keys."
                checked={isSame}
                onChange={setIsSame}
              />
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}

/** Choosing an addon from a file or a link, and the screens that follow. */
export function useInstaller(): {
  fromFile: () => Promise<void>;
  openLink: (address?: string) => void;
  fromBytes: (
    bytes: Uint8Array<ArrayBuffer>,
    origin: AddonOrigin,
    sha256?: string,
    listed?: { id: string; version: string },
  ) => Promise<boolean>;
  dialogs: ReactNode;
} {
  const { attempt, toast } = useFeedback();
  const [pending, setPending] = useState<Pending>();
  const [link, setLink] = useState<string>();
  const [isBusy, setIsBusy] = useState(false);

  const fromBytes = useCallback(
    (
      bytes: Uint8Array<ArrayBuffer>,
      origin: AddonOrigin,
      sha256?: string,
      listed?: { id: string; version: string },
    ) =>
      attempt(async () => {
        let cached: Promise<Registry> | undefined;
        const address = registryAddress();
        const resolve: DependencyResolver = async (id) => {
          cached ??= fetchRegistry(address);
          const registry = await cached;
          const item = registry.items.find((entry) => entry.kind === "addon" && entry.id === id);
          if (!item) return null;
          const depBytes = await fetchItemFile(address, item);
          return {
            file: new Blob([depBytes]),
            origin: { kind: "registry", address },
            sha256: item.sha256,
            listed: { id: item.id, version: item.version },
          };
        };
        const info = await ask("addons.inspect", {
          file: new Blob([bytes]),
          origin,
          ...(sha256 && { sha256 }),
          ...(listed && { listed: { id: listed.id, version: listed.version } }),
          resolve,
        });
        setPending({ info, origin });
      }),
    [attempt],
  );

  const fromFile = () =>
    attempt(async () => {
      const [file] = await platform.pickFiles({ accept: [".zip", "application/zip"] });
      if (!file) return;
      const bytes = new Uint8Array(await file.content.arrayBuffer());
      if (bytes.length > LIMITS.addon)
        throw new Error("That addon is bigger than 5 MB, so it wasn't used");
      if (!(await fromBytes(bytes, { kind: "file" }))) return;
    }).then(() => undefined);

  const fromLink = async () => {
    if (!link) return;
    setIsBusy(true);
    const ok = await attempt(async () => {
      const url = checkAddress(link, import.meta.env.DEV);
      const bytes = await fetchBytes(url, LIMITS.addon);
      await fromBytes(bytes, { kind: "link", address: url.href });
    });
    setIsBusy(false);
    if (ok) setLink(undefined);
  };

  const dialogs = (
    <>
      <Sheet
        isOpen={link !== undefined}
        onClose={() => setLink(undefined)}
        title="Add an addon from a link"
        description="Paste the address of an addon's .zip file. It must start with https://"
        footer={
          <>
            <Button look="quiet" onClick={() => setLink(undefined)}>
              Cancel
            </Button>
            <Button look="primary" isBusy={isBusy} disabled={!link?.trim()} onClick={fromLink}>
              Look at it
            </Button>
          </>
        }
      >
        <TextInput
          aria-label="Link to the addon"
          inputMode="url"
          placeholder="https://example.com/my-addon.zip"
          value={link ?? ""}
          onChange={(e) => setLink(e.target.value)}
        />
        <p className="mt-2 text-label leading-snug text-muted">
          In a browser, the other server has to allow this. If it doesn't, download the file and add
          it as a file.
        </p>
      </Sheet>
      <InstallScreen
        pending={pending}
        onClose={() => setPending(undefined)}
        onDone={(name, id) => {
          setPending(undefined);
          ask("addons.list", undefined).then(
            (all) => {
              const failed = all.find((a) => a.id === id)?.lastError;
              toast(
                failed
                  ? `${name} was added but couldn't start: ${failed.message}`
                  : `${name} is added`,
              );
            },
            () => toast(`${name} is added`),
          );
          void reloadAddons();
        }}
      />
    </>
  );
  return { fromFile, openLink: (address = "") => setLink(address), fromBytes, dialogs };
}
