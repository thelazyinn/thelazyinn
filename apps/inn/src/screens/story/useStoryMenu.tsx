import {
  Archive,
  ArchiveRestore,
  Check,
  Download,
  ExternalLink,
  FolderInput,
  Pencil,
  Pin,
  PinOff,
  Trash2,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { ask, platform, useQuery } from "../../lib/engine";
import { go, href } from "../../lib/nav";
import { Button, TextInput } from "../../ui/controls";
import { type MenuItem, Sheet, useFeedback } from "../../ui/overlays";
import { NameSheet } from "./NameSheet";

export type StoryRef = {
  id: string;
  title: string;
  isPinned: boolean;
  isArchived: boolean;
  folderId: string | null;
};

type Dialog = { kind: "rename" | "move" | "export"; story: StoryRef };

/** What can be done to a story, shared by the list, the header and the details drawer. */
export function useStoryMenu(onGone: (id: string) => void) {
  const { attempt, confirm, toast } = useFeedback();
  const [dialog, setDialog] = useState<Dialog>();
  const open = (kind: Dialog["kind"]) => (story: StoryRef) => setDialog({ kind, story });

  const actions = {
    rename: open("rename"),
    move: open("move"),
    export: open("export"),
    pin: (story: StoryRef) =>
      void attempt(() => ask("chats.update", { id: story.id, isPinned: !story.isPinned })),
    archive: async (story: StoryRef) => {
      const set = (isArchived: boolean) =>
        attempt(() => ask("chats.update", { id: story.id, isArchived }));
      if (!(await set(!story.isArchived))) return;
      toast(story.isArchived ? "Back in your stories" : "Moved to the archive", {
        action: { label: "Undo", onPress: () => void set(story.isArchived) },
      });
    },
    remove: async (story: StoryRef) => {
      const yes = await confirm({
        title: `Delete “${story.title}”?`,
        text: "The whole story, with its messages and notes, is deleted for good. This can't be undone.",
        yes: "Delete story",
        isShared: true,
        isDanger: true,
      });
      if (yes && (await attempt(() => ask("chats.delete", { ids: [story.id] })))) onGone(story.id);
    },
  };

  const items = (story: StoryRef, options: { canOpen?: boolean } = {}): MenuItem[] => [
    options.canOpen && {
      label: "Open",
      icon: <ExternalLink />,
      onSelect: () => go("story", story.id),
    },
    {
      label: story.isPinned ? "Unpin" : "Pin to top",
      icon: story.isPinned ? <PinOff /> : <Pin />,
      onSelect: () => actions.pin(story),
    },
    { label: "Rename…", icon: <Pencil />, onSelect: () => actions.rename(story) },
    { label: "Move to folder…", icon: <FolderInput />, onSelect: () => actions.move(story) },
    "line",
    { label: "Export…", icon: <Download />, onSelect: () => actions.export(story) },
    {
      label: story.isArchived ? "Bring back from archive" : "Archive",
      icon: story.isArchived ? <ArchiveRestore /> : <Archive />,
      onSelect: () => void actions.archive(story),
    },
    "line",
    {
      label: "Delete story…",
      icon: <Trash2 />,
      isDanger: true,
      onSelect: () => void actions.remove(story),
    },
  ];

  const close = () => setDialog(undefined);
  const of = (kind: Dialog["kind"]) => (dialog?.kind === kind ? dialog.story : undefined);
  const renaming = of("rename");
  const dialogs: ReactNode = (
    <>
      <NameSheet
        isOpen={renaming !== undefined}
        title="Rename story"
        name={renaming?.title ?? ""}
        onSave={(title) => attempt(() => ask("chats.update", { id: renaming?.id ?? "", title }))}
        onClose={close}
      />
      <MoveSheet story={of("move")} onClose={close} />
      <ExportSheet story={of("export")} onClose={close} />
    </>
  );
  return { items, dialogs, actions };
}

const ROW =
  "flex min-h-11 w-full items-center gap-2 rounded-control px-3 py-2 text-left text-sm hover:bg-accent";

function MoveSheet({ story, onClose }: { story?: StoryRef; onClose: () => void }) {
  const { attempt } = useFeedback();
  const folders = useQuery("folders.list", story ? undefined : null, ["folders"]);
  const [name, setName] = useState("");
  const close = () => {
    setName("");
    onClose();
  };
  const move = async (folderId: string | null) => {
    if (story && (await attempt(() => ask("chats.update", { id: story.id, folderId })))) close();
  };
  const moveToNew = async () => {
    const isMade = await attempt(async () => {
      const { id } = await ask("folders.save", { name: name.trim() });
      if (story) await ask("chats.update", { id: story.id, folderId: id });
    });
    if (isMade) close();
  };
  const options = [{ id: null, name: "No folder" }, ...(folders.data ?? [])];
  return (
    <Sheet isOpen={story !== undefined} onClose={close} title="Move to folder" asksFirst>
      {folders.error && <p className="text-sm text-danger">Couldn't load your folders.</p>}
      <ul className="flex flex-col gap-1">
        {options.map((folder) => {
          const isHere = folder.id === story?.folderId;
          return (
            <li key={folder.id ?? "none"}>
              <button
                type="button"
                onClick={() => void move(folder.id)}
                aria-current={isHere || undefined}
                className={ROW}
              >
                <span className="min-w-0 flex-1 wrap-anywhere">{folder.name}</span>
                {isHere && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
              </button>
            </li>
          );
        })}
      </ul>
      <form
        className="mt-3 flex gap-2 border-t border-hairline pt-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim()) void moveToNew();
        }}
      >
        <TextInput
          aria-label="New folder name"
          placeholder="New folder"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <Button type="submit" disabled={!name.trim()} className="shrink-0">
          Create and move
        </Button>
      </form>
    </Sheet>
  );
}

const FORMATS = [
  { id: "markdown", label: "Markdown", hint: "A text file to read, print or keep" },
  { id: "sillytavern", label: "SillyTavern", hint: "A chat file that SillyTavern can open" },
] as const;

function ExportSheet({ story, onClose }: { story?: StoryRef; onClose: () => void }) {
  const { attempt, toast } = useFeedback();
  const save = (format: (typeof FORMATS)[number]["id"]) =>
    attempt(async () => {
      if (!story) return;
      const file = await ask("chats.export", { id: story.id, format });
      if ((await platform.saveFile(file)) === "saved") toast(`Saved ${file.name}`);
      onClose();
    });
  return (
    <Sheet isOpen={story !== undefined} onClose={onClose} title="Export story">
      <ul className="flex flex-col gap-1">
        {FORMATS.map(({ id, label, hint }) => (
          <li key={id}>
            <button type="button" onClick={() => void save(id)} className={ROW}>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{label}</span>
                <span className="block text-xs text-muted">{hint}</span>
              </span>
              <Download className="size-4 shrink-0 text-muted" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

export const storyHref = (id: string) => href("story", id);
