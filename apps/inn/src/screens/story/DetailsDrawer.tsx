import { Eye } from "lucide-react";
import { type ReactNode, useState } from "react";
import { ask } from "../../lib/engine";
import { swap } from "../../lib/nav";
import { Button, Field, TextInput } from "../../ui/controls";
import { Sheet, useFeedback } from "../../ui/overlays";
import { CastSection } from "./CastSection";
import { LorebooksSection } from "./LorebooksSection";
import { NotesSection } from "./NotesSection";
import { ReplySettings } from "./ReplySettings";
import type { StoryMeta } from "./useStory";
import { useStoryMenu } from "./useStoryMenu";

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-b border-line py-5 first:pt-1 last:border-b-0">
      <h3 className="mb-3 text-sm font-semibold text-muted">{title}</h3>
      {children}
    </section>
  );
}

/** Everything about one story, in a drawer that stays closed until asked for. */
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
  const menu = useStoryMenu((id) => id === chatId && swap());
  const story = {
    id: chatId,
    title: meta.title,
    isPinned: meta.isPinned,
    isArchived: meta.isArchived,
    folderId: meta.folderId,
  };
  const actions = menu
    .items(story)
    .flatMap((item) => (item && item !== "line" && item.label !== "Rename" ? [item] : []));
  return (
    <>
      <Sheet isOpen={isOpen} onClose={onClose} side title="About this story">
        <Block title="Story">
          <TitleField key={meta.title} chatId={chatId} title={meta.title} />
          <div className="mt-3 flex flex-wrap gap-2">
            {actions.map((item) => (
              <Button
                key={item.label}
                look={item.isDanger ? "danger" : "soft"}
                onClick={item.onSelect}
                disabled={item.isDisabled}
              >
                {item.label}
              </Button>
            ))}
            <Button
              onClick={() => {
                onClose();
                onInspect();
              }}
            >
              <Eye className="size-4" aria-hidden /> What the AI was sent
            </Button>
          </div>
        </Block>
        <Block title="People">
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
      </Sheet>
      {menu.dialogs}
    </>
  );
}

function TitleField({ chatId, title }: { chatId: string; title: string }) {
  const { attempt } = useFeedback();
  const [text, setText] = useState(title);
  return (
    <Field label="Name">
      {(id) => (
        <div className="flex gap-2">
          <TextInput id={id} value={text} onChange={(event) => setText(event.target.value)} />
          <Button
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
