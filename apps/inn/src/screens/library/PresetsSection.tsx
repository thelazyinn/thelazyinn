import {
  Copy,
  Download,
  FileText,
  MoreHorizontal,
  Pencil,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { go, href } from "../../lib/nav";
import { saveSettings, useSettings } from "../../lib/settings";
import { Button, IconButton, Toggle } from "../../ui/controls";
import { EmptyState, ErrorState, Loading, Page } from "../../ui/layout";
import { Menu, useFeedback } from "../../ui/overlays";
import { SearchBox, useExport } from "./common";
import { Frame, type Route } from "./Frame";
import { copyName, matchesQuery, storiesUsing } from "./logic";
import { PresetControls } from "./PresetControls";
import { PresetTextEditor } from "./PresetTextEditor";
import { TidySheet } from "./TidySheet";

const back = () => go("library", "presets");

export function PresetsSection({ id, sub }: Route) {
  if (id && sub === "text") return <PresetTextEditor id={id} />;
  if (id) return <PresetPage id={id} />;
  return <PresetList />;
}

function PresetList() {
  const settings = useSettings();
  const { data, error, isLoading, reload } = useQuery("presets.list", undefined, ["presets"]);
  const [query, setQuery] = useState("");

  const create = (
    <Button look="primary" size="sm" onClick={() => go("library", "presets", "new", "text")}>
      <Plus className="size-4" aria-hidden />
      New
    </Button>
  );

  let body = null;
  if (error) body = <ErrorState error={error} onRetry={reload} />;
  else if (isLoading || !data) body = <Loading />;
  else {
    const shown = data.filter((preset) => matchesQuery(query, preset.name, preset.description));
    body = (
      <>
        <div className="mb-3 flex">
          <SearchBox value={query} onChange={setQuery} label="Search presets" />
        </div>
        {shown.length === 0 ? (
          <EmptyState title="No presets match" text="Try another word." />
        ) : (
          <ul className="flex flex-col gap-2">
            {shown.map((preset) => (
              <li key={preset.id}>
                <a
                  href={href("library", "presets", preset.id)}
                  className="flex min-h-16 items-center gap-3 rounded-card border border-line bg-card p-3 shadow-[var(--shadow-card)] transition-[background-color,border-color] duration-150 hover:border-primary active:bg-accent touch:p-4"
                >
                  <SlidersHorizontal className="size-5 shrink-0 text-muted" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{preset.name}</span>
                    {preset.description && (
                      <span className="line-clamp-2 text-xs text-muted">{preset.description}</span>
                    )}
                  </span>
                  {preset.isBuiltIn && <Badge>Built in</Badge>}
                  {settings?.defaultPresetId === preset.id && <Badge>Default</Badge>}
                </a>
              </li>
            ))}
          </ul>
        )}
      </>
    );
  }
  return (
    <Frame section="presets" actions={create}>
      {body}
    </Frame>
  );
}

const Badge = ({ children }: { children: string }) => (
  <span className="shrink-0 rounded-part bg-accent px-2.5 py-0.5 text-xs">{children}</span>
);

function PresetPage({ id }: { id: string }) {
  const settings = useSettings();
  const { data, error, reload } = useQuery("presets.layered", { presetId: id }, [
    "presets",
    "addons",
  ]);
  const { attempt, confirm, toast } = useFeedback();
  const exportItem = useExport();
  const [isTidying, setTidying] = useState(false);
  const [values, setValues] = useState<{ id: string; values: Record<string, unknown> }>();

  if (error) {
    return (
      <Page title="Preset" onBack={back}>
        <ErrorState error={error} onRetry={reload} />
      </Page>
    );
  }
  if (!data) {
    return (
      <Page title="Preset" onBack={back}>
        <Loading />
      </Page>
    );
  }
  const { rawPreset: preset, isBuiltIn, layered, switches, mature } = data;
  const current = (values?.id === id ? values.values : data.defaults) as typeof data.defaults;
  const isChanged = JSON.stringify(current) !== JSON.stringify(data.defaults);
  const isDefault = settings?.defaultPresetId === id;
  const controlIds = new Set(layered.preset.sections.flatMap((s) => s.controls.map((c) => c.id)));
  const blockLineChanges = layered.lineChanges.filter((c) => {
    const base = c.target.split(":")[0] ?? c.target;
    return !controlIds.has(base);
  });

  const copy = () =>
    attempt(async () => {
      const made = await ask("presets.save", {
        preset: { ...preset, name: copyName(preset.name) },
      });
      toast("Made a copy");
      go("library", "presets", made.id);
    });

  const remove = async () => {
    const stories = await ask("library.usedBy", { kind: "presets", id }).catch(() => 0);
    const yes = await confirm({
      title: `Delete ${preset.name}?`,
      text:
        stories > 0
          ? `${storiesUsing(stories, "preset")} Stories that use it go back to the standard one. This can't be undone.`
          : "This can't be undone.",
      yes: "Delete",
      isShared: true,
      isDanger: true,
    });
    if (yes && (await attempt(() => ask("presets.delete", { id })))) back();
  };

  return (
    <Page
      title={preset.name}
      onBack={back}
      actions={
        <Menu
          items={[
            !isBuiltIn && {
              label: "Edit text",
              icon: <Pencil />,
              onSelect: () => go("library", "presets", id, "text"),
            },
            { label: "Make a copy", icon: <Copy />, onSelect: () => void copy() },
            !isBuiltIn && {
              label: "Tidy up with AI",
              icon: <Sparkles />,
              onSelect: () => setTidying(true),
            },
            {
              label: "Export",
              icon: <Download />,
              onSelect: () => void exportItem("presets", id),
            },
            !isBuiltIn && "line",
            !isBuiltIn && {
              label: "Delete",
              icon: <Trash2 />,
              isDanger: true,
              onSelect: () => void remove(),
            },
          ]}
        >
          <IconButton label="More">
            <MoreHorizontal />
          </IconButton>
        </Menu>
      }
    >
      {isTidying && <TidySheet id={id} name={preset.name} onClose={() => setTidying(false)} />}
      <div className="mb-5 flex flex-col gap-2 px-1">
        {preset.description && (
          <p className="text-label leading-snug text-muted">{preset.description}</p>
        )}
        <p className="text-label leading-snug text-muted">
          {isBuiltIn ? "Built in. " : ""}
          {[preset.author && `By ${preset.author}`, preset.version && `Version ${preset.version}`]
            .filter(Boolean)
            .join(" · ")}
        </p>
        <Toggle
          label="Use for new stories"
          checked={isDefault}
          onChange={(on) => void attempt(() => saveSettings({ defaultPresetId: on ? id : null }))}
        />
      </div>
      <h2 className="mb-2 px-1 text-label font-semibold text-text">Starting settings</h2>
      <PresetControls
        preset={layered.preset}
        layered={layered}
        mature={mature}
        switches={switches}
        onToggleAddon={(addonId, enabled) =>
          void attempt(() => ask("presets.setAddonEnabled", { presetId: id, addonId, enabled }))
        }
        values={current}
        onChange={(next) => setValues({ id, values: { ...next } })}
      />
      {blockLineChanges.length > 0 && (
        <div className="mt-4 rounded-card border border-hairline bg-card/70 p-3.5 touch:p-4">
          <h3 className="mb-2 text-xs font-semibold text-muted">Prompt line changes from addons</h3>
          <ul className="flex flex-col gap-1.5 text-xs text-muted">
            {blockLineChanges.map((edit) => (
              <li key={`${edit.addonId}-${edit.target}-${edit.how}-${edit.text ?? ""}`}>
                <span className="font-medium text-text">
                  {edit.target} ({edit.how} by {edit.addonName}):
                </span>{" "}
                {edit.text ?? "Hidden from prompt"}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          look="primary"
          disabled={!isChanged}
          onClick={() =>
            void attempt(async () => {
              await ask("presets.saveDefaults", { id, values: current });
              setValues(undefined);
              toast("Saved as your starting settings");
            })
          }
        >
          Save as my starting settings
        </Button>
        {isChanged && (
          <Button look="quiet" onClick={() => setValues(undefined)}>
            Undo changes
          </Button>
        )}
      </div>
      <p className="mt-2 px-1 text-label leading-snug text-muted">
        New stories begin with these settings.
      </p>
      {isBuiltIn ? (
        <div className="mt-6">
          <Button onClick={copy}>
            <FileText className="size-4" aria-hidden />
            Make a copy to edit its text
          </Button>
        </div>
      ) : (
        <div className="mt-6">
          <Button onClick={() => go("library", "presets", id, "text")}>
            <Pencil className="size-4" aria-hidden />
            Edit text
          </Button>
        </div>
      )}
    </Page>
  );
}
