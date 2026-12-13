import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { ask, platform } from "../../lib/engine";
import { go } from "../../lib/nav";
import { Button, Field, IconButton, TextInput, Toggle } from "../../ui/controls";
import { ErrorState, Loading, Section } from "../../ui/layout";
import { Sheet, useFeedback } from "../../ui/overlays";
import { OWN_PANEL, openAddonPanel } from "./AddonPanels";
import { AddonSettings } from "./AddonSettings";
import { statusOf } from "./AddonsSection";
import { type AddonInfo, useAddonList } from "./addonStore";
import { useInstaller } from "./Installer";
import { LEAK_WARNING, NOT_REVIEWED, originText, permissionLines } from "./words";

const LIMIT_FIELDS = [
  { key: "callsPerTurn", label: "AI requests per reply", needs: ["ai:helper", "ai:main"] },
  { key: "callsPerHour", label: "AI requests per hour", needs: ["ai:helper", "ai:main"] },
  {
    key: "tokensPerHour",
    label: "Most AI text per hour (tokens)",
    needs: ["ai:helper", "ai:main"],
  },
  {
    key: "promptTokens",
    label: "Most text it may add to the AI's memory (tokens)",
    needs: ["prompt"],
  },
] as const;

function Limits({ addon }: { addon: AddonInfo }) {
  const { attempt, toast } = useFeedback();
  const [edits, setEdits] = useState<Record<string, string>>({});
  if (!addon.limits) return null;
  const shown = LIMIT_FIELDS.filter((f) =>
    f.needs.some((p) => (addon.manifest.permissions as string[]).includes(p)),
  );
  if (shown.length === 0) return null;
  const limits = addon.limits;
  const save = async () => {
    const changes = Object.fromEntries(
      shown.flatMap((f) => {
        const n = Number(edits[f.key]);
        return edits[f.key] !== undefined && Number.isFinite(n) && n > 0
          ? [[f.key, Math.round(n)]]
          : [];
      }),
    );
    if (await attempt(() => ask("addons.setLimits", { id: addon.id, limits: changes }))) {
      setEdits({});
      toast("Limits saved");
    }
  };
  return (
    <Section title="Limits" help="When it reaches one, the app asks you before it goes on.">
      {shown.map((f) => (
        <Field key={f.key} label={f.label}>
          {(id) => (
            <TextInput
              id={id}
              type="number"
              min={1}
              value={edits[f.key] ?? String(limits[f.key])}
              onChange={(e) => setEdits((all) => ({ ...all, [f.key]: e.target.value }))}
            />
          )}
        </Field>
      ))}
      <Button
        look="primary"
        className="self-start"
        disabled={Object.keys(edits).length === 0}
        onClick={save}
      >
        Save limits
      </Button>
    </Section>
  );
}

function RemoveSheet({ addon, onClose }: { addon: AddonInfo; onClose: () => void }) {
  const { attempt, toast } = useFeedback();
  const remove = async (keepData: boolean) => {
    if (await attempt(() => ask("addons.remove", { id: addon.id, keepData }))) {
      onClose();
      toast(`${addon.name} was removed`);
      go("settings", "addons");
    }
  };
  return (
    <Sheet
      isOpen
      onClose={onClose}
      title={`Remove ${addon.name}?`}
      description="Its keys are deleted. Do you want to keep what it saved, in case you add it again?"
      footer={
        <>
          <Button look="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button look="danger" onClick={() => void remove(false)}>
            Remove and delete its data
          </Button>
          <Button look="primary" onClick={() => void remove(true)}>
            Remove, keep its data
          </Button>
        </>
      }
    />
  );
}

function BackRow({ onBack, title }: { onBack: () => void; title: string }) {
  return (
    <div className="mb-3 flex items-center gap-1">
      <IconButton label="Back to all addons" onClick={onBack}>
        <ArrowLeft />
      </IconButton>
      <h3 className="min-w-0 flex-1 truncate text-lg font-semibold">{title}</h3>
    </div>
  );
}

function openLink(url: string) {
  if (platform.desktop) void platform.desktop.openExternal(url);
  else window.open(url, "_blank", "noopener,noreferrer");
}

export function AddonDetail({ addonId }: { addonId: string }) {
  const { list, error, reload } = useAddonList();
  const { attempt } = useFeedback();
  const installer = useInstaller();
  const [isRemoving, setIsRemoving] = useState(false);
  const addon = list?.find((a) => a.id === addonId);
  const back = () => go("settings", "addons");
  if (error && !list)
    return (
      <div>
        <BackRow onBack={back} title="Addon" />
        <ErrorState error={error} onRetry={() => void reload()} />
      </div>
    );
  if (!list)
    return (
      <div>
        <BackRow onBack={back} title="Addon" />
        <Loading />
      </div>
    );
  if (!addon) {
    return (
      <div>
        <BackRow onBack={back} title="Addon" />
        <ErrorState error={{ code: "NOT_FOUND", message: "" }} onRetry={back} />
      </div>
    );
  }
  const { manifest } = addon;
  const lines = permissionLines(manifest);
  const homepage = manifest.homepage;
  const link = addon.origin?.kind === "link" ? addon.origin.address : undefined;
  return (
    <div>
      <BackRow onBack={back} title={addon.name} />
      <Section>
        <p className="text-sm text-muted">
          Version {addon.version}
          {manifest.author && ` by ${manifest.author}`}
          {manifest.license && `, ${manifest.license}`}
          {addon.isBundled ? ". Comes with the app." : `. From ${originText(addon.origin)}.`}
        </p>
        {manifest.description && <p className="text-sm">{manifest.description}</p>}
        {homepage && (
          <button
            type="button"
            className="self-start text-left text-sm text-primary underline break-all"
            onClick={() => openLink(homepage)}
          >
            {homepage}
          </button>
        )}
        <p
          className={
            addon.lastError && addon.status !== "running" ? "text-sm text-danger" : "text-sm"
          }
        >
          {statusOf(addon)}
        </p>
        {addon.status === "needsApproval" && (
          <p className="rounded-xl border border-line bg-bg p-3 text-sm">{NOT_REVIEWED}</p>
        )}
        {addon.status === "needsApproval" ? (
          <Button
            look="primary"
            className="self-start"
            onClick={() => void attempt(() => ask("addons.approve", { id: addon.id }))}
          >
            Approve what it may do, and turn it on
          </Button>
        ) : (
          <Toggle
            label="On"
            checked={addon.isEnabled}
            disabled={addon.status === "unsupported"}
            onChange={(isEnabled) =>
              void attempt(() => ask("addons.setEnabled", { id: addon.id, isEnabled }))
            }
          />
        )}
      </Section>

      <Section title="What it may do">
        {addon.canLeak && (
          <p
            role="alert"
            className="rounded-xl border border-danger/60 bg-danger/10 p-3 text-sm font-medium text-danger"
          >
            {LEAK_WARNING}
          </p>
        )}
        {lines.length === 0 ? (
          <p className="text-sm text-muted">
            Nothing beyond adding buttons and panels. It can't read your stories.
          </p>
        ) : (
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
      </Section>

      <Limits addon={addon} />

      {(addon.panels.length > 0 || (addon.hasOwnPanel && addon.status === "running")) && (
        <Section title="Panels">
          {addon.panels.map((panel) => (
            <Button key={panel.id} onClick={() => openAddonPanel(addon.id, panel.id, null)}>
              Open {panel.title}
            </Button>
          ))}
          {addon.hasOwnPanel && addon.status === "running" && (
            <Button onClick={() => openAddonPanel(addon.id, OWN_PANEL, null)}>
              Open {manifest.panel?.title ?? "its own panel"}
            </Button>
          )}
        </Section>
      )}

      {addon.status === "running" && (
        <Section title="Settings">
          <AddonSettings addonId={addon.id} />
        </Section>
      )}

      {!addon.isBundled && (
        <Section title="Update or remove">
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void installer.fromFile()}>Update from a file</Button>
            {link && <Button onClick={() => installer.openLink(link)}>Update from its link</Button>}
            {addon.origin?.kind === "registry" && (
              <Button onClick={() => go("discover")}>Look in Discover</Button>
            )}
            {!link && addon.origin?.kind !== "registry" && (
              <Button onClick={() => installer.openLink()}>Update from a link</Button>
            )}
            <Button look="danger" onClick={() => setIsRemoving(true)}>
              Remove
            </Button>
          </div>
        </Section>
      )}
      {addon.isBundled && (
        <p className="px-1 text-sm text-muted">
          This addon comes with the app. You can turn it off above.
        </p>
      )}
      {isRemoving && <RemoveSheet addon={addon} onClose={() => setIsRemoving(false)} />}
      {installer.dialogs}
    </div>
  );
}
