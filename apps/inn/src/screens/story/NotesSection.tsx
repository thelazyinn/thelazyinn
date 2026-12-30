import { Trash2 } from "lucide-react";
import { useState } from "react";
import { ask } from "../../lib/engine";
import { Button, IconButton, TextArea, Toggle } from "../../ui/controls";
import { useFeedback } from "../../ui/overlays";
import type { StoryMeta } from "./useStory";

/** Notes pinned for the AI to remember in this story. */
export function NotesSection({ chatId, notes }: { chatId: string; notes: StoryMeta["notes"] }) {
  const { attempt } = useFeedback();
  const [text, setText] = useState("");
  const add = async () => {
    if (await attempt(() => ask("notes.save", { chatId, text }))) setText("");
  };
  return (
    <div className="flex flex-col gap-3">
      <p className="text-label leading-normal text-muted">
        The AI reads these with every message. Use them for things it must not forget.
      </p>
      <ul className="flex flex-col gap-3">
        {notes.map((note) => (
          <NoteRow key={`${note.id}-${note.text}`} chatId={chatId} note={note} />
        ))}
      </ul>
      <TextArea
        aria-label="New note"
        rows={2}
        placeholder="For example: It is winter, and the road north is closed."
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <Button disabled={!text.trim()} onClick={() => void add()}>
        Pin note
      </Button>
    </div>
  );
}

function NoteRow({ chatId, note }: { chatId: string; note: StoryMeta["notes"][number] }) {
  const { attempt, toast } = useFeedback();
  const [text, setText] = useState(note.text);
  const remove = async () => {
    let place: { sortOrder: number; createdAt: number } | undefined;
    const isGone = await attempt(async () => {
      place = await ask("notes.delete", { chatId, id: note.id });
    });
    if (!isGone) return;
    toast("Note deleted", {
      action: {
        label: "Undo",
        onPress: () =>
          void attempt(() =>
            ask("notes.save", { chatId, text: note.text, isEnabled: note.isEnabled, place }),
          ),
      },
    });
  };
  return (
    <li className="rounded-control border border-line p-2 touch:p-3">
      <TextArea
        aria-label="Note"
        rows={2}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="mt-1 flex items-center gap-2">
        <div className="flex-1">
          <Toggle
            label="Use this note"
            checked={note.isEnabled}
            onChange={(isEnabled) =>
              void attempt(() =>
                ask("notes.save", { chatId, id: note.id, text: note.text, isEnabled }),
              )
            }
          />
        </div>
        <Button
          size="sm"
          disabled={text === note.text || !text.trim()}
          onClick={() =>
            void attempt(() =>
              ask("notes.save", { chatId, id: note.id, text, isEnabled: note.isEnabled }),
            )
          }
        >
          Save
        </Button>
        <IconButton label="Delete note" onClick={() => void remove()}>
          <Trash2 />
        </IconButton>
      </div>
    </li>
  );
}
