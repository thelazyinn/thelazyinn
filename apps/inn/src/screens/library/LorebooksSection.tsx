import { BookText, Plus } from "lucide-react";
import { useState } from "react";
import { useQuery } from "../../lib/engine";
import { go, href } from "../../lib/nav";
import { saveSettings, useSettings } from "../../lib/settings";
import { Button, Field, TextInput, Toggle } from "../../ui/controls";
import { EmptyState, ErrorState, Loading } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import { SearchBox } from "./common";
import { Frame, type Route } from "./Frame";
import { useImport } from "./Importer";
import { LorebookEditor } from "./LorebookEditor";
import { matchesQuery } from "./logic";

export function LorebooksSection({ id }: Route) {
  if (id) return <LorebookEditor id={id === "new" ? undefined : id} />;
  return <LorebookList />;
}

function LorebookList() {
  const { pick } = useImport();
  const { data, error, isLoading, reload } = useQuery("lorebooks.list", undefined, ["lorebooks"]);
  const [query, setQuery] = useState("");
  const create = (
    <Button look="primary" size="sm" onClick={() => go("library", "lorebooks", "new")}>
      <Plus className="size-4" aria-hidden />
      New
    </Button>
  );
  let body = null;
  if (error) body = <ErrorState error={error} onRetry={reload} />;
  else if (isLoading || !data) body = <Loading />;
  else if (data.length === 0) {
    body = (
      <EmptyState
        icon={<BookText />}
        title="No lorebooks yet"
        text="A lorebook holds notes about your world. They join a story when their keywords come up."
        action={
          <div className="flex gap-2">
            {create}
            <Button onClick={pick}>Import</Button>
          </div>
        }
      />
    );
  } else {
    const shown = data.filter((book) => matchesQuery(query, book.name, book.description));
    body = (
      <>
        <div className="mb-3 flex">
          <SearchBox value={query} onChange={setQuery} label="Search lorebooks" />
        </div>
        {shown.length === 0 ? (
          <EmptyState title="No lorebooks match" text="Try another word." />
        ) : (
          <ul className="flex flex-col gap-2">
            {shown.map((book) => (
              <li key={book.id}>
                <a
                  href={href("library", "lorebooks", book.id)}
                  className="flex min-h-16 items-center gap-3 rounded-card border border-line bg-card p-3 shadow-[var(--shadow-card)] transition-[background-color,border-color] duration-150 hover:border-primary active:bg-accent touch:p-4"
                >
                  <BookText className="size-5 shrink-0 text-muted" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{book.name}</span>
                    <span className="block truncate text-xs text-muted">
                      {book.entries === 1 ? "1 entry" : `${book.entries} entries`}
                      {book.description && ` · ${book.description}`}
                    </span>
                  </span>
                  {book.isGlobal && (
                    <span className="shrink-0 rounded-part bg-accent px-2.5 py-0.5 text-xs">
                      Used everywhere
                    </span>
                  )}
                  {!book.isEnabled && (
                    <span className="shrink-0 rounded-part border border-line px-2.5 py-0.5 text-xs text-muted">
                      Off
                    </span>
                  )}
                </a>
              </li>
            ))}
          </ul>
        )}
        <LoreSettings />
      </>
    );
  }
  return (
    <Frame section="lorebooks" actions={data && data.length > 0 ? create : undefined}>
      {body}
    </Frame>
  );
}

/** How lorebooks are matched, for every story. */
function LoreSettings() {
  const { attempt } = useFeedback();
  const settings = useSettings();
  const [depth, setDepth] = useState<string>();
  if (!settings) return null;
  const saveDepth = () => {
    const value = Number(depth);
    setDepth(undefined);
    if (depth === undefined || depth.trim() === "" || !Number.isFinite(value)) return;
    const loreDepth = Math.min(Math.max(Math.round(value), 0), 50);
    if (loreDepth !== settings.loreDepth) void attempt(() => saveSettings({ loreDepth }));
  };
  return (
    <section
      aria-label="How lorebooks are used"
      className="mt-6 flex flex-col gap-3 rounded-panel border border-line bg-card p-3.5"
    >
      <Toggle
        label="Use lorebooks in stories"
        help="Entries join a story when their keywords come up."
        checked={settings.loreIsOn}
        onChange={(on) => void attempt(() => saveSettings({ loreIsOn: on }))}
      />
      {settings.loreIsOn && (
        <>
          <Field
            label="Messages to search"
            help="How many of the latest messages are searched for keywords, from 0 to 50. A book can set its own number."
          >
            {(field) => (
              <TextInput
                id={field}
                type="number"
                inputMode="numeric"
                min={0}
                max={50}
                className="w-24"
                value={depth ?? String(settings.loreDepth)}
                onChange={(event) => setDepth(event.target.value)}
                onBlur={saveDepth}
              />
            )}
          </Field>
          <Toggle
            label="Match whole words only"
            help="So “art” doesn't match “party”."
            checked={settings.loreWholeWords}
            onChange={(on) => void attempt(() => saveSettings({ loreWholeWords: on }))}
          />
        </>
      )}
    </section>
  );
}
