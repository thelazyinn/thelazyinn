import { LayoutGrid, List, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ask } from "../../lib/engine";
import { go, swap } from "../../lib/nav";
import { useSettings } from "../../lib/settings";
import { useTabSwipe } from "../../lib/useTabSwipe";
import { Button, Choice, cx, IconButton, TAB_BAR, Tab, TextInput } from "../../ui/controls";
import { EmptyState, ErrorState, Loading, Page } from "../../ui/layout";
import { Sheet, useFeedback } from "../../ui/overlays";
import { glide } from "../../ui/timing";
import { useAddonList } from "../addons/addonStore";
import { useInstaller } from "../addons/Installer";
import { isMatureCard } from "../library/logic";
import { Tip } from "../tour/Tip";
import { DiscoverDetail } from "./DiscoverDetail";
import { type CardData, type CardLayout, ItemCard } from "./ItemCard";
import {
  addedVersions,
  fetchItemFile,
  fetchRegistry,
  isNewer,
  markAdded,
  matches,
  POLICY_URL,
  type Registry,
  type RegistryItem,
  registryAddress,
  thumbnailBlob,
  thumbnailUrl,
} from "./registry";
import { useAddToLibrary } from "./useAdd";

const LAYOUT_STORAGE_KEY = "lazyinn.discover.layout";
const listClass = (layout: CardLayout) =>
  layout === "grid"
    ? "grid grid-cols-2 gap-x-3.5 gap-y-5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5"
    : "grid grid-cols-[repeat(auto-fill,minmax(min(100%,24rem),1fr))] gap-3";

function loadLayout(): CardLayout {
  try {
    return localStorage.getItem(LAYOUT_STORAGE_KEY) === "list" ? "list" : "grid";
  } catch {
    return "grid";
  }
}

const SECTIONS = [
  { value: "characters", label: "Characters" },
  { value: "more", label: "Looks & presets" },
  { value: "addons", label: "Addons" },
];
const KINDS: Record<string, readonly string[]> = {
  characters: ["character"],
  more: ["theme", "preset", "lorebook"],
  addons: ["addon"],
};
const KIND_WORD: Record<string, string> = {
  character: "Character",
  theme: "Look",
  preset: "Preset",
  lorebook: "Lorebook",
  addon: "Addon",
};

const POLICY_TEXT = [
  "The registry lists warm, playful or dramatic work that a general audience can read, that you made or have the right to share.",
  "It doesn't list sexual or explicit content, anything that sexualises minors, real people, hate or harassment, other people's work posted without permission, or addons that hide what they do.",
  "Everything here is read by a person first. You can still add any card or addon yourself from a file or link.",
];

function Policy() {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="text-xs touch:min-h-11 text-muted underline decoration-muted/50 underline-offset-2 transition-colors hover:text-text"
        onClick={() => setIsOpen(true)}
      >
        What can be shared here
      </button>
      <Sheet isOpen={isOpen} onClose={() => setIsOpen(false)} title="What can be shared here">
        <div className="flex flex-col gap-3 text-sm leading-relaxed">
          {POLICY_TEXT.map((line) => (
            <p key={line}>{line}</p>
          ))}
          <a
            href={POLICY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="break-all text-primary underline"
          >
            Read the full rules: {POLICY_URL}
          </a>
        </div>
      </Sheet>
    </>
  );
}

function RegistryList({
  address,
  registry,
  error,
  onRetry,
  section,
  query,
  layout,
}: {
  address: string;
  registry?: Registry;
  error?: unknown;
  onRetry: () => void;
  section: string;
  query: string;
  layout: CardLayout;
}) {
  const { list } = useAddonList();
  const settings = useSettings();
  const showMature = settings?.showMatureContent === true;
  const { attempt } = useFeedback();
  const installer = useInstaller();
  const library = useAddToLibrary();
  const [, refresh] = useState(0);

  const cards = useMemo<CardData[]>(() => {
    const added = addedVersions();
    return (registry?.items ?? [])
      .filter(
        (item) =>
          KINDS[section]?.includes(item.kind) &&
          (showMature || !isMatureCard(item)) &&
          matches(item, query),
      )
      .map((item: RegistryItem) => {
        const have =
          item.kind === "addon" ? list?.find((a) => a.id === item.id)?.version : added[item.id];
        return {
          key: item.id,
          name: item.name,
          author: item.author,
          summary: item.summary,
          tags: item.tags,
          kindLabel: section === "more" ? KIND_WORD[item.kind] : undefined,
          mark:
            have === undefined ? undefined : isNewer(have, item.version) ? "update" : "installed",
          thumbnail: () => thumbnailUrl(address, item),
          onOpen: () => go("discover", section, item.id),
          onAdd: async () => {
            await attempt(async () => {
              const bytes = await fetchItemFile(address, item);
              if (item.kind === "addon") {
                await installer.fromBytes(
                  bytes,
                  { kind: "registry", address: `${address}#${item.id}` },
                  item.sha256,
                  item,
                );
                return;
              }
              const avatar =
                item.kind === "character" ? await thumbnailBlob(address, item) : undefined;
              if (
                await library.add(
                  {
                    name: item.file.split("/").pop() ?? item.name,
                    content: new Blob([bytes]),
                  },
                  avatar,
                )
              ) {
                markAdded(item.id, item.version);
                refresh((n) => n + 1);
              }
            });
          },
        };
      });
  }, [registry, section, query, list, address, attempt, installer, library, showMature]);

  if (error) {
    return (
      <EmptyState
        drawing="signpost"
        title="Discover isn't available right now"
        text="The tavern board couldn't be reached. You can still import any character card or addon from your Library."
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Button size="sm" onClick={onRetry}>
              Try again
            </Button>
            <Button look="quiet" size="sm" onClick={() => go("library", "characters")}>
              Open Library
            </Button>
          </div>
        }
      />
    );
  }
  if (!registry) return <Loading />;
  return (
    <>
      {cards.length === 0 ? (
        <EmptyState
          title="Nothing here"
          text={query ? "Nothing matches your search." : "This shelf is empty for now."}
        />
      ) : (
        <ul className={listClass(layout)}>
          {cards.map((card) => (
            <ItemCard key={card.key} card={card} layout={layout} />
          ))}
        </ul>
      )}
      {installer.dialogs}
      {library.dialogs}
    </>
  );
}

function CatalogList({
  addonId,
  query,
  layout,
}: {
  addonId: string;
  query: string;
  layout: CardLayout;
}) {
  const { attempt } = useFeedback();
  const library = useAddToLibrary();
  const [page, setPage] = useState(0);
  const [state, setState] = useState<{
    items: CardData[];
    hasMore: boolean;
    error?: unknown;
    isLoading: boolean;
  }>({ items: [], hasMore: false, isLoading: true });

  const load = useCallback(
    (at: number) => {
      setState((s) => ({
        ...s,
        isLoading: true,
        error: undefined,
        ...(at === 0 && { items: [] }),
      }));
      ask("addons.browse", { addonId, text: query, page: at }).then(
        (result) => {
          const cards = result.items.map<CardData>((item) => ({
            key: item.id,
            name: item.name,
            author: item.author ?? "",
            summary: item.summary ?? "",
            tags: [],
            kindLabel: KIND_WORD[item.kind] ?? item.kind,
            thumbnail: async () => {
              const t = item.thumbnail;
              if (!t) return undefined;
              const bytes = Uint8Array.from(atob(t.data), (c) => c.charCodeAt(0));
              return URL.createObjectURL(new Blob([bytes], { type: t.mimeType }));
            },
            onAdd: async () => {
              await attempt(async () => {
                const file = await ask("addons.download", { addonId, itemId: item.id });
                await library.add({ name: file.name, content: file.content });
              });
            },
          }));
          setState((s) => ({
            items: at === 0 ? cards : [...s.items, ...cards],
            hasMore: result.hasMore,
            isLoading: false,
          }));
        },
        (error) => setState((s) => ({ ...s, error, isLoading: false })),
      );
    },
    [addonId, query, attempt, library],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new search starts again from page one
  useEffect(() => {
    setPage(0);
    load(0);
  }, [addonId, query]);

  if (state.error) return <ErrorState error={state.error} onRetry={() => load(page)} />;
  if (state.isLoading && state.items.length === 0) return <Loading />;
  return (
    <>
      {state.items.length === 0 ? (
        <EmptyState title="Nothing found" text="Try other words." />
      ) : (
        <ul className={listClass(layout)}>
          {state.items.map((card) => (
            <ItemCard key={card.key} card={card} layout={layout} />
          ))}
        </ul>
      )}
      {state.hasMore && (
        <Button
          size="sm"
          className="mx-auto mt-4"
          isBusy={state.isLoading}
          onClick={() => {
            setPage(page + 1);
            load(page + 1);
          }}
        >
          Show more
        </Button>
      )}
      {library.dialogs}
    </>
  );
}

export function DiscoverScreen({ path }: { path: string[] }) {
  const [sectionParam, itemId] = path;
  const address = registryAddress();
  const [registryState, setRegistryState] = useState<{ registry?: Registry; error?: unknown }>({});
  const loadRegistry = useCallback(() => {
    setRegistryState({});
    fetchRegistry(address).then(
      (registry) => setRegistryState({ registry }),
      (error) => setRegistryState({ error }),
    );
  }, [address]);
  useEffect(loadRegistry, [loadRegistry]);

  const { list } = useAddonList();
  const sources = (list ?? []).filter((a) => a.catalog && a.isEnabled && a.status === "running");
  const options = useMemo(
    () => [
      ...SECTIONS,
      ...sources.map((a) => ({ value: `source:${a.id}`, label: a.catalog ?? a.name })),
    ],
    [sources],
  );
  const optionValues = useMemo(() => options.map((o) => o.value), [options]);
  const active =
    sectionParam && options.some((o) => o.value === sectionParam) ? sectionParam : "characters";
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState("");
  const [layout, setLayoutState] = useState<CardLayout>(loadLayout);
  const setLayout = (next: CardLayout) => {
    setLayoutState(next);
    try {
      localStorage.setItem(LAYOUT_STORAGE_KEY, next);
    } catch {
      // Ignore storage quota errors cleanly.
    }
  };
  const source = active.startsWith("source:") ? active.slice(7) : undefined;
  const navRef = useRef<HTMLElement>(null);

  const selectSection = useCallback((next: string) => swap("discover", next), []);
  const swipe = useTabSwipe(optionValues, active, selectSection);

  useEffect(() => {
    const current = navRef.current?.querySelector<HTMLElement>(
      `[data-tab="${CSS.escape(active)}"]`,
    );
    current?.scrollIntoView({ behavior: glide(), block: "nearest", inline: "nearest" });
  }, [active]);

  if (itemId && !source) {
    const item = registryState.registry?.items.find((entry) => entry.id === itemId);
    if (registryState.error) {
      return (
        <Page title="Discover" onBack={() => go("discover", active)}>
          <ErrorState error={registryState.error} onRetry={loadRegistry} />
        </Page>
      );
    }
    if (!registryState.registry) {
      return (
        <Page title="Discover" onBack={() => go("discover", active)}>
          <Loading />
        </Page>
      );
    }
    if (!item) {
      return (
        <Page title="Not found" onBack={() => go("discover", active)}>
          <EmptyState
            title="Item not found"
            text="This item is no longer listed in Discover."
            action={
              <Button size="sm" onClick={() => go("discover", active)}>
                Back to Discover
              </Button>
            }
          />
        </Page>
      );
    }
    return <DiscoverDetail address={address} item={item} onBack={() => go("discover", active)} />;
  }

  return (
    <Page title="Discover" guide="discover" isWide>
      <div {...swipe} className="min-h-[60dvh]">
        <Tip id="discover" />
        <form
          className="mb-6 flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            setQuery(typed);
          }}
        >
          {options.length <= 4 ? (
            <nav
              ref={navRef}
              aria-label="Discover sections"
              className={cx(TAB_BAR, "overflow-x-auto [scrollbar-width:none]")}
            >
              {options.map((option) => {
                const isCurrent = option.value === active;
                return (
                  <Tab
                    key={option.value}
                    layoutId="discover-tab-underline"
                    isCurrent={isCurrent}
                    data-tab={option.value}
                    aria-pressed={isCurrent}
                    onClick={() => selectSection(option.value)}
                  >
                    {option.label}
                  </Tab>
                );
              })}
            </nav>
          ) : (
            <Choice
              label="What to look at"
              value={active}
              onChange={selectSection}
              options={options}
            />
          )}
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 max-w-md flex-1">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted touch:left-4 touch:size-4.5"
                aria-hidden
              />
              <TextInput
                type="search"
                aria-label="Search"
                placeholder="Name, tag or author…"
                className="pl-9 touch:pl-11"
                value={typed}
                onChange={(e) => {
                  setTyped(e.target.value);
                  if (!source) setQuery(e.target.value);
                }}
              />
            </div>
            <fieldset
              aria-label="View layout"
              className="ml-auto inline-flex shrink-0 items-center gap-0.5 rounded-control border border-hairline bg-surface p-0.5 touch:rounded-full touch:p-1"
            >
              <IconButton
                label="Grid view"
                size="sm"
                aria-pressed={layout === "grid"}
                className={cx(layout === "grid" && "bg-primary/12 text-primary")}
                onClick={() => setLayout("grid")}
              >
                <LayoutGrid />
              </IconButton>
              <IconButton
                label="List view"
                size="sm"
                aria-pressed={layout === "list"}
                className={cx(layout === "list" && "bg-primary/12 text-primary")}
                onClick={() => setLayout("list")}
              >
                <List />
              </IconButton>
            </fieldset>
          </div>
        </form>
        {source ? (
          <CatalogList key={source} addonId={source} query={query} layout={layout} />
        ) : (
          <RegistryList
            address={address}
            registry={registryState.registry}
            error={registryState.error}
            onRetry={loadRegistry}
            section={active}
            query={query}
            layout={layout}
          />
        )}
        <div className="mt-8 flex justify-center">
          <Policy />
        </div>
      </div>
    </Page>
  );
}
