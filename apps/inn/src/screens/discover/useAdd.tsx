import { type ReactNode, useState } from "react";
import { ask } from "../../lib/engine";
import { describeError } from "../../lib/errors";
import { Button } from "../../ui/controls";
import { Sheet, useFeedback } from "../../ui/overlays";
import { type Choice, importAll, kindName } from "../library/importing";

/** Adds a downloaded file to the library, asking what to do if it is already there. */
export function useAddToLibrary(): {
  add: (file: { name: string; content: Blob }, avatar?: Blob) => Promise<boolean>;
  dialogs: ReactNode;
} {
  const { toast, showError } = useFeedback();
  const [same, setSame] = useState<{ name: string; resolve: (c: Choice) => void }>();
  const answer = (choice: Choice) => {
    same?.resolve(choice);
    setSame(undefined);
  };
  const add = async (file: { name: string; content: Blob }, avatar?: Blob) => {
    const [outcome] = await importAll([file], {
      run: (f, choice) => ask("library.import", { file: f, choice }),
      decide: (_f, name) => new Promise((resolve) => setSame({ name, resolve })),
      explain: (error) => {
        const { title, help } = describeError(error);
        return help ? `${title}. ${help}` : title;
      },
    });
    if (outcome?.item) {
      if (avatar && outcome.item.kind === "characters") {
        const character = await ask("characters.get", { id: outcome.item.id }).catch(() => null);
        if (character && !character.avatarHash) {
          const { id, avatarHash: _hash, ...fields } = character;
          await ask("characters.save", { ...fields, id, avatar }).catch(() => undefined);
        }
      }
      toast(`Added ${kindName(outcome.item.kind)} ${outcome.item.name}. Find it in your Library.`);
      return true;
    }
    if (outcome?.message) showError(new Error(outcome.message));
    return false;
  };
  const dialogs = (
    <Sheet
      isOpen={same !== undefined}
      onClose={() => answer("skip")}
      title="Already in your library"
      description={`“${same?.name ?? ""}” was added before. Keep both copies, or replace the one you have?`}
      footer={
        <>
          <Button look="quiet" onClick={() => answer("skip")}>
            Skip
          </Button>
          <Button onClick={() => answer("keepBoth")}>Keep both</Button>
          <Button look="primary" onClick={() => answer("replace")}>
            Replace
          </Button>
        </>
      }
    />
  );
  return { add, dialogs };
}
