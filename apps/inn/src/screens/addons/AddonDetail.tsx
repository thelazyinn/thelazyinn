import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { ask, platform, useIsWide } from "../../lib/engine";
import { go } from "../../lib/nav";
import { isSyncOn } from "../../lib/sync";
import { Button, Field, IconButton, TextInput, Toggle } from "../../ui/controls";
import { ErrorState, Loading, Section } from "../../ui/layout";
import { Sheet, useFeedback } from "../../ui/overlays";
import { openAddonFrame, openAddonPanel } from "./AddonPanels";
import { AddonSettings } from "./AddonSettings";
import { statusOf } from "./AddonsSection";
import { AddonIcon } from "./addonIcon";
import { type AddonInfo, useAddonList } from "./addonStore";
import { useInstaller } from "./Installer";
import { LEAK_WARNING, NOT_REVIEWED, originText, permissionLines } from "./words";

const LIMIT_FIELDS = [
  { key: "callsPerTurn", label: "AI requests per reply", needs: ["ai", "chat.control"] },
  { key: "callsPerHour", label: "AI requests per hour", needs: ["ai", "chat.control"] },
  {
    key: "tokensPerHour",
    label: "Most AI text per hour (tokens)",
    needs: ["ai", "chat.control"],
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

function RemoveSheet({
  addon,
  dependents,
  base = "addons",
  onClose,
}: {
  addon: AddonInfo;
  dependents: { id: string; name: string }[];
  base?: "addons" | "settings";
  onClose: () => void;
}) {
  const { attempt, toast } = useFeedback();
  const remove = async (keepData: boolean) => {
    if (await attempt(() => ask("addons.remove", { id: addon.id, keepData }))) {
      onClose();
      toast(`${addon.name} was removed`);
      go(base === "addons" ? "addons" : "settings", ...(base === "settings" ? ["addons"] : []));
    }
  };
  return (
    <Sheet
      isOpen
      onClose={onClose}
      title={`Remove ${addon.name}?`}
      description={`${
        dependents.length > 0
          ? `${dependents.map((d) => d.name).join(", ")} need this addon and will pause until it's back. Its keys are deleted.`
          : "Its keys are deleted. Do you want to keep what it saved, in case you add it again?"
      }${isSyncOn() ? " Deleting its data deletes it from all your devices." : ""}`}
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
      <h3 className="min-w-0 flex-1 truncate text-base font-semibold">{title}</h3>
    </div>
  );
}

function openLink(url: string) {
  if (platform.desktop) void platform.desktop.openExternal(url);
  else window.open(url, "_blank", "noopener,noreferrer");
}

export function AddonDetail({
  addonId,
  base = "addons",
}: {
  addonId: string;
  base?: "addons" | "settings";
}) {
  const { list, error, reload } = useAddonList();
  const { attempt, confirm } = useFeedback();
  const installer = useInstaller();
  const [removingDeps, setRemovingDeps] = useState<{ id: string; name: string }[] | null>(null);
  // On phones the Addons page around it already has the title and the way back.
  const hasHeader = useIsWide() || base === "settings";
  const addon = list?.find((a) => a.id === addonId);
  const back = () => (base === "addons" ? go("addons") : go("settings", "addons"));
  if (error && !list)
    return (
      <div>
        {hasHeader && <BackRow onBack={back} title="Addon" />}
        <ErrorState error={error} onRetry={() => void reload()} />
      </div>
    );
  if (!list)
    return (
      <div>
        {hasHeader && <BackRow onBack={back} title="Addon" />}
        <Loading />
      </div>
    );
  if (!addon) {
    return (
      <div>
        {hasHeader && <BackRow onBack={back} title="Addon" />}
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
      {hasHeader && <BackRow onBack={back} title={addon.name} />}
      <Section>
        <p className="text-[13px] leading-snug text-muted">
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
        {addon.status === "needsUpdate" && (
          <p className="rounded-xl border border-line bg-bg p-3 text-sm">
            {addon.removedUses.length > 0
              ? `This addon is made for ${addon.removedUses.join(" and ")}. The app does that itself now, so the addon stays off. Its data is kept.`
              : "This addon was made for an older version of the app. Its data is kept until you update it."}
          </p>
        )}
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
          <div className="flex flex-col gap-2">
            <Toggle
              label="On"
              checked={addon.isEnabled}
              disabled={addon.status === "unsupported" || addon.status === "needsUpdate"}
              onChange={(isEnabled) =>
                void attempt(async () => {
                  if (!isEnabled) {
                    const deps = await ask("addons.dependents", { id: addon.id });
                    if (deps.length > 0) {
                      const yes = await confirm({
                        title: `Turn off ${addon.name}?`,
                        text: `${deps.map((d) => d.name).join(", ")} need this addon and will pause.`,
                        yes: "Turn it off",
                      });
                      if (!yes) return;
                    }
                  }
                  await ask("addons.setEnabled", { id: addon.id, isEnabled });
                })
              }
            />
            {addon.status !== "needsUpdate" && addon.status !== "unsupported" && (
              <Toggle
                label="Open windows by itself"
                checked={addon.allowAutoOpen}
                onChange={(allow) =>
                  void attempt(() => ask("addons.setAllowAutoOpen", { addonId: addon.id, allow }))
                }
              />
            )}
          </div>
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
          <p className="text-[13px] leading-snug text-muted">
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

      {addon.status === "running" && addon.pages.length > 0 && (
        <Section title="Pages">
          <div className="flex flex-wrap gap-2">
            {addon.pages.map((page) => (
              <Button
                key={page.id}
                look="primary"
                onClick={() => go("addons", addon.id, "page", page.id)}
              >
                <AddonIcon icon={page.icon} />
                Open {page.title}
              </Button>
            ))}
          </div>
        </Section>
      )}

      {(addon.panels.length > 0 || (addon.frames.length > 0 && addon.status === "running")) && (
        <Section title="Panels">
          {addon.panels.map((panel) => (
            <Button key={panel.id} onClick={() => openAddonPanel(addon.id, panel.id, null)}>
              Open {panel.title}
            </Button>
          ))}
          {addon.status === "running" &&
            addon.frames.map((frame) => (
              <Button key={frame.id} onClick={() => openAddonFrame(addon.id, frame.id, null)}>
                Open {frame.id}
              </Button>
            ))}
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
            <Button
              look="danger"
              onClick={() =>
                void attempt(async () => {
                  const deps = await ask("addons.dependents", { id: addon.id });
                  setRemovingDeps(deps);
                })
              }
            >
              Remove
            </Button>
          </div>
        </Section>
      )}
      {addon.isBundled && (
        <p className="px-1 text-[13px] leading-snug text-muted">
          This addon comes with the app. You can turn it off above.
        </p>
      )}
      {removingDeps && (
        <RemoveSheet
          addon={addon}
          dependents={removingDeps}
          base={base}
          onClose={() => setRemovingDeps(null)}
        />
      )}
      {installer.dialogs}
    </div>
  );
}
