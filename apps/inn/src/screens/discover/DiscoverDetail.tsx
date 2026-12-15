import { useEffect, useState } from "react";
import { ask, type RequestResult } from "../../lib/engine";
import { Button } from "../../ui/controls";
import { Loading, Page, Section } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import { RichMarkdown } from "../../ui/RichMarkdown";
import { useAddonList } from "../addons/addonStore";
import { useInstaller } from "../addons/Installer";
import { permissionLines } from "../addons/words";
import { formatBytes } from "../settings/backupText";
import {
  addedVersions,
  fetchItemFile,
  isNewer,
  markAdded,
  type RegistryItem,
  thumbnailBlob,
  thumbnailUrl,
} from "./registry";
import { useAddToLibrary } from "./useAdd";

const KIND_WORD: Record<string, string> = {
  character: "Character",
  theme: "Look",
  preset: "Preset",
  lorebook: "Lorebook",
  addon: "Addon",
};

type CharacterPreview = {
  kind: "character";
  description: string;
  personality: string;
  scenario: string;
  greeting: string;
};
type ThemePreview = {
  kind: "theme";
  description: string;
  dark: Record<string, string>;
  light: Record<string, string>;
};
type PresetPreview = {
  kind: "preset";
  description: string;
  sections: { title: string; controls: string[] }[];
};
type LorebookPreview = {
  kind: "lorebook";
  entries: { name: string; keys: string[] }[];
};
type AddonPreview = {
  kind: "addon";
  info: RequestResult<"addons.inspect">;
};
type Preview = CharacterPreview | ThemePreview | PresetPreview | LorebookPreview | AddonPreview;

const SWATCH_KEYS = ["bg", "card", "accent", "primary", "text", "dialogue", "narration"] as const;

async function parsePreview(
  item: RegistryItem,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<Preview | null> {
  if (item.kind === "addon") {
    const info = await ask("addons.inspect", { file: new Blob([bytes]) });
    return { kind: "addon", info };
  }
  const json = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  if (item.kind === "character") {
    const data = (json.data ?? json) as Record<string, unknown>;
    return {
      kind: "character",
      description: typeof data.description === "string" ? data.description : "",
      personality: typeof data.personality === "string" ? data.personality : "",
      scenario: typeof data.scenario === "string" ? data.scenario : "",
      greeting: typeof data.first_mes === "string" ? data.first_mes : "",
    };
  }
  if (item.kind === "theme") {
    return {
      kind: "theme",
      description: typeof json.description === "string" ? json.description : "",
      dark: (json.dark as Record<string, string>) ?? {},
      light: (json.light as Record<string, string>) ?? {},
    };
  }
  if (item.kind === "preset") {
    const rawSections = Array.isArray(json.sections)
      ? (json.sections as { title?: string; controls?: { label?: string }[] }[])
      : [];
    return {
      kind: "preset",
      description: typeof json.description === "string" ? json.description : "",
      sections: rawSections.map((s) => ({
        title: s.title ?? "Section",
        controls: (s.controls ?? []).map((c) => c.label ?? "").filter(Boolean),
      })),
    };
  }
  if (item.kind === "lorebook") {
    const rawEntries = Array.isArray(json.entries)
      ? (json.entries as { name?: string; comment?: string; keys?: string[] }[])
      : [];
    return {
      kind: "lorebook",
      entries: rawEntries.slice(0, 12).map((e) => ({
        name: e.name ?? e.comment ?? "Entry",
        keys: Array.isArray(e.keys) ? e.keys.filter((k): k is string => typeof k === "string") : [],
      })),
    };
  }
  return null;
}

export function DiscoverDetail({
  address,
  item,
  onBack,
}: {
  address: string;
  item: RegistryItem;
  onBack: () => void;
}) {
  const { list } = useAddonList();
  const { attempt } = useFeedback();
  const installer = useInstaller();
  const library = useAddToLibrary();
  const [picture, setPicture] = useState<string>();
  const [bytes, setBytes] = useState<Uint8Array<ArrayBuffer>>();
  const [preview, setPreview] = useState<Preview | null>();
  const [previewError, setPreviewError] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [, refresh] = useState(0);

  useEffect(() => {
    let wanted = true;
    setPicture(undefined);
    thumbnailUrl(address, item).then((url) => wanted && setPicture(url));
    return () => {
      wanted = false;
    };
  }, [address, item]);

  useEffect(() => {
    let wanted = true;
    setPreview(undefined);
    setPreviewError(false);
    setBytes(undefined);
    fetchItemFile(address, item)
      .then(async (raw) => {
        if (!wanted) return;
        setBytes(raw);
        const parsed = await parsePreview(item, raw);
        if (wanted) setPreview(parsed);
      })
      .catch(() => {
        if (wanted) setPreviewError(true);
      });
    return () => {
      wanted = false;
    };
  }, [address, item]);

  const have =
    item.kind === "addon" ? list?.find((a) => a.id === item.id)?.version : addedVersions()[item.id];
  const mark =
    have === undefined ? undefined : isNewer(have, item.version) ? "update" : "installed";
  const label = mark === "installed" ? "Added" : mark === "update" ? "Update" : "Add";

  const onAdd = async () => {
    setIsBusy(true);
    try {
      await attempt(async () => {
        const raw = bytes ?? (await fetchItemFile(address, item));
        if (item.kind === "addon") {
          await installer.fromBytes(
            raw,
            { kind: "registry", address: `${address}#${item.id}` },
            item.sha256,
            item,
          );
          return;
        }
        const avatar = item.kind === "character" ? await thumbnailBlob(address, item) : undefined;
        if (
          await library.add(
            {
              name: item.file.split("/").pop() ?? item.name,
              content: new Blob([raw]),
            },
            avatar,
          )
        ) {
          markAdded(item.id, item.version);
          refresh((n) => n + 1);
        }
      });
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <Page title={item.name} onBack={onBack}>
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start">
        <div className="flex aspect-2/3 w-36 shrink-0 items-center justify-center self-center overflow-hidden rounded-2xl border border-hairline bg-accent font-reading text-4xl font-semibold text-primary shadow-[var(--shadow-card)] sm:self-start">
          {picture ? (
            <img src={picture} alt="" className="size-full object-cover object-top" />
          ) : (
            <span aria-hidden>{[...item.name][0]}</span>
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div>
            <p className="text-xs font-medium text-muted">
              {KIND_WORD[item.kind] ?? item.kind} · v{item.version}
              {item.license ? ` · ${item.license}` : ""}
            </p>
            <h2 className="mt-0.5 text-xl font-semibold tracking-tight text-text">{item.name}</h2>
            {item.author && <p className="text-sm text-muted">By {item.author}</p>}
          </div>
          {item.summary && (
            <p className="text-[14px] leading-relaxed text-text/90 text-pretty">{item.summary}</p>
          )}
          {item.tags.length > 0 && (
            <ul className="flex flex-wrap gap-1.5 pt-0.5">
              {item.tags.map((tag) => (
                <li
                  key={tag}
                  className="rounded-full border border-hairline bg-surface px-2.5 py-0.5 text-xs text-muted"
                >
                  {tag}
                </li>
              ))}
            </ul>
          )}
          <div className="pt-2">
            <Button
              look={mark === "installed" ? "quiet" : "primary"}
              disabled={mark === "installed"}
              isBusy={isBusy}
              onClick={() => void onAdd()}
            >
              {label}
            </Button>
          </div>
        </div>
      </div>

      {preview === undefined && !previewError && <Loading label="Loading preview" />}

      {preview?.kind === "character" && (
        <>
          {preview.greeting && (
            <Section title="Opening greeting">
              <div className="rounded-xl bg-bg p-3.5">
                <RichMarkdown text={preview.greeting} mode="prose" />
              </div>
            </Section>
          )}
          {preview.description && (
            <Section title="Description">
              <p className="whitespace-pre-wrap text-[13.5px] leading-relaxed text-text/90">
                {preview.description}
              </p>
            </Section>
          )}
          {preview.personality && (
            <Section title="Personality">
              <p className="text-[13.5px] leading-relaxed text-text/90">{preview.personality}</p>
            </Section>
          )}
          {preview.scenario && (
            <Section title="Scenario">
              <p className="text-[13.5px] leading-relaxed text-text/90">{preview.scenario}</p>
            </Section>
          )}
        </>
      )}

      {preview?.kind === "theme" && (
        <Section title="Color palette">
          <div className="grid gap-4 sm:grid-cols-2">
            {(
              [
                ["Dark mode", preview.dark],
                ["Light mode", preview.light],
              ] as const
            ).map(([modeLabel, palette]) => (
              <div
                key={modeLabel}
                className="flex flex-col gap-2.5 rounded-xl border border-hairline p-3"
                style={{
                  background: palette.bg,
                  color: palette.text,
                  borderColor: palette.border,
                }}
              >
                <span className="text-xs font-semibold opacity-80">{modeLabel}</span>
                <p className="font-reading text-sm" style={{ color: palette.dialogue }}>
                  “Sit by the fire — the kettle is already on.”
                </p>
                <p className="text-xs" style={{ color: palette.narration }}>
                  Rain tapped gently against the leaded panes.
                </p>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {SWATCH_KEYS.map((key) =>
                    palette[key] ? (
                      <span
                        key={key}
                        title={key}
                        className="size-5 rounded-full border border-black/20"
                        style={{ background: palette[key] }}
                      />
                    ) : null,
                  )}
                </div>
              </div>
            ))}
          </div>
        </Section>
      )}

      {preview?.kind === "preset" && (
        <Section title="What's inside">
          <ul className="flex flex-col gap-3">
            {preview.sections.map((section) => (
              <li key={section.title} className="flex flex-col gap-1">
                <span className="text-sm font-medium text-text">{section.title}</span>
                {section.controls.length > 0 && (
                  <p className="text-xs text-muted">{section.controls.join(" · ")}</p>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {preview?.kind === "lorebook" && (
        <Section title={`Entries (${preview.entries.length})`}>
          <ul className="flex flex-col gap-2">
            {preview.entries.map((entry) => (
              <li key={entry.name} className="text-sm">
                <span className="font-medium text-text">{entry.name}</span>
                {entry.keys.length > 0 && (
                  <span className="block text-xs text-muted">{entry.keys.join(", ")}</span>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {preview?.kind === "addon" && (
        <Section title="Permissions & compatibility">
          <dl className="flex flex-col gap-1.5 text-[13px]">
            <div className="flex justify-between gap-4">
              <dt className="text-muted">SDK version</dt>
              <dd className="font-mono text-text">{preview.info.manifest.sdkVersion}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted">Works in</dt>
              <dd className="text-text">{preview.info.manifest.worksIn.join(", ")}</dd>
            </div>
          </dl>
          <div className="border-t border-hairline pt-3">
            <h3 className="mb-1.5 text-xs font-semibold text-muted">What it asks to do</h3>
            {permissionLines(preview.info.manifest).length === 0 ? (
              <p className="text-sm text-muted">No special permissions requested.</p>
            ) : (
              <ul className="list-disc space-y-1 pl-4 text-sm text-text/90">
                {permissionLines(preview.info.manifest).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            )}
          </div>
        </Section>
      )}

      <Section title="Details">
        <dl className="flex flex-col gap-1.5 text-[13px]">
          <div className="flex justify-between gap-4">
            <dt className="text-muted">Type</dt>
            <dd className="text-text">{KIND_WORD[item.kind] ?? item.kind}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted">Version</dt>
            <dd className="font-mono text-text tabular-nums">{item.version}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted">File size</dt>
            <dd className="text-text tabular-nums">{formatBytes(item.size)}</dd>
          </div>
          {item.license && (
            <div className="flex justify-between gap-4">
              <dt className="text-muted">Licence</dt>
              <dd className="text-text">{item.license}</dd>
            </div>
          )}
        </dl>
      </Section>

      {installer.dialogs}
      {library.dialogs}
    </Page>
  );
}
