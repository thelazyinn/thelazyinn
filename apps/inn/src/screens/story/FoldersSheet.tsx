import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { Button, IconButton, TextInput } from "../../ui/controls";
import { ErrorState, Loading } from "../../ui/layout";
import { Sheet, useFeedback } from "../../ui/overlays";

/** Make, rename and delete the folders that stories sit in. */
export function FoldersSheet({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const folders = useQuery("folders.list", isOpen ? undefined : null, ["folders"]);
  const { attempt, confirm } = useFeedback();
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string }>();
  const [asking, setAsking] = useState<{ id: string; name: string; count: number }>();

  const add = async () => {
    if (await attempt(() => ask("folders.save", { name }))) setName("");
  };
  const rename = async () => {
    if (editing && (await attempt(() => ask("folders.save", editing)))) setEditing(undefined);
  };
  const askToDelete = async (folder: { id: string; name: string }) => {
    try {
      const count = await ask("library.usedBy", { kind: "folders", id: folder.id });
      if (count === 0) {
        const yes = await confirm({
          title: `Delete the folder “${folder.name}”?`,
          text: "The folder is empty.",
          yes: "Delete folder",
          isShared: true,
          isDanger: true,
        });
        if (yes) await attempt(() => ask("folders.delete", { id: folder.id, stories: "keep" }));
      } else setAsking({ ...folder, count });
    } catch (error) {
      await attempt(() => Promise.reject(error));
    }
  };
  const deleteWithStories = async (folder: { id: string; name: string; count: number }) => {
    const yes = await confirm({
      title: `Delete ${folder.count} ${folder.count === 1 ? "story" : "stories"} for good?`,
      text: `Everything in “${folder.name}” goes: the stories, their messages and notes. This can't be undone.`,
      yes: "Delete folder and stories",
      isShared: true,
      isDanger: true,
    });
    if (yes && (await attempt(() => ask("folders.delete", { id: folder.id, stories: "delete" })))) {
      setAsking(undefined);
    }
  };
  const keepStories = async (folder: { id: string }) => {
    if (await attempt(() => ask("folders.delete", { id: folder.id, stories: "keep" }))) {
      setAsking(undefined);
    }
  };

  return (
    <>
      <Sheet isOpen={isOpen} onClose={onClose} title="Folders">
        <form
          className="mb-4 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void add();
          }}
        >
          <TextInput
            aria-label="New folder name"
            placeholder="New folder"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <Button type="submit" look="primary" disabled={!name.trim()}>
            <Plus className="size-4" aria-hidden /> Add
          </Button>
        </form>
        {folders.isLoading && <Loading />}
        {folders.error && (
          <ErrorState error={folders.error} onRetry={() => void folders.reload()} />
        )}
        {folders.data?.length === 0 && (
          <p className="text-[13px] leading-snug text-muted">
            No folders yet. Folders keep related stories together.
          </p>
        )}
        <ul className="flex flex-col gap-1">
          {folders.data?.map((folder) => (
            <li key={folder.id} className="flex items-center gap-1">
              {editing?.id === folder.id ? (
                <form
                  className="flex flex-1 gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void rename();
                  }}
                >
                  <TextInput
                    aria-label="Folder name"
                    value={editing.name}
                    onChange={(event) => setEditing({ id: folder.id, name: event.target.value })}
                    autoFocus
                  />
                  <Button type="submit" look="primary" disabled={!editing.name.trim()}>
                    Save
                  </Button>
                  <Button look="quiet" onClick={() => setEditing(undefined)}>
                    Cancel
                  </Button>
                </form>
              ) : (
                <>
                  <span className="min-w-0 flex-1 truncate px-3 text-sm">{folder.name}</span>
                  <IconButton label={`Rename ${folder.name}`} onClick={() => setEditing(folder)}>
                    <Pencil />
                  </IconButton>
                  <IconButton
                    label={`Delete ${folder.name}`}
                    onClick={() => void askToDelete(folder)}
                  >
                    <Trash2 />
                  </IconButton>
                </>
              )}
            </li>
          ))}
        </ul>
      </Sheet>
      <Sheet
        isOpen={asking !== undefined}
        onClose={() => setAsking(undefined)}
        title={`Delete the folder “${asking?.name ?? ""}”?`}
        description={`It holds ${asking?.count} ${asking?.count === 1 ? "story" : "stories"}. What should happen to them?`}
        footer={
          <>
            <Button look="quiet" onClick={() => setAsking(undefined)}>
              Cancel
            </Button>
            <Button look="danger" onClick={() => asking && void deleteWithStories(asking)}>
              Delete the stories too
            </Button>
            <Button look="primary" onClick={() => asking && void keepStories(asking)}>
              Keep the stories
            </Button>
          </>
        }
      />
    </>
  );
}
