import { Archive, Download, Eye, FolderInput, Pin, Trash2, X } from "lucide-react";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { ask } from "../../lib/engine";
import { swap } from "../../lib/nav";
import { Button, cx, Field, IconButton, TextInput } from "../../ui/controls";
import { Sheet, useFeedback } from "../../ui/overlays";
import { CastSection } from "./CastSection";
import { LorebooksSection } from "./LorebooksSection";
import { NotesSection } from "./NotesSection";
import { ReplySettings } from "./ReplySettings";
import type { StoryMeta } from "./useStory";
import { useStoryMenu } from "./useStoryMenu";

const desktopDock = window.matchMedia("(min-width: 1024px)");
const subscribeDock = (listener: () => void) => {
  desktopDock.addEventListener("change", listener);
  return () => desktopDock.removeEventListener("change", listener);
};
const useCanDock = () => useSyncExternalStore(subscribeDock, () => desktopDock.matches);

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-b border-hairline py-4 first:pt-1 last:border-b-0">
      <h3 className="mb-3 text-xs font-semibold tracking-wider text-muted uppercase">{title}</h3>
      {children}
    </section>
  );
}

/**
 * Story inspector: docks side-by-side on wide desktops (>=1024px) so chat & composer remain fully
 * visible, and opens as a swipeable bottom sheet on phones & narrow windows.
 */
export function DetailsDrawer({
  isOpen,
  onClose,
  chatId,
  meta,
  isBusy,
  replacing,
  onReplacing,
  onInspect,
}: {
  isOpen: boolean;
  onClose: () => void;
  chatId: string;
  meta: StoryMeta;
  isBusy: boolean;
  replacing: string | undefined;
  onReplacing: (id: string | undefined) => void;
  onInspect: () => void;
}) {
  const canDock = useCanDock();
  const menu = useStoryMenu((id) => id === chatId && swap());
  const story = {
    id: chatId,
    title: meta.title,
    isPinned: meta.isPinned,
    isArchived: meta.isArchived,
    folderId: meta.folderId,
  };
  const allItems = menu
    .items(story)
    .flatMap((item) => (item && item !== "line" && item.label !== "Rename" ? [item] : []));

  const findAction = (prefix: string) =>
    allItems.find((item) => item.label.toLowerCase().startsWith(prefix.toLowerCase()));
  const pinAction = findAction("pin") ?? findAction("unpin");
  const archiveAction = findAction("archive") ?? findAction("unarchive");
  const folderAction = findAction("move to folder") ?? findAction("folder");
  const exportItems = allItems.filter((item) => item.label.toLowerCase().startsWith("export"));
  const deleteAction = allItems.find((item) => item.isDanger);

  useEffect(() => {
    if (!isOpen || !canDock) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, canDock, onClose]);

  const content = (
    <>
      <Block title="Story">
        <TitleField key={meta.title} chatId={chatId} title={meta.title} />
        <div className="mt-3 grid grid-cols-3 gap-1.5">
          {pinAction && (
            <QuickAction
              icon={<Pin />}
              label={meta.isPinned ? "Unpin" : "Pin"}
              active={meta.isPinned}
              onClick={pinAction.onSelect}
            />
          )}
          {archiveAction && (
            <QuickAction
              icon={<Archive />}
              label={meta.isArchived ? "Unarchive" : "Archive"}
              active={meta.isArchived}
              onClick={archiveAction.onSelect}
            />
          )}
          {folderAction && (
            <QuickAction icon={<FolderInput />} label="Folder" onClick={folderAction.onSelect} />
          )}
        </div>
      </Block>
      <Block title="Cast & persona">
        <CastSection
          chatId={chatId}
          meta={meta}
          isBusy={isBusy}
          replacing={replacing}
          onReplacing={onReplacing}
        />
      </Block>
      <Block title="How the AI writes">
        <ReplySettings chatId={chatId} meta={meta} />
      </Block>
      <Block title="Pinned notes">
        <NotesSection chatId={chatId} notes={meta.notes} />
      </Block>
      <Block title="Lorebooks">
        <LorebooksSection chatId={chatId} />
      </Block>
      <Block title="Tools & export">
        <div className="flex flex-col divide-y divide-hairline overflow-hidden rounded-xl border border-hairline bg-card/70">
          <UtilityRow
            icon={<Eye />}
            label="Inspect prompt"
            onClick={() => {
              if (!canDock) onClose();
              onInspect();
            }}
          />
          {exportItems.map((item) => (
            <UtilityRow
              key={item.label}
              icon={<Download />}
              label={item.label}
              onClick={item.onSelect}
            />
          ))}
          {deleteAction && (
            <UtilityRow
              icon={<Trash2 />}
              label="Delete story…"
              isDanger
              onClick={deleteAction.onSelect}
            />
          )}
        </div>
      </Block>
    </>
  );

  return (
    <>
      {canDock ? (
        isOpen && (
          <aside
            aria-label="About this story"
            className="flex h-full w-84 shrink-0 flex-col border-l border-hairline bg-sidebar"
          >
            <header className="flex min-h-13 shrink-0 items-center gap-2 border-b border-hairline pr-2 pl-4">
              <h2 className="min-w-0 flex-1 truncate text-sm font-semibold tracking-tight">
                About this story
              </h2>
              <IconButton label="Close story details" size="sm" onClick={onClose}>
                <X />
              </IconButton>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
              {content}
            </div>
          </aside>
        )
      ) : (
        <Sheet isOpen={isOpen} onClose={onClose} side title="About this story">
          {content}
        </Sheet>
      )}
      {menu.dialogs}
    </>
  );
}

function QuickAction({
  icon,
  label,
  active = false,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cx(
        "flex flex-col items-center justify-center gap-1 rounded-xl border border-hairline py-2 text-xs font-medium transition-colors [&_svg]:size-4",
        active
          ? "border-primary/40 bg-primary/12 text-primary"
          : "bg-card/70 text-muted hover:bg-accent hover:text-text",
      )}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

function UtilityRow({
  icon,
  label,
  isDanger = false,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  isDanger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        "flex min-h-10 w-full items-center gap-2.5 px-3 text-left text-[13px] font-medium transition-colors hover:bg-accent/70 md:min-h-9 [&_svg]:size-4 [&_svg]:shrink-0",
        isDanger ? "text-danger" : "text-text [&_svg]:text-muted",
      )}
    >
      {icon}
      <span className="flex-1 truncate">{label}</span>
    </button>
  );
}

function TitleField({ chatId, title }: { chatId: string; title: string }) {
  const { attempt } = useFeedback();
  const [text, setText] = useState(title);
  return (
    <Field label="Name">
      {(id) => (
        <div className="flex gap-1.5">
          <TextInput id={id} value={text} onChange={(event) => setText(event.target.value)} />
          <Button
            size="sm"
            disabled={!text.trim() || text.trim() === title}
            onClick={() => void attempt(() => ask("chats.update", { id: chatId, title: text }))}
          >
            Save
          </Button>
        </div>
      )}
    </Field>
  );
}
