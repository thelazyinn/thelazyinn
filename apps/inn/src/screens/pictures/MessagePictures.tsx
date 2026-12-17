import type { PictureSize, StoredPicture } from "@thelazyinn/core";
import { Download, Pause, Pencil, RefreshCw, Trash2, Wand2, X } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ask, platform, useEngineEvent, usePicture, useQuery } from "../../lib/engine";
import { useSettings } from "../../lib/settings";
import { Button, Field, Segments, TextArea } from "../../ui/controls";
import { Sheet, useFeedback } from "../../ui/overlays";
import { COUNTDOWN_MS, type Job, pictureJobs, usePictureJobs } from "./jobs";
import { groupByMessage, SIZES, type Stage, stageText } from "./logic";
import { Mosaic, pictureBox, RATIO } from "./Mosaic";
import { Problem, References } from "./PictureSheet";

type Shown = {
  byMessage: Map<string, StoredPicture[]>;
  stages: Map<string, Stage>;
  faces: string[];
};
const EMPTY: Shown = { byMessage: new Map(), stages: new Map(), faces: [] };
const PicturesContext = createContext<Shown>(EMPTY);

/** Loads the pictures of the messages on screen in one go, and what is being painted now. */
export function MessagePicturesProvider({
  messageIds,
  faces,
  children,
}: {
  messageIds: string[];
  /** The cast's pictures, for the working animation. */
  faces: string[];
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
  const value = useMemo(() => ({ byMessage, stages, faces }), [byMessage, stages, faces]);
  return <PicturesContext value={value}>{children}</PicturesContext>;
}

/** The pictures made for a message, and the one being made now. */
export function MessagePictures({ chatId, messageId }: { chatId: string; messageId: string }) {
  const { byMessage, stages, faces } = useContext(PicturesContext);
  const job = usePictureJobs().get(messageId);
  const settings = useSettings();
  const [viewing, setViewing] = useState<StoredPicture>();
  const revealing = job?.phase === "revealing" ? job.picture.id : undefined;
  const pictures = byMessage.get(messageId)?.filter((picture) => picture.id !== revealing);
  const stage = stages.get(messageId);
  if (!pictures?.length && !stage && !job) return null;
  const size = settings?.pictureSize ?? "portrait";
  return (
    <div className="mt-2 flex min-w-0 flex-col gap-2 font-sans">
      {pictures?.map((picture) => (
        <Shot key={picture.id} picture={picture} onOpen={() => setViewing(picture)} />
      ))}
      {job ? (
        <JobSlot job={job} size={size} />
      ) : (
        stage && (
          <Mosaic faces={faces} size={size}>
            <Label text={stageText(stage)} />
          </Mosaic>
        )
      )}
      <Viewer
        picture={viewing}
        chatId={chatId}
        messageId={messageId}
        faces={faces}
        onClose={() => setViewing(undefined)}
      />
    </div>
  );
}

function JobSlot({ job, size: usual }: { job: Job; size: PictureSize }) {
  const slot = useRef<HTMLDivElement>(null);
  const size = job.draft?.request.size ?? usual;
  useEffect(() => {
    slot.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, []);

  if (job.phase === "failed") {
    return (
      <div ref={slot} className="max-w-[min(100%,32rem)]">
        <Problem error={job.error}>
          <Button size="sm" onClick={() => pictureJobs.retry(job.messageId)}>
            <RefreshCw aria-hidden />
            Try again
          </Button>
          {job.draft && (
            <Button size="sm" onClick={() => pictureJobs.pause(job.messageId)}>
              <Pencil aria-hidden />
              Change the description
            </Button>
          )}
          <Button size="sm" look="quiet" onClick={() => pictureJobs.close(job.messageId)}>
            Dismiss
          </Button>
        </Problem>
      </div>
    );
  }

  return (
    <div ref={slot} className="flex max-w-[min(100%,32rem)] flex-col gap-3">
      <Mosaic
        faces={job.faces}
        size={size}
        reveal={job.phase === "revealing" ? job.picture.hash : undefined}
        onRevealed={() => pictureJobs.close(job.messageId)}
      >
        {job.phase === "writing" && (
          <Label text="Reading the story…">
            <button
              type="button"
              aria-label="Stop making this picture"
              onClick={() => pictureJobs.close(job.messageId)}
              className="-my-1 -mr-1.5 rounded-full p-1 text-muted hover:text-text"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </Label>
        )}
        {job.phase === "painting" && <Label text="Painting…" />}
      </Mosaic>
      {job.phase === "waiting" && <Waiting job={job} />}
      {job.phase === "paused" && <Editing job={job} />}
    </div>
  );
}

function Label({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <p
      role="status"
      className="absolute bottom-3 left-3 flex items-center gap-1.5 rounded-full bg-bg/75 px-3 py-1.5 text-xs font-medium text-text shadow-sm backdrop-blur-md"
    >
      <span className="motion-safe:animate-pulse">{text}</span>
      {children}
    </p>
  );
}

function Waiting({ job }: { job: Job & { phase: "waiting" } }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);
  const left = Math.max(0, job.paintAt - now);
  return (
    <div className="flex flex-col gap-2.5 rounded-2xl border border-hairline bg-surface px-3.5 py-3">
      <p className="line-clamp-4 text-[13px] leading-snug text-text">{job.draft?.request.prompt}</p>
      <div className="h-0.5 overflow-hidden rounded-full bg-accent">
        <div
          className="h-full origin-left bg-primary motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-linear"
          style={{ transform: `scaleX(${1 - left / COUNTDOWN_MS})` }}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted" aria-live="polite">
          Painting in {Math.ceil(left / 1000)}s
        </span>
        <div className="flex gap-1.5">
          <Button size="sm" look="quiet" onClick={() => pictureJobs.pause(job.messageId)}>
            <Pause aria-hidden />
            Pause
          </Button>
          <Button size="sm" look="tint" onClick={() => pictureJobs.paint(job.messageId)}>
            <Wand2 aria-hidden />
            Paint now
          </Button>
        </div>
      </div>
    </div>
  );
}

function Editing({ job }: { job: Job }) {
  const draft = job.draft;
  if (!draft) return null;
  const id = job.messageId;
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-hairline bg-surface px-3.5 py-3">
      <Field label="Picture description">
        {(fieldId) => (
          <TextArea
            id={fieldId}
            rows={5}
            value={draft.request.prompt}
            onChange={(event) => pictureJobs.change(id, { prompt: event.target.value })}
          />
        )}
      </Field>
      <Field label="Leave out" help="What the picture should avoid. Not every painter uses it.">
        {(fieldId) => (
          <TextArea
            id={fieldId}
            rows={2}
            value={draft.request.leaveOut}
            onChange={(event) => pictureJobs.change(id, { leaveOut: event.target.value })}
          />
        )}
      </Field>
      {draft.references.length > 0 && (
        <References
          draft={draft}
          isDisabled={false}
          onToggle={(hash, isOn) => pictureJobs.toggleReference(id, hash, isOn)}
        />
      )}
      <div className="flex flex-col gap-1.5">
        <span className="text-[13px] font-medium text-text">Shape</span>
        <Segments
          label="Shape"
          value={draft.request.size}
          onChange={(size) => pictureJobs.change(id, { size: size as PictureSize })}
          options={SIZES}
        />
      </div>
      <div className="flex flex-wrap justify-end gap-1.5">
        <Button size="sm" look="quiet" onClick={() => pictureJobs.close(id)}>
          Cancel
        </Button>
        <Button size="sm" onClick={() => pictureJobs.rewrite(id)}>
          <RefreshCw aria-hidden />
          Write it again
        </Button>
        <Button
          size="sm"
          look="primary"
          disabled={!draft.request.prompt.trim()}
          onClick={() => pictureJobs.paint(id)}
        >
          <Wand2 aria-hidden />
          Paint
        </Button>
      </div>
    </div>
  );
}

function Shot({ picture, onOpen }: { picture: StoredPicture; onOpen: () => void }) {
  const url = usePicture(picture.hash);
  const ratio =
    picture.width && picture.height ? picture.width / picture.height : RATIO[picture.request.size];
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label="Show the picture larger"
      style={pictureBox(ratio)}
      className="block overflow-hidden rounded-2xl border border-hairline bg-accent"
    >
      {url && <img src={url} alt="" loading="lazy" className="size-full object-cover" />}
    </button>
  );
}

function Viewer({
  picture,
  chatId,
  messageId,
  faces,
  onClose,
}: {
  picture: StoredPicture | undefined;
  chatId: string;
  messageId: string;
  faces: string[];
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
    pictureJobs.paintAgain({
      chatId,
      messageId,
      faces: shown.request.references.length ? [...shown.request.references] : faces,
      request: shown.request,
    });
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
