import {
  Archive,
  ArchiveRestore,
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
import { Button, Field, TextInput } from "../../ui/controls";
import { type MenuItem, Sheet, useFeedback } from "../../ui/overlays";

export type StoryRef = {
  id: string;
  title: string;
  isPinned: boolean;
  isArchived: boolean;
  folderId: string | null;
};

type Dialog = { kind: "rename" | "move"; story: StoryRef };

/** What can be done to a story, shared by the list, the header and the details drawer. */
export function useStoryMenu(onGone: (id: string) => void) {
  const { attempt, confirm, toast } = useFeedback();
  const [dialog, setDialog] = useState<Dialog>();

  const update = (story: StoryRef, changes: { isPinned?: boolean; isArchived?: boolean }) =>
    attempt(() => ask("chats.update", { id: story.id, ...changes }));

  const exportAs = (story: StoryRef, format: "markdown" | "sillytavern") =>
    attempt(async () => {
      const file = await ask("chats.export", { id: story.id, format });
      if ((await platform.saveFile(file)) === "saved") toast("Saved");
    });

  const remove = async (story: StoryRef) => {
    const yes = await confirm({
      title: `Delete “${story.title}”?`,
      text: "The whole story, with its messages and notes, is deleted for good. This can't be undone.",
      yes: "Delete story",
      isShared: true,
      isDanger: true,
    });
    if (yes && (await attempt(() => ask("chats.delete", { ids: [story.id] })))) onGone(story.id);
  };

  const items = (story: StoryRef, options: { canOpen?: boolean } = {}): MenuItem[] => [
    options.canOpen && {
      label: "Open",
      icon: <ExternalLink />,
      onSelect: () => go("story", story.id),
    },
    { label: "Rename", icon: <Pencil />, onSelect: () => setDialog({ kind: "rename", story }) },
    {
      label: story.isPinned ? "Unpin" : "Pin to top",
      icon: story.isPinned ? <PinOff /> : <Pin />,
      onSelect: () => void update(story, { isPinned: !story.isPinned }),
    },
    {
      label: story.isArchived ? "Bring back from archive" : "Archive",
      icon: story.isArchived ? <ArchiveRestore /> : <Archive />,
      onSelect: () => void update(story, { isArchived: !story.isArchived }),
    },
    {
      label: "Move to folder",
      icon: <FolderInput />,
      onSelect: () => setDialog({ kind: "move", story }),
    },
    "line",
    {
      label: "Export as Markdown",
      icon: <Download />,
      onSelect: () => void exportAs(story, "markdown"),
    },
    {
      label: "Export for SillyTavern",
      icon: <Download />,
      onSelect: () => void exportAs(story, "sillytavern"),
    },
    "line",
    { label: "Delete…", icon: <Trash2 />, isDanger: true, onSelect: () => void remove(story) },
  ];

  const close = () => setDialog(undefined);
  const dialogs: ReactNode = (
    <>
      <RenameSheet story={dialog?.kind === "rename" ? dialog.story : undefined} onClose={close} />
      <MoveSheet story={dialog?.kind === "move" ? dialog.story : undefined} onClose={close} />
    </>
  );
  return { items, dialogs };
}

function RenameSheet({ story, onClose }: { story?: StoryRef; onClose: () => void }) {
  const { attempt } = useFeedback();
  return (
    <Sheet isOpen={story !== undefined} onClose={onClose} title="Rename story">
      {story && <RenameForm key={story.id} story={story} onDone={onClose} attempt={attempt} />}
    </Sheet>
  );
}

function RenameForm({
  story,
  onDone,
  attempt,
}: {
  story: StoryRef;
  onDone: () => void;
  attempt: (work: () => Promise<unknown>) => Promise<boolean>;
}) {
  const [title, setTitle] = useState(story.title);
  const save = async () => {
    if (await attempt(() => ask("chats.update", { id: story.id, title }))) onDone();
  };
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Field label="Name">
        {(id) => (
          <TextInput id={id} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
        )}
      </Field>
      <div className="flex justify-end gap-2">
        <Button look="quiet" onClick={onDone}>
          Cancel
        </Button>
        <Button look="primary" type="submit" disabled={!title.trim()}>
          Save
        </Button>
      </div>
    </form>
  );
}

function MoveSheet({ story, onClose }: { story?: StoryRef; onClose: () => void }) {
  const { attempt } = useFeedback();
  const folders = useQuery("folders.list", story ? undefined : null, ["folders"]);
  const move = async (folderId: string | null) => {
    if (story && (await attempt(() => ask("chats.update", { id: story.id, folderId })))) onClose();
  };
  const options = [{ id: null, name: "No folder" }, ...(folders.data ?? [])];
  return (
    <Sheet isOpen={story !== undefined} onClose={onClose} title="Move to folder">
      {folders.error && <p className="text-sm text-danger">Couldn't load your folders.</p>}
      {folders.data?.length === 0 && (
        <p className="mb-3 text-sm text-muted">
          You have no folders yet. Make one from the folders button above the story list.
        </p>
      )}
      <ul className="flex flex-col gap-1">
        {options.map((folder) => (
          <li key={folder.id ?? "none"}>
            <button
              type="button"
              onClick={() => void move(folder.id)}
              aria-current={folder.id === story?.folderId}
              className="flex min-h-11 w-full items-center rounded-control px-3 text-left text-sm hover:bg-accent aria-[current=true]:bg-primary/12 aria-[current=true]:font-medium"
            >
              {folder.name}
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

export const storyHref = (id: string) => href("story", id);
