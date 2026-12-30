import type { EngineEvents, PictureRequest } from "@thelazyinn/core";
import { LoaderCircle, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ask, useEngineEvent, usePicture } from "../../lib/engine";
import { describeError } from "../../lib/errors";
import { Button, cx, Field, Segments, TextArea } from "../../ui/controls";
import { CancelButton, Sheet, SheetPresence, useFeedback } from "../../ui/overlays";
import { SIZES, type Stage, setReference, stageText } from "./logic";

export type PortraitDraft = {
  name: string;
  description: string;
  looks: string;
  scenario: string;
  references: string[];
};

export type PictureTarget = {
  purpose: "moment" | "portrait";
  chatId?: string;
  messageId?: string;
  characterId?: string;
  personaId?: string;
  draft?: PortraitDraft;
};

type Draft = {
  request: PictureRequest;
  references: { hash: string; name: string }[];
};

type Phase =
  | { kind: "drafting" }
  | { kind: "draftFailed"; error: unknown }
  | { kind: "ready"; error?: unknown }
  | { kind: "painting" }
  | { kind: "made"; hash: string; id?: string };

const NOTHING: Draft = {
  request: { prompt: "", leaveOut: "", size: "portrait", references: [] },
  references: [],
};

const isMine = (event: EngineEvents["picture.stage"], target: PictureTarget): boolean =>
  target.purpose === "moment"
    ? event.messageId === target.messageId
    : (target.characterId !== undefined && event.characterId === target.characterId) ||
      (target.personaId !== undefined && event.personaId === target.personaId);

/** Draft a picture description, let the user change it, then paint it. */
export function PictureSheet({
  target,
  isOpen,
  onClose,
  onPicked,
}: {
  target: PictureTarget;
  isOpen: boolean;
  onClose: () => void;
  onPicked?: (picture: Blob) => void;
}) {
  return (
    <SheetPresence>
      {isOpen && <Open target={target} onClose={onClose} onPicked={onPicked} />}
    </SheetPresence>
  );
}

function Open({
  target,
  onClose,
  onPicked,
}: {
  target: PictureTarget;
  onClose: () => void;
  onPicked?: (picture: Blob) => void;
}) {
  const { attempt } = useFeedback();
  const [phase, setPhase] = useState<Phase>({ kind: "drafting" });
  const [draft, setDraft] = useState<Draft>(NOTHING);
  const [stage, setStage] = useState<Stage>();
  const run = useRef(0);
  const draftRef = useRef(target.draft);
  draftRef.current = target.draft;
  const draftKey = target.draft ? JSON.stringify(target.draft) : "";
  const isPortrait = target.purpose === "portrait";

  const write = useCallback(async () => {
    run.current += 1;
    const mine = run.current;
    setPhase({ kind: "drafting" });
    try {
      const next =
        draftKey && draftRef.current
          ? await ask("pictures.draftPortrait", draftRef.current)
          : await ask("pictures.draft", {
              purpose: target.purpose,
              chatId: target.chatId,
              messageId: target.messageId,
              characterId: target.characterId,
              personaId: target.personaId,
            });
      if (mine !== run.current) return;
      setDraft(next);
      setPhase({ kind: "ready" });
    } catch (error) {
      if (mine === run.current) setPhase({ kind: "draftFailed", error });
    }
  }, [
    target.purpose,
    target.chatId,
    target.messageId,
    target.characterId,
    target.personaId,
    draftKey,
  ]);

  useEffect(() => {
    void write();
    return () => {
      run.current += 1;
    };
  }, [write]);

  useEngineEvent("picture.stage", (event) => {
    if (isMine(event, target)) setStage(event.stage);
  });

  const change = (changes: Partial<PictureRequest>) =>
    setDraft((before) => ({ ...before, request: { ...before.request, ...changes } }));

  const paint = async () => {
    setPhase({ kind: "painting" });
    setStage("painting");
    try {
      const request = { ...draft.request, prompt: draft.request.prompt.trim() };
      if (draftRef.current) {
        const { hash } = await ask("pictures.paintCharacter", { request });
        setPhase({ kind: "made", hash });
        return;
      }
      const picture = await ask("pictures.paint", {
        request,
        purpose: target.purpose,
        chatId: target.chatId,
        messageId: target.messageId,
        characterId: target.characterId,
        personaId: target.personaId,
        madeBy: "user",
      });
      if (isPortrait) setPhase({ kind: "made", hash: picture.hash, id: picture.id });
      else onClose();
    } catch (error) {
      setPhase({ kind: "ready", error });
    }
  };

  const setAsPicture = (made: { hash: string; id?: string }) =>
    attempt(async () => {
      if (made.id) {
        await ask("pictures.usePortrait", {
          id: made.id,
          characterId: target.characterId,
          personaId: target.personaId,
        });
      } else {
        onPicked?.(await ask("files.get", { hash: made.hash }));
      }
      onClose();
    });

  const isBusy = phase.kind === "drafting" || phase.kind === "painting";
  const footer =
    phase.kind === "made" ? (
      <>
        <Button look="quiet" size="sm" onClick={onClose}>
          Close
        </Button>
        <Button size="sm" onClick={() => setPhase({ kind: "ready" })}>
          Make another
        </Button>
        <Button look="primary" size="sm" onClick={() => void setAsPicture(phase)}>
          Use as picture
        </Button>
      </>
    ) : (
      <>
        <CancelButton size="sm" disabled={phase.kind === "painting"} />
        <Button size="sm" disabled={isBusy} onClick={() => void write()}>
          <RefreshCw aria-hidden />
          Write it again
        </Button>
        <Button
          look="primary"
          size="sm"
          isBusy={phase.kind === "painting"}
          disabled={
            phase.kind === "drafting" ||
            phase.kind === "draftFailed" ||
            !draft.request.prompt.trim()
          }
          onClick={() => void paint()}
        >
          Make picture
        </Button>
      </>
    );

  return (
    <Sheet
      isOpen
      onClose={onClose}
      asksFirst
      title={isPortrait ? "Make a portrait" : "Illustrate this moment"}
      isTall
      footer={footer}
    >
      <div className="flex flex-col gap-4">
        {phase.kind === "drafting" && <Working text={stageText("writing")} />}
        {phase.kind === "draftFailed" && (
          <Problem error={phase.error}>
            <Button size="sm" onClick={() => void write()}>
              Try again
            </Button>
            <Button size="sm" look="quiet" onClick={() => setPhase({ kind: "ready" })}>
              Write it myself
            </Button>
          </Problem>
        )}
        {phase.kind === "made" && <Result hash={phase.hash} />}
        {(phase.kind === "ready" || phase.kind === "painting") && (
          <>
            {phase.kind === "ready" && phase.error !== undefined && <Problem error={phase.error} />}
            {phase.kind === "painting" && <Working text={stageText(stage ?? "painting")} />}
            <Field label="Picture description" help="Change anything you like before painting.">
              {(id) => (
                <TextArea
                  id={id}
                  rows={7}
                  value={draft.request.prompt}
                  disabled={phase.kind === "painting"}
                  onChange={(event) => change({ prompt: event.target.value })}
                />
              )}
            </Field>
            <Field
              label="Leave out"
              help="What the picture should avoid. Not every painter uses it."
            >
              {(id) => (
                <TextArea
                  id={id}
                  rows={2}
                  value={draft.request.leaveOut}
                  disabled={phase.kind === "painting"}
                  onChange={(event) => change({ leaveOut: event.target.value })}
                />
              )}
            </Field>
            {draft.references.length > 0 && (
              <References
                draft={draft}
                isDisabled={phase.kind === "painting"}
                onToggle={(hash, isOn) =>
                  setDraft((before) => ({
                    ...before,
                    request: setReference(before.request, before.references, hash, isOn),
                  }))
                }
              />
            )}
            <div className="flex flex-col gap-1.5">
              <span className="text-label font-medium text-text">Shape</span>
              <Segments
                label="Shape"
                value={draft.request.size}
                onChange={(size) => change({ size: size as PictureRequest["size"] })}
                options={SIZES}
              />
            </div>
          </>
        )}
      </div>
    </Sheet>
  );
}

function Working({ text }: { text: string }) {
  return (
    <p
      role="status"
      className="flex items-center gap-2 rounded-control bg-surface px-3 py-2.5 text-label text-muted touch:px-4 touch:py-3"
    >
      <LoaderCircle
        className="size-4 shrink-0 animate-spin motion-reduce:animate-none"
        aria-hidden
      />
      {text}
    </p>
  );
}

export function Problem({ error, children }: { error: unknown; children?: React.ReactNode }) {
  const { title, help, service } = describeError(error);
  return (
    <div
      role="alert"
      className="flex flex-col gap-2 rounded-control border border-danger/45 px-3 py-2.5 touch:px-4 touch:py-3"
    >
      <p className="text-sm font-medium">{title}</p>
      {help && <p className="text-label leading-normal text-muted">{help}</p>}
      {service && <p className="text-xs break-words text-muted">{service}</p>}
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </div>
  );
}

export function References({
  draft,
  isDisabled,
  onToggle,
}: {
  draft: Draft;
  isDisabled: boolean;
  onToggle: (hash: string, isOn: boolean) => void;
}) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-label font-medium text-text">Pictures to look like</legend>
      <div className="flex flex-wrap gap-3">
        {draft.references.map((reference) => {
          const isOn = draft.request.references.includes(reference.hash);
          return (
            <Reference
              key={reference.hash}
              reference={reference}
              isOn={isOn}
              isDisabled={isDisabled}
              onToggle={() => onToggle(reference.hash, !isOn)}
            />
          );
        })}
      </div>
      <p className="text-label leading-normal text-muted">
        Tap one to leave it out. Painters that can't use pictures ignore these.
      </p>
    </fieldset>
  );
}

function Reference({
  reference,
  isOn,
  isDisabled,
  onToggle,
}: {
  reference: { hash: string; name: string };
  isOn: boolean;
  isDisabled: boolean;
  onToggle: () => void;
}) {
  const url = usePicture(reference.hash);
  return (
    <button
      type="button"
      aria-pressed={isOn}
      disabled={isDisabled}
      onClick={onToggle}
      aria-label={`${reference.name}, ${isOn ? "used" : "left out"}`}
      className={cx(
        "flex min-h-12 items-center gap-2 rounded-control border py-1 pr-3 pl-1 text-xs font-medium transition-[background-color,color,border-color] disabled:opacity-40",
        isOn
          ? "border-primary/50 bg-primary/12 text-text"
          : "border-hairline text-muted hover:bg-accent/45 hover:text-text",
      )}
    >
      <span
        className={cx(
          "size-10 shrink-0 overflow-hidden rounded-part bg-accent transition-opacity",
          !isOn && "opacity-40",
        )}
      >
        {url && <img src={url} alt="" className="size-full object-cover object-top" />}
      </span>
      <span className="max-w-28 truncate">{reference.name}</span>
    </button>
  );
}

function Result({ hash }: { hash: string }) {
  const url = usePicture(hash);
  return url ? (
    <img
      src={url}
      alt="The finished painting"
      className="mx-auto max-h-[60dvh] max-w-full rounded-card"
    />
  ) : (
    <div
      className="mx-auto aspect-2/3 w-[12rem] motion-safe:animate-pulse rounded-card bg-accent"
      aria-hidden
    />
  );
}
