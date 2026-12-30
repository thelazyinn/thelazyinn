import { ImagePlus, MoreHorizontal, PenLine, Plus, Upload } from "lucide-react";
import { useMemo, useState } from "react";
import { useQuery } from "../../lib/engine";
import { go, href } from "../../lib/nav";
import { useSettings } from "../../lib/settings";
import { Button, Chip, IconButton } from "../../ui/controls";
import { ONE_NAME } from "../../ui/ListRow";
import { EmptyState, ErrorState, Loading, Portrait } from "../../ui/layout";
import { HoldForMenu, Menu, type MenuItem } from "../../ui/overlays";
import { CharacterEditor } from "./CharacterEditor";
import { CharacterView } from "./CharacterView";
import { SearchBox } from "./common";
import { Frame, type Route } from "./Frame";
import { FromPictures } from "./FromPictures";
import { useImport } from "./Importer";
import { filterCharacters, tagsOf } from "./logic";
import { useCharacterMenu } from "./useItemMenus";

export function CharactersSection({ id, sub }: Route) {
  if (id === "new") return <CharacterEditor />;
  if (id === "from-pictures") return <FromPictures />;
  if (id && sub === "edit") return <CharacterEditor id={id} />;
  if (id) return <CharacterView id={id} />;
  return <CharacterList />;
}

function CharacterList() {
  const { pick, isBusy: isImporting } = useImport();
  const settings = useSettings();
  const showMature = settings?.showMatureContent === true;
  const { data, error, isLoading, reload } = useQuery("characters.list", undefined, ["characters"]);
  const [query, setQuery] = useState("");
  const itemsOf = useCharacterMenu();
  const [tag, setTag] = useState<string | null>(null);
  const [isNsfw, setIsNsfw] = useState<boolean | null>(null);
  const tags = useMemo(
    () => tagsOf((data ?? []).filter((card) => showMature || !card.isNsfw)),
    [data, showMature],
  );
  const hasBoth = data?.some((card) => card.isNsfw) && data.some((card) => !card.isNsfw);
  const rating = hasBoth ? isNsfw : null;
  const shown = useMemo(
    () => (data ? filterCharacters(data, { query, tag, isNsfw: rating }) : []),
    [data, query, tag, rating],
  );

  const create = (
    <Menu
      items={[
        {
          label: "Create manually",
          icon: <PenLine />,
          hint: "Write the name, description, and greetings yourself",
          onSelect: () => go("library", "characters", "new"),
        },
        {
          label: "From pictures",
          icon: <ImagePlus />,
          hint: "Upload up to four pictures and let the AI fill in the card",
          onSelect: () => go("library", "characters", "from-pictures"),
        },
        {
          label: "Import character",
          icon: <Upload />,
          hint: "Import a character card PNG or JSON file",
          isDisabled: isImporting,
          onSelect: pick,
        },
      ]}
    >
      <Button look="primary" size="sm" isBusy={isImporting} data-tour="new-character">
        <Plus aria-hidden />
        New
      </Button>
    </Menu>
  );

  let body = null;
  if (error) body = <ErrorState error={error} onRetry={reload} />;
  else if (isLoading || !data) body = <Loading shape="cards" label="Finding your characters" />;
  else if (data.length === 0) {
    body = (
      <EmptyState
        drawing="hearth"
        title="No characters yet"
        text="Create one from scratch, build one from pictures, or import a character card PNG or JSON file."
        action={create}
      />
    );
  } else {
    body = (
      <>
        {(tags.length > 0 || hasBoth) && (
          <fieldset className="inn-scroll-x -mx-4 mb-4 flex gap-2 px-4 md:mx-0 md:px-0">
            <legend className="sr-only">Filter characters</legend>
            <Chip
              isOn={tag === null && rating === null}
              onClick={() => {
                setTag(null);
                setIsNsfw(null);
              }}
            >
              All
            </Chip>
            {hasBoth &&
              [false, true].map((one) => (
                <Chip
                  key={String(one)}
                  isOn={rating === one}
                  onClick={() => setIsNsfw(rating === one ? null : one)}
                >
                  {one ? "NSFW" : "Not NSFW"}
                </Chip>
              ))}
            {tags.map((name) => (
              <Chip
                key={name}
                isOn={tag === name}
                onClick={() => setTag(tag === name ? null : name)}
              >
                {name}
              </Chip>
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
                  setIsNsfw(null);
                }}
              >
                Clear the filter
              </Button>
            }
          />
        ) : (
          <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {shown.map((card) => (
              <CharacterCard
                key={card.id}
                {...card}
                isCovered={card.isNsfw && !showMature}
                items={itemsOf(card)}
              />
            ))}
          </ul>
        )}
      </>
    );
  }

  return (
    <Frame
      section="characters"
      showImport={false}
      actions={data && data.length > 0 ? create : undefined}
    >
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
  isCovered,
  items,
}: {
  id: string;
  name: string;
  summary: string;
  avatarHash: string | null;
  /** An NSFW card while mature content is off. */
  isCovered: boolean;
  items: readonly MenuItem[];
}) {
  const card = (
    <li className="group relative">
      <a
        href={isCovered ? href("settings", "app") : href("library", "characters", id)}
        className="flex flex-col gap-2 rounded-card outline-offset-4"
      >
        <Portrait
          name={name}
          hash={avatarHash}
          isBlurred={isCovered}
          className="w-full rounded-card transition-[border-color,transform] group-hover:border-primary/60 group-hover:-translate-y-0.5"
          letterClassName="text-4xl"
        />
        <span className="min-w-0 px-0.5">
          <span className={`block text-sm font-medium text-text ${ONE_NAME}`} title={name}>
            {name}
          </span>
          {isCovered && (
            <span className="mt-0.5 block text-xs leading-normal text-muted">
              NSFW. Turn on mature content to open it.
            </span>
          )}
          {summary && !isCovered && (
            <span className="mt-0.5 line-clamp-2 text-xs leading-normal text-muted">{summary}</span>
          )}
        </span>
      </a>
      {!isCovered && (
        <div className="absolute top-2 right-2 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 has-[[data-popup-open]]:opacity-100 touch:hidden">
          <Menu items={items}>
            <IconButton
              label={`More for ${name}`}
              size="sm"
              className="border border-hairline bg-card shadow-[var(--shadow-card)]"
            >
              <MoreHorizontal />
            </IconButton>
          </Menu>
        </div>
      )}
    </li>
  );
  return isCovered ? card : <HoldForMenu items={items}>{card}</HoldForMenu>;
}
