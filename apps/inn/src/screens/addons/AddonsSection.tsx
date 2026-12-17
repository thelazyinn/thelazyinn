import { ArrowDown, ArrowUp, FileUp, Link2 } from "lucide-react";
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
  if (addon.status === "paused" && addon.pausedBy.length > 0) {
    return `Paused (needs ${addon.pausedBy.join(", ")})`;
  }
  if (addon.lastError && (addon.status === "stopped" || addon.status === "off")) {
    return `Stopped: ${addon.lastError.message}`;
  }
  return STATUS_TEXT[addon.status] ?? addon.status;
}

function AddonRow({
  addon,
  index,
  ids,
  base = "addons",
  selectedId,
}: {
  addon: AddonInfo;
  index: number;
  ids: string[];
  base?: "addons" | "settings";
  selectedId?: string;
}) {
  const { attempt, confirm } = useFeedback();
  const unsupported = addon.status === "unsupported";
  const isSelected = selectedId === addon.id;
  return (
    <li
      className={cx(
        "rounded-2xl border p-2 pl-4 transition-colors",
        isSelected
          ? "border-primary bg-primary/12"
          : "border-line bg-card shadow-[var(--shadow-card)]",
      )}
    >
      <div className="flex items-center gap-1">
        <a
          href={base === "addons" ? href("addons", addon.id) : href("settings", "addons", addon.id)}
          className="min-w-0 flex-1 py-2"
        >
          <span className="block truncate text-sm font-medium">{addon.name}</span>
          <span
            className={cx(
              "block truncate text-xs",
              addon.lastError && addon.status !== "running" ? "text-danger" : "text-muted",
            )}
          >
            {statusOf(addon)}
          </span>
        </a>
        <Toggle
          label={`Turn on ${addon.name}`}
          isLabelHidden
          checked={addon.isEnabled}
          disabled={
            unsupported || addon.status === "needsApproval" || addon.status === "needsUpdate"
          }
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
        <div className="ml-1 flex flex-col">
          <IconButton
            label={`Move ${addon.name} up`}
            size="xs"
            disabled={index === 0}
            onClick={() =>
              void attempt(() => saveSettings({ addonOrder: moveId(ids, addon.id, -1) }))
            }
          >
            <ArrowUp />
          </IconButton>
          <IconButton
            label={`Move ${addon.name} down`}
            size="xs"
            disabled={index === ids.length - 1}
            onClick={() =>
              void attempt(() => saveSettings({ addonOrder: moveId(ids, addon.id, 1) }))
            }
          >
            <ArrowDown />
          </IconButton>
        </div>
      </div>
      {addon.status === "running" && addon.pages.length > 0 && base === "addons" && (
        <div className="mt-1 flex flex-wrap gap-1.5 border-t border-hairline pt-2 pb-1 pr-2">
          {addon.pages.map((page) => (
            <a
              key={page.id}
              href={href("addons", addon.id, "page", page.id)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-surface px-2.5 py-1 text-xs font-medium text-text hover:border-primary/50 hover:bg-accent"
            >
              {page.title}
            </a>
          ))}
        </div>
      )}
    </li>
  );
}

export function AddonsList({
  base = "addons",
  selectedId,
  showGlobalChoosers = true,
}: {
  base?: "addons" | "settings";
  selectedId?: string;
  showGlobalChoosers?: boolean;
}) {
  const { list, error, reload } = useAddonList();
  const installer = useInstaller();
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
      <p className="mb-4 px-1 text-[13px] leading-snug text-muted">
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
            <AddonRow
              key={addon.id}
              addon={addon}
              index={index}
              ids={ids}
              base={base}
              selectedId={selectedId}
            />
          ))}
        </ul>
      )}
      {showGlobalChoosers && <AddonsGlobalChoosers />}
      {installer.dialogs}
    </div>
  );
}

export function AddonsGlobalChoosers() {
  const { list } = useAddonList();
  const settings = useSettings();
  const { attempt } = useFeedback();
  const memoryAddons = (list ?? []).filter((a) => a.hasMemory && a.isEnabled);
  const takeoverAddons = (list ?? []).filter((a) => a.takeover !== null && a.isEnabled);
  if (!settings || (memoryAddons.length === 0 && takeoverAddons.length === 0)) return null;
  return (
    <>
      {memoryAddons.length > 0 && (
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
      {takeoverAddons.length > 0 && (
        <Section title="Chat look" help="An addon can draw the whole message list across stories.">
          <Choice
            label="Who draws the chat"
            value={settings.takeoverAddonId ?? "builtin"}
            onChange={(id) => {
              void attempt(() => saveSettings({ takeoverAddonId: id === "builtin" ? null : id }));
            }}
            options={[
              { value: "builtin", label: "The app's own chat" },
              ...takeoverAddons.map((a) => ({ value: a.id, label: a.takeover?.title ?? a.name })),
            ]}
          />
        </Section>
      )}
    </>
  );
}

export function AddonsSection({ path }: { path: string[] }) {
  const [id] = path;
  return id ? <AddonDetail addonId={id} base="settings" /> : <AddonsList base="settings" />;
}
