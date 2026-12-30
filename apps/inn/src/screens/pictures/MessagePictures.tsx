import type { PictureSize, StoredPicture } from "@thelazyinn/core";
import { Copy, Download, FileText, Pause, Pencil, RefreshCw, Trash2, Wand2, X } from "lucide-react";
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
import { Unfold } from "../../ui/motion";
import { Sheet, useFeedback } from "../../ui/overlays";
import { glide } from "../../ui/timing";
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
    <div className="inn-pictures mt-2 flex min-w-0 flex-col gap-2 font-sans">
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
  const [isEditing, setEditing] = useState(false);
  const edit = () => {
    pictureJobs.pause(job.messageId);
    setEditing(true);
  };
  useEffect(() => {
    slot.current?.scrollIntoView({ block: "nearest", behavior: glide() });
  }, []);

  if (job.phase === "failed") {
    return (
      <div ref={slot} className="w-full max-w-[min(100%,32rem)]">
        <Problem error={job.error}>
          <Button size="sm" onClick={() => pictureJobs.retry(job.messageId)}>
            <RefreshCw aria-hidden />
            Try again
          </Button>
          {job.draft && (
            <Button size="sm" onClick={edit}>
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
    <div ref={slot} className="flex w-full max-w-[min(100%,32rem)] flex-col gap-3">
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
              className="-my-1 -mr-1.5 rounded-button p-1 text-muted hover:text-text"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </Label>
        )}
        {job.phase === "painting" && <Label text="Painting…" />}
      </Mosaic>
      {job.phase === "waiting" && <Waiting job={job} onPause={edit} />}
      {job.phase === "paused" && <Paused job={job} onEdit={() => setEditing(true)} />}
      <EditSheet
        job={job}
        isOpen={isEditing && job.phase === "paused"}
        onClose={() => setEditing(false)}
      />
    </div>
  );
}

function Label({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <p
      role="status"
      className="absolute bottom-3 left-3 flex items-center gap-1.5 rounded-button bg-bg px-3 py-1.5 text-xs font-medium text-text shadow-sm"
    >
      <span className="motion-safe:animate-pulse">{text}</span>
      {children}
    </p>
  );
}

function Waiting({ job, onPause }: { job: Job & { phase: "waiting" }; onPause: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);
  const left = Math.max(0, job.paintAt - now);
  return (
    <div className="flex flex-col gap-2.5 rounded-card border border-hairline bg-surface px-3.5 py-3 touch:px-4">
      <p className="line-clamp-4 text-label leading-normal text-text">
        {job.draft?.request.prompt}
      </p>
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
          <Button size="sm" look="quiet" onClick={onPause}>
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

function Paused({ job, onEdit }: { job: Job; onEdit: () => void }) {
  return (
    <div className="flex flex-col gap-2.5 rounded-card border border-hairline bg-surface px-3.5 py-3 touch:px-4">
      <p className="line-clamp-4 text-label leading-normal text-text">
        {job.draft?.request.prompt}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted">Paused</span>
        <div className="flex gap-1.5">
          <Button size="sm" look="quiet" onClick={() => pictureJobs.close(job.messageId)}>
            Cancel
          </Button>
          <Button size="sm" onClick={onEdit}>
            <Pencil aria-hidden />
            Edit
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

/** Changing the description of a paused picture, in a sheet like the portrait one. */
function EditSheet({ job, isOpen, onClose }: { job: Job; isOpen: boolean; onClose: () => void }) {
  const draft = job.draft;
  const id = job.messageId;
  return (
    <Sheet
      isOpen={isOpen && draft !== undefined}
      onClose={onClose}
      title="Illustrate this moment"
      isTall
      footer={
        <>
          <Button
            size="sm"
            look="quiet"
            onClick={() => {
              onClose();
              pictureJobs.close(id);
            }}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            onClick={() => {
              onClose();
              pictureJobs.rewrite(id);
            }}
          >
            <RefreshCw aria-hidden />
            Write it again
          </Button>
          <Button
            size="sm"
            look="primary"
            disabled={!draft?.request.prompt.trim()}
            onClick={() => {
              onClose();
              pictureJobs.paint(id);
            }}
          >
            <Wand2 aria-hidden />
            Make picture
          </Button>
        </>
      }
    >
      {draft && (
        <div className="flex flex-col gap-4">
          <Field label="Picture description" help="Change anything you like before painting.">
            {(fieldId) => (
              <TextArea
                id={fieldId}
                rows={7}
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
            <span className="text-label font-medium text-text">Shape</span>
            <Segments
              label="Shape"
              value={draft.request.size}
              onChange={(size) => pictureJobs.change(id, { size: size as PictureSize })}
              options={SIZES}
            />
          </div>
        </div>
      )}
    </Sheet>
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
      className="block overflow-hidden rounded-card border border-hairline bg-accent"
    >
      {url && <img src={url} alt="" loading="lazy" className="size-full object-cover" />}
    </button>
  );
}

/** What the painter was asked for. */
function Description({ request }: { request: StoredPicture["request"] }) {
  const { attempt, toast } = useFeedback();
  const copy = () =>
    attempt(async () => {
      await navigator.clipboard.writeText(request.prompt);
      toast("Copied");
    });
  return (
    <section
      aria-label="Description"
      className="mb-4 flex flex-col gap-2 rounded-card border border-hairline bg-surface px-3.5 py-3 font-sans text-label leading-normal touch:px-4"
    >
      <p className="whitespace-pre-wrap break-words select-text">{request.prompt}</p>
      {request.leaveOut && (
        <p className="break-words text-muted select-text">Left out: {request.leaveOut}</p>
      )}
      <Button size="xs" look="quiet" className="self-start" onClick={() => void copy()}>
        <Copy aria-hidden />
        Copy
      </Button>
    </section>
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
  const [hasWords, setHasWords] = useState(false);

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
      yes: "Remove picture",
      isShared: true,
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
          <Button size="sm" aria-pressed={hasWords} onClick={() => setHasWords(!hasWords)}>
            <FileText aria-hidden />
            {hasWords ? "Hide description" : "Description"}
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
      {shown && (
        <Unfold isOpen={hasWords}>
          <Description request={shown.request} />
        </Unfold>
      )}
      {url && (
        <img
          src={url}
          alt="Painting made for this moment"
          className="mx-auto max-h-[68dvh] max-w-full rounded-card"
        />
      )}
    </Sheet>
  );
}
