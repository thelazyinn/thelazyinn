import { Pencil, Trash2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { ask } from "../../lib/engine";
import { Button } from "../../ui/controls";
import { type MenuItem, Sheet, useFeedback } from "../../ui/overlays";
import { NameSheet } from "./NameSheet";

export type FolderRef = { id: string; name: string };

/** What can be done to a folder, from the folder itself and from the list of all folders. */
export function useFolderMenu(onGone?: (id: string) => void) {
  const { attempt, confirm } = useFeedback();
  const [renaming, setRenaming] = useState<FolderRef>();
  const [asking, setAsking] = useState<FolderRef & { count: number }>();

  const drop = async (folder: FolderRef, stories: "keep" | "delete") => {
    if (!(await attempt(() => ask("folders.delete", { id: folder.id, stories })))) return;
    setAsking(undefined);
    onGone?.(folder.id);
  };
  const remove = (folder: FolderRef) =>
    attempt(async () => {
      const count = await ask("library.usedBy", { kind: "folders", id: folder.id });
      if (count > 0) return setAsking({ ...folder, count });
      const yes = await confirm({
        title: `Delete the folder “${folder.name}”?`,
        text: "The folder is empty.",
        yes: "Delete folder",
        isShared: true,
        isDanger: true,
      });
      if (yes) await drop(folder, "keep");
    });
  const removeWithStories = async (folder: FolderRef & { count: number }) => {
    const yes = await confirm({
      title: `Delete ${folder.count} ${folder.count === 1 ? "story" : "stories"} for good?`,
      text: `Everything in “${folder.name}” goes: the stories, their messages and notes. This can't be undone.`,
      yes: "Delete folder and stories",
      isShared: true,
      isDanger: true,
    });
    if (yes) await drop(folder, "delete");
  };

  const items = (folder: FolderRef): MenuItem[] => [
    { label: "Rename…", icon: <Pencil />, onSelect: () => setRenaming(folder) },
    "line",
    {
      label: "Delete folder…",
      icon: <Trash2 />,
      isDanger: true,
      onSelect: () => void remove(folder),
    },
  ];
  const dialogs: ReactNode = (
    <>
      <NameSheet
        isOpen={renaming !== undefined}
        title="Rename folder"
        name={renaming?.name ?? ""}
        onSave={(name) => attempt(() => ask("folders.save", { id: renaming?.id, name }))}
        onClose={() => setRenaming(undefined)}
      />
      <Sheet
        isOpen={asking !== undefined}
        onClose={() => setAsking(undefined)}
        title={`Delete the folder “${asking?.name ?? ""}”?`}
        description={`It holds ${asking?.count} ${asking?.count === 1 ? "story" : "stories"}. What should happen to them?`}
        footer={
          <>
            <Button look="danger" onClick={() => asking && void removeWithStories(asking)}>
              Delete the stories too
            </Button>
            <Button look="primary" onClick={() => asking && void drop(asking, "keep")}>
              Keep the stories
            </Button>
          </>
        }
      />
    </>
  );
  return { items, dialogs };
}
