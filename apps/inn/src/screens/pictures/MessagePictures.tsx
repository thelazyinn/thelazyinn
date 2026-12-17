import type { StoredPicture } from "@thelazyinn/core";
import { Download, LoaderCircle, RefreshCw, Trash2 } from "lucide-react";
import { createContext, type ReactNode, useContext, useMemo, useRef, useState } from "react";
import { ask, platform, useEngineEvent, usePicture, useQuery } from "../../lib/engine";
import { Button } from "../../ui/controls";
import { Sheet, useFeedback } from "../../ui/overlays";
import { groupByMessage, type Stage, stageText } from "./logic";

type Shown = { byMessage: Map<string, StoredPicture[]>; stages: Map<string, Stage> };
const EMPTY: Shown = { byMessage: new Map(), stages: new Map() };
const PicturesContext = createContext<Shown>(EMPTY);

/** Loads the pictures of the messages on screen in one go, and what is being painted now. */
export function MessagePicturesProvider({
  messageIds,
  children,
}: {
  messageIds: string[];
  children: ReactNode;
}) {
  const { data } = useQuery("pictures.list", messageIds.length ? { messageIds } : null, [
    "pictures",
  ]);
  // A new message changes the ids; keep showing what we had until the new answer arrives.
  const kept = useRef<StoredPicture[]>([]);
  if (data) kept.current = data;
  const [stages, setStages] = useState<Map<string, Stage>>(new Map());
  useEngineEvent("picture.stage", (event) => {
    if (!event.messageId) return;
    const messageId = event.messageId;
    setStages((before) => {
      const next = new Map(before);
      if (event.stage === "done" || event.stage === "failed") next.delete(messageId);
      else next.set(messageId, event.stage);
      return next;
    });
  });
  const byMessage = useMemo(() => groupByMessage(data ?? kept.current), [data]);
  const value = useMemo(() => ({ byMessage, stages }), [byMessage, stages]);
  return <PicturesContext value={value}>{children}</PicturesContext>;
}

/** The pictures made for a message, and a calm placeholder while one is being made. */
export function MessagePictures({ chatId, messageId }: { chatId: string; messageId: string }) {
  const { byMessage, stages } = useContext(PicturesContext);
  const [viewing, setViewing] = useState<StoredPicture>();
  const pictures = byMessage.get(messageId);
  const stage = stages.get(messageId);
  if (!pictures?.length && !stage) return null;
  return (
    <div className="mt-2 flex min-w-0 flex-col gap-2 font-sans">
      {pictures?.map((picture) => (
        <Shot key={picture.id} picture={picture} onOpen={() => setViewing(picture)} />
      ))}
      {stage && (
        <p
          role="status"
          className="flex aspect-[4/3] w-full max-w-[min(100%,32rem)] animate-pulse items-center justify-center gap-2 rounded-2xl border border-hairline bg-surface px-4 text-center text-[13px] text-muted motion-reduce:animate-none"
        >
          <LoaderCircle className="size-4 shrink-0 animate-spin" aria-hidden />
          {stageText(stage)}
        </p>
      )}
      <Viewer
        picture={viewing}
        chatId={chatId}
        messageId={messageId}
        onClose={() => setViewing(undefined)}
      />
    </div>
  );
}

function Shot({ picture, onOpen }: { picture: StoredPicture; onOpen: () => void }) {
  const url = usePicture(picture.hash);
  const ratio = picture.width && picture.height ? picture.width / picture.height : undefined;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label="Show the picture larger"
      style={ratio ? { aspectRatio: ratio } : undefined}
      className="block w-full max-w-[min(100%,32rem)] overflow-hidden rounded-2xl border border-hairline bg-accent"
    >
      {url && <img src={url} alt="" loading="lazy" className="size-full object-cover" />}
    </button>
  );
}

function Viewer({
  picture,
  chatId,
  messageId,
  onClose,
}: {
  picture: StoredPicture | undefined;
  chatId: string;
  messageId: string;
  onClose: () => void;
}) {
  const { attempt, confirm, toast } = useFeedback();
  // Keep the last picture while the sheet closes.
  const last = useRef(picture);
  if (picture) last.current = picture;
  const shown = picture ?? last.current;
  const url = usePicture(shown?.hash);

  const again = () => {
    if (!shown) return;
    onClose();
    void attempt(() =>
      ask("pictures.paint", {
        request: shown.request,
        purpose: "moment",
        chatId,
        messageId,
        madeBy: "user",
      }),
    );
  };
  const save = () =>
    attempt(async () => {
      if (!shown) return;
      const content = await ask("files.get", { hash: shown.hash });
      const extension = content.type.split("/")[1] ?? "png";
      const result = await platform.saveFile({
        name: `picture-${shown.id.slice(0, 8)}.${extension}`,
        content,
      });
      if (result === "saved") toast("Saved");
    });
  const remove = async () => {
    if (!shown) return;
    const yes = await confirm({
      title: "Remove this picture?",
      text: "It is deleted from the story. This can't be undone.",
      yes: "Remove",
      isDanger: true,
    });
    if (!yes) return;
    onClose();
    await attempt(() => ask("pictures.remove", { id: shown.id }));
  };

  return (
    <Sheet
      isOpen={picture !== undefined}
      onClose={onClose}
      title="Picture"
      isWide
      isTall
      footer={
        <>
          <Button look="danger" size="sm" onClick={() => void remove()}>
            <Trash2 aria-hidden />
            Remove
          </Button>
          <Button size="sm" onClick={() => void save()}>
            <Download aria-hidden />
            Save to device
          </Button>
          <Button look="primary" size="sm" onClick={again}>
            <RefreshCw aria-hidden />
            Make another
          </Button>
        </>
      }
    >
      {url && (
        <img
          src={url}
          alt="Painting made for this moment"
          className="mx-auto max-h-[68dvh] max-w-full rounded-2xl"
        />
      )}
    </Sheet>
  );
}
