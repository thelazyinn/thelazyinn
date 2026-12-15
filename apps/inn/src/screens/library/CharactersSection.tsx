import { Plus, User } from "lucide-react";
import { useMemo, useState } from "react";
import { useQuery } from "../../lib/engine";
import { go, href } from "../../lib/nav";
import { useSettings } from "../../lib/settings";
import { Button, cx } from "../../ui/controls";
import { EmptyState, ErrorState, Loading, Portrait } from "../../ui/layout";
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
  const settings = useSettings();
  const showMature = settings?.showMatureContent === true;
  const { data, error, isLoading, reload } = useQuery("characters.list", undefined, ["characters"]);
  const [query, setQuery] = useState("");
  const [tag, setTag] = useState<string | null>(null);
  const visible = useMemo(
    () => (data ? filterCharacters(data, { query: "", tag: null, showMature }) : []),
    [data, showMature],
  );
  const tags = useMemo(() => tagsOf(visible), [visible]);
  const shown = useMemo(
    () => (data ? filterCharacters(data, { query, tag, showMature }) : []),
    [data, query, tag, showMature],
  );

  const create = (
    <Button look="primary" size="sm" onClick={() => go("library", "characters", "new")}>
      <Plus aria-hidden />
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
        text="Create one from scratch, or drop a character card PNG or JSON file here."
        action={
          <div className="flex gap-2">
            {create}
            <Button size="sm" onClick={pick}>
              Import
            </Button>
          </div>
        }
      />
    );
  } else {
    body = (
      <>
        {tags.length > 0 && (
          <fieldset className="inn-scroll-x -mx-4 mb-4 flex gap-1.5 px-4 md:mx-0 md:px-0">
            <legend className="sr-only">Filter by tag</legend>
            {[null, ...tags].map((name) => (
              <button
                key={name ?? "all"}
                type="button"
                aria-pressed={tag === name}
                onClick={() => setTag(name)}
                className={cx(
                  "min-h-7.5 shrink-0 rounded-full border px-2.5 text-xs font-medium transition-colors",
                  tag === name
                    ? "border-primary/50 bg-primary/12 text-text"
                    : "border-hairline text-muted hover:text-text",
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
                size="sm"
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
          <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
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
        <div className="mb-3 flex max-w-md">
          <SearchBox value={query} onChange={setQuery} label="Search characters…" />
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
  return (
    <a
      href={href("library", "characters", id)}
      className="group flex flex-col gap-2 rounded-2xl outline-offset-4"
    >
      <Portrait
        name={name}
        hash={avatarHash}
        className="w-full rounded-2xl transition-[border-color,transform] duration-150 group-hover:border-primary/60 group-hover:-translate-y-0.5"
        letterClassName="text-4xl"
      />
      <span className="min-w-0 px-0.5">
        <span className="block truncate text-[14px] font-medium text-text">{name}</span>
        {summary && (
          <span className="mt-0.5 line-clamp-2 text-[12.5px] leading-snug text-muted">
            {summary}
          </span>
        )}
      </span>
    </a>
  );
}
