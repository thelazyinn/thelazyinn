import { ArrowDown, ArrowUp, ChevronRight, FileUp, Link2 } from "lucide-react";
import { ask, platform } from "../../lib/engine";
import { href } from "../../lib/nav";
import { saveSettings, useSettings } from "../../lib/settings";
import { Button, Choice, cx, IconButton, Toggle } from "../../ui/controls";
import { EmptyState, ErrorState, Loading, Section } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import { AddonDetail } from "./AddonDetail";
import { type AddonInfo, useAddonList } from "./addonStore";
import { useInstaller } from "./Installer";
import { moveId, STATUS_TEXT } from "./words";

export function statusOf(addon: AddonInfo): string {
  if (addon.lastError && (addon.status === "stopped" || addon.status === "off")) {
    return `Stopped: ${addon.lastError.message}`;
  }
  return STATUS_TEXT[addon.status] ?? addon.status;
}

function AddonRow({ addon, index, ids }: { addon: AddonInfo; index: number; ids: string[] }) {
  const { attempt } = useFeedback();
  const unsupported = addon.status === "unsupported";
  return (
    <li className="flex items-center gap-1 rounded-2xl border border-line bg-card p-2 pl-4">
      <a href={href("settings", "addons", addon.id)} className="min-w-0 flex-1 py-2">
        <span className="block truncate font-medium">{addon.name}</span>
        <span
          className={cx(
            "block truncate text-sm",
            addon.lastError && addon.status !== "running" ? "text-danger" : "text-muted",
          )}
        >
          {statusOf(addon)}
        </span>
      </a>
      <Toggle
        label="On"
        checked={addon.isEnabled}
        disabled={unsupported || addon.status === "needsApproval"}
        onChange={(isEnabled) =>
          void attempt(() => ask("addons.setEnabled", { id: addon.id, isEnabled }))
        }
      />
      <div className="flex flex-col md:flex-row">
        <IconButton
          label={`Move ${addon.name} up`}
          disabled={index === 0}
          onClick={() =>
            void attempt(() => saveSettings({ addonOrder: moveId(ids, addon.id, -1) }))
          }
        >
          <ArrowUp />
        </IconButton>
        <IconButton
          label={`Move ${addon.name} down`}
          disabled={index === ids.length - 1}
          onClick={() => void attempt(() => saveSettings({ addonOrder: moveId(ids, addon.id, 1) }))}
        >
          <ArrowDown />
        </IconButton>
      </div>
      <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
    </li>
  );
}

function List() {
  const { list, error, reload } = useAddonList();
  const settings = useSettings();
  const { attempt } = useFeedback();
  const installer = useInstaller();
  const memoryAddons = (list ?? []).filter((a) => a.hasMemory && a.isEnabled);
  const ids = (list ?? []).map((a) => a.id);
  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-2">
        <Button look="soft" onClick={() => installer.openLink()}>
          <Link2 className="size-4" aria-hidden /> From a link
        </Button>
        <Button look="soft" onClick={() => void installer.fromFile()}>
          <FileUp className="size-4" aria-hidden /> From a file
        </Button>
      </div>
      <p className="mb-4 px-1 text-sm text-muted">
        Addons add tools, buttons and panels to your stories. They run closed off from the app and
        can do only what you approve.
        {platform.target === "capacitor" && " Addons aren't available on Android yet."}
      </p>
      {error && !list && <ErrorState error={error} onRetry={() => void reload()} />}
      {!list && !error && <Loading />}
      {list?.length === 0 && (
        <EmptyState
          title="No addons yet"
          text="Add one from a file or a link, or find one in Discover."
        />
      )}
      {list && list.length > 0 && (
        <ul className="mb-6 flex flex-col gap-2">
          {list.map((addon, index) => (
            <AddonRow key={addon.id} addon={addon} index={index} ids={ids} />
          ))}
        </ul>
      )}
      {memoryAddons.length > 0 && settings && (
        <Section title="Memory" help="Which addon decides what the AI remembers from a long story.">
          <Choice
            label="Who handles memory"
            value={settings.addonSlots.memory ?? "builtin"}
            onChange={(id) => {
              const { memory: _, ...rest } = settings.addonSlots;
              void attempt(() =>
                saveSettings({ addonSlots: id !== "builtin" ? { ...rest, memory: id } : rest }),
              );
            }}
            options={[
              { value: "builtin", label: "The app's own memory" },
              ...memoryAddons.map((a) => ({ value: a.id, label: a.name })),
            ]}
          />
        </Section>
      )}
      {installer.dialogs}
    </div>
  );
}

export function AddonsSection({ path }: { path: string[] }) {
  const [id] = path;
  return id ? <AddonDetail addonId={id} /> : <List />;
}
