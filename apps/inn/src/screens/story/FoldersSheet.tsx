import { MoreHorizontal, Plus } from "lucide-react";
import { useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { Button, IconButton, TextInput } from "../../ui/controls";
import { ErrorState } from "../../ui/layout";
import { HoldForMenu, Menu, Sheet, useFeedback } from "../../ui/overlays";
import { useFolderMenu } from "./useFolderMenu";

/** Every folder that stories sit in, and a place to make one. */
export function FoldersSheet({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const folders = useQuery("folders.list", isOpen ? undefined : null, ["folders"]);
  return (
    <Sheet isOpen={isOpen && !folders.isLoading} onClose={onClose} title="Folders" asksFirst>
      <Folders folders={folders} />
    </Sheet>
  );
}

function Folders({ folders }: { folders: ReturnType<typeof useQuery<"folders.list">> }) {
  const { attempt } = useFeedback();
  const [name, setName] = useState("");
  const menu = useFolderMenu();
  const add = async () => {
    if (await attempt(() => ask("folders.save", { name }))) setName("");
  };
  return (
    <>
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
      {folders.error && <ErrorState error={folders.error} onRetry={() => void folders.reload()} />}
      {folders.data?.length === 0 && (
        <p className="text-label leading-normal text-muted">
          No folders yet. Folders keep related stories together.
        </p>
      )}
      <ul className="flex flex-col gap-1">
        {folders.data?.map((folder) => (
          <HoldForMenu key={folder.id} items={menu.items(folder)}>
            <li className="flex min-h-11 items-center gap-1 rounded-control hover:bg-accent/55">
              <span className="min-w-0 flex-1 px-3 text-sm wrap-anywhere">{folder.name}</span>
              <Menu items={menu.items(folder)}>
                <IconButton label={`More for ${folder.name}`}>
                  <MoreHorizontal />
                </IconButton>
              </Menu>
            </li>
          </HoldForMenu>
        ))}
      </ul>
      {menu.dialogs}
    </>
  );
}
