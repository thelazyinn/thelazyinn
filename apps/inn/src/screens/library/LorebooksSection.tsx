import { BookText, Plus } from "lucide-react";
import { useState } from "react";
import { useQuery } from "../../lib/engine";
import { go, href } from "../../lib/nav";
import { Button } from "../../ui/controls";
import { EmptyState, ErrorState, Loading } from "../../ui/layout";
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
    <Button look="primary" onClick={() => go("library", "lorebooks", "new")}>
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
                  className="flex min-h-16 items-center gap-3 rounded-2xl border border-line bg-card p-3 shadow-[var(--shadow-card)] transition-[background-color,border-color] duration-150 hover:border-primary active:bg-accent"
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
                    <span className="shrink-0 rounded-full bg-accent px-2.5 py-0.5 text-xs">
                      Used everywhere
                    </span>
                  )}
                  {!book.isEnabled && (
                    <span className="shrink-0 rounded-full border border-line px-2.5 py-0.5 text-xs text-muted">
                      Off
                    </span>
                  )}
                </a>
              </li>
            ))}
          </ul>
        )}
      </>
    );
  }
  return (
    <Frame section="lorebooks" actions={data && data.length > 0 ? create : undefined}>
      {body}
    </Frame>
  );
}
