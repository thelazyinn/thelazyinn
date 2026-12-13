import { Plus, User } from "lucide-react";
import { useMemo, useState } from "react";
import { usePicture, useQuery } from "../../lib/engine";
import { go, href } from "../../lib/nav";
import { Button, cx } from "../../ui/controls";
import { EmptyState, ErrorState, Loading } from "../../ui/layout";
import { CharacterEditor } from "./CharacterEditor";
import { CharacterView } from "./CharacterView";
import { SearchBox } from "./common";
import { Frame, type Route } from "./Frame";
import { useImport } from "./Importer";
import { filterCharacters, tagsOf } from "./logic";

export function CharactersSection({ id, sub }: Route) {
  if (id === "new") return <CharacterEditor />;
  if (id && sub === "edit") return <CharacterEditor id={id} />;
  if (id) return <CharacterView id={id} />;
  return <CharacterList />;
}

function CharacterList() {
  const { pick } = useImport();
  const { data, error, isLoading, reload } = useQuery("characters.list", undefined, ["characters"]);
  const [query, setQuery] = useState("");
  const [tag, setTag] = useState<string | null>(null);
  const tags = useMemo(() => (data ? tagsOf(data) : []), [data]);
  const shown = useMemo(
    () => (data ? filterCharacters(data, { query, tag }) : []),
    [data, query, tag],
  );

  const create = (
    <Button look="primary" onClick={() => go("library", "characters", "new")}>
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
        icon={<User />}
        title="No characters yet"
        text="Make one, or import a character card you have. You can also drop files here."
        action={
          <div className="flex gap-2">
            {create}
            <Button onClick={pick}>Import</Button>
          </div>
        }
      />
    );
  } else {
    body = (
      <>
        {tags.length > 0 && (
          <fieldset className="-mx-4 mb-4 flex gap-1.5 overflow-x-auto px-4 md:mx-0 md:px-0">
            <legend className="sr-only">Filter by tag</legend>
            {[null, ...tags].map((name) => (
              <button
                key={name ?? "all"}
                type="button"
                aria-pressed={tag === name}
                onClick={() => setTag(name)}
                className={cx(
                  "min-h-11 shrink-0 rounded-full border px-3 text-sm transition md:min-h-8",
                  tag === name
                    ? "border-primary bg-accent"
                    : "border-line text-muted hover:text-text",
                )}
              >
                {name ?? "All"}
              </button>
            ))}
          </fieldset>
        )}
        {shown.length === 0 ? (
          <EmptyState
            title="Nobody matches"
            text="Try another word or tag."
            action={
              <Button
                onClick={() => {
                  setQuery("");
                  setTag(null);
                }}
              >
                Clear the filter
              </Button>
            }
          />
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {shown.map((card) => (
              <li key={card.id}>
                <CharacterCard {...card} />
              </li>
            ))}
          </ul>
        )}
      </>
    );
  }

  return (
    <Frame section="characters" actions={data && data.length > 0 ? create : undefined}>
      {data && data.length > 0 && (
        <div className="mb-3 flex">
          <SearchBox value={query} onChange={setQuery} label="Search characters" />
        </div>
      )}
      {body}
    </Frame>
  );
}

function CharacterCard({
  id,
  name,
  summary,
  avatarHash,
}: {
  id: string;
  name: string;
  summary: string;
  avatarHash: string | null;
}) {
  const url = usePicture(avatarHash);
  return (
    <a
      href={href("library", "characters", id)}
      className="group flex flex-col gap-2 rounded-2xl outline-offset-4"
    >
      <span className="flex aspect-2/3 w-full items-center justify-center overflow-hidden rounded-2xl border border-line bg-accent text-4xl font-semibold text-primary uppercase transition group-hover:border-primary">
        {url ? (
          <img src={url} alt="" className="size-full object-cover object-top" />
        ) : (
          <span aria-hidden>{[...name.trim()][0] ?? "?"}</span>
        )}
      </span>
      <span className="min-w-0">
        <span className="block truncate font-medium">{name}</span>
        {summary && <span className="line-clamp-2 text-sm text-muted">{summary}</span>}
      </span>
    </a>
  );
}
