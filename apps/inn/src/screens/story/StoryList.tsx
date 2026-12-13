import type { ChatSummary } from "@thelazyinn/core";
import { Archive, FolderCog, MoreHorizontal, Pin, Plus, Search, X } from "lucide-react";
import { useState } from "react";
import { useEngineEvent, useQuery } from "../../lib/engine";
import { go, swap } from "../../lib/nav";
import { Button, cx, IconButton, TextInput } from "../../ui/controls";
import { Avatar, EmptyState, ErrorState, Loading } from "../../ui/layout";
import { Menu } from "../../ui/overlays";
import { FoldersSheet } from "./FoldersSheet";
import { formatWhen, plainPreview } from "./format";
import { useDebounced, useLatest } from "./hooks";
import { NewStorySheet } from "./NewStorySheet";
import { storyHref, useStoryMenu } from "./useStoryMenu";

const PAGE = 40;
type Filter = { kind: "all" } | { kind: "folder"; id: string } | { kind: "archived" };

export function StoryList({ activeId }: { activeId?: string }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>({ kind: "all" });
  const [limit, setLimit] = useState(PAGE);
  const [isNew, setNew] = useState(false);
  const [isFolders, setFolders] = useState(false);
  const words = useDebounced(query.trim(), 250);
  const menu = useStoryMenu((id) => id === activeId && swap());

  const folders = useQuery("folders.list", undefined, ["folders"]);
  const list = useQuery(
    "chats.list",
    {
      archived: filter.kind === "archived",
      ...(filter.kind === "folder" && { folderId: filter.id }),
      limit,
    },
    ["chats", "cast", "folders", "messages"],
  );
  const found = useQuery("chats.search", words ? { query: words } : null, ["chats", "messages"]);
  useEngineEvent("turn", ({ stage }) => {
    if (stage === "ended" || stage === "preparing") void list.reload();
  });

  const shown = useLatest(list.data);
  const choose = (next: Filter) => {
    setFilter(next);
    setLimit(PAGE);
  };
  const isSame = (a: Filter, b: Filter) =>
    a.kind === b.kind && (a.kind !== "folder" || (b.kind === "folder" && a.id === b.id));
  const chips: { filter: Filter; label: string }[] = [
    { filter: { kind: "all" }, label: "All" },
    ...(folders.data ?? []).map((folder) => ({
      filter: { kind: "folder", id: folder.id } as Filter,
      label: folder.name,
    })),
    { filter: { kind: "archived" }, label: "Archived" },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex min-h-14 shrink-0 items-center gap-1 px-4 pt-[env(safe-area-inset-top)]">
        <h1 className="flex-1 text-lg font-semibold">Stories</h1>
        <IconButton label="Folders" onClick={() => setFolders(true)}>
          <FolderCog />
        </IconButton>
        <Button look="primary" onClick={() => setNew(true)}>
          <Plus className="size-4" aria-hidden /> New story
        </Button>
      </header>
      <div className="relative px-4 pb-2">
        <Search
          className="pointer-events-none absolute top-1/2 left-7 size-4 -translate-y-[70%] text-muted"
          aria-hidden
        />
        <TextInput
          type="search"
          aria-label="Search stories"
          placeholder="Search stories and messages"
          className="pr-9 pl-9"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {query && (
          <IconButton
            label="Clear search"
            className="absolute top-0 right-5 size-10 md:size-10"
            onClick={() => setQuery("")}
          >
            <X />
          </IconButton>
        )}
      </div>
      {!query && (
        <div role="toolbar" aria-label="Show" className="flex gap-1.5 overflow-x-auto px-4 pb-2">
          {chips.map((chip) => (
            <button
              key={chip.filter.kind === "folder" ? chip.filter.id : chip.filter.kind}
              type="button"
              aria-pressed={isSame(chip.filter, filter)}
              onClick={() => choose(chip.filter)}
              className="min-h-9 shrink-0 rounded-full border border-line px-3 text-sm text-muted transition hover:text-text aria-pressed:border-primary aria-pressed:text-text"
            >
              {chip.label}
            </button>
          ))}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-4">
        {query ? (
          <SearchResults found={found} isWaiting={query.trim() !== words} activeId={activeId} />
        ) : (
          <>
            {list.isLoading && !shown && <Loading />}
            {list.error && !shown && (
              <ErrorState error={list.error} onRetry={() => void list.reload()} />
            )}
            {shown?.chats.length === 0 && (
              <EmptyState
                title={filter.kind === "archived" ? "Nothing archived" : "No stories here yet"}
                text={
                  filter.kind === "all"
                    ? "Start one with a character from your library."
                    : "Stories you put here will show up in this list."
                }
                action={
                  filter.kind === "all" && (
                    <Button look="primary" onClick={() => setNew(true)}>
                      New story
                    </Button>
                  )
                }
              />
            )}
            <ul className="flex flex-col gap-0.5">
              {shown?.chats.map((chat) => (
                <StoryRow
                  key={chat.id}
                  chat={chat}
                  isActive={chat.id === activeId}
                  items={menu.items({ ...chat })}
                />
              ))}
            </ul>
            {shown?.hasMore && (
              <div className="flex justify-center py-3">
                <Button
                  look="quiet"
                  isBusy={list.isLoading}
                  onClick={() => setLimit((now) => now + PAGE)}
                >
                  Show more stories
                </Button>
              </div>
            )}
          </>
        )}
      </div>
      {menu.dialogs}
      <FoldersSheet isOpen={isFolders} onClose={() => setFolders(false)} />
      <NewStorySheet
        isOpen={isNew}
        folderId={filter.kind === "folder" ? filter.id : null}
        onClose={() => setNew(false)}
      />
    </div>
  );
}

function StoryRow({
  chat,
  isActive,
  items,
}: {
  chat: ChatSummary;
  isActive: boolean;
  items: Parameters<typeof Menu>[0]["items"];
}) {
  return (
    <li className="group relative">
      <a
        href={storyHref(chat.id)}
        aria-current={isActive ? "page" : undefined}
        className={cx(
          "flex min-h-16 items-center gap-3 rounded-xl py-2 pr-12 pl-2 transition hover:bg-accent/60",
          isActive && "bg-accent",
        )}
      >
        <AvatarStack avatars={chat.avatars} title={chat.title} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            {chat.isPinned && (
              <Pin className="size-3.5 shrink-0 text-primary" aria-label="Pinned" />
            )}
            {chat.isArchived && (
              <Archive className="size-3.5 shrink-0 text-muted" aria-label="Archived" />
            )}
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{chat.title}</span>
            <time className="shrink-0 text-xs text-muted">{formatWhen(chat.lastActivityAt)}</time>
          </span>
          <span className="block truncate text-sm text-muted">
            {chat.isReplying ? (
              <span className="inline-flex items-center gap-1.5 text-primary">
                <span className="size-2 animate-pulse rounded-full bg-primary" aria-hidden />
                Replying…
              </span>
            ) : (
              plainPreview(chat.preview) || "No messages yet"
            )}
          </span>
        </span>
      </a>
      <div className="absolute top-1/2 right-1 -translate-y-1/2 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100 md:has-[[data-state=open]]:opacity-100">
        <Menu items={items}>
          <IconButton label={`More for ${chat.title}`}>
            <MoreHorizontal />
          </IconButton>
        </Menu>
      </div>
    </li>
  );
}

function AvatarStack({ avatars, title }: { avatars: ChatSummary["avatars"]; title: string }) {
  const people = avatars.length > 0 ? avatars : [{ name: title, hash: null }];
  const numbered = people.map((person, index) => ({ person, id: String(index) }));
  return (
    <span className="flex shrink-0">
      {numbered.map(({ person, id }, index) => (
        <Avatar
          key={id}
          name={person.name}
          hash={person.hash}
          className={cx("size-11 ring-2 ring-bg", index > 0 && "-ml-5 size-9 self-end")}
        />
      ))}
    </span>
  );
}

function SearchResults({
  found,
  isWaiting,
  activeId,
}: {
  found: ReturnType<typeof useQuery<"chats.search">>;
  isWaiting: boolean;
  activeId?: string;
}) {
  const results = useLatest(found.data);
  if (found.error) return <ErrorState error={found.error} onRetry={() => void found.reload()} />;
  if (!results) return <Loading label="Searching" />;
  if (results.length === 0 && !isWaiting && !found.isLoading) {
    return <EmptyState title="Nothing found" text="Try other words, or fewer of them." />;
  }
  return (
    <ul className="flex flex-col gap-0.5" aria-label="Search results">
      {results.map((hit) => (
        <li key={`${hit.chatId}-${hit.messageId ?? "title"}`}>
          <button
            type="button"
            onClick={() => go("story", hit.chatId)}
            aria-current={hit.chatId === activeId ? "page" : undefined}
            className="flex min-h-14 w-full flex-col justify-center rounded-xl px-3 py-2 text-left hover:bg-accent/60 aria-[current=page]:bg-accent"
          >
            <span className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{hit.title}</span>
              <time className="shrink-0 text-xs text-muted">{formatWhen(hit.createdAt)}</time>
            </span>
            {hit.text && <span className="line-clamp-2 text-sm text-muted">{hit.text}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}
