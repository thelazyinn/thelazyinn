import type { Conflict } from "@thelazyinn/core";
import { useState } from "react";
import { answerConflict, askable, useSync } from "../../lib/sync";
import { Button } from "../../ui/controls";
import { Sheet, useFeedback } from "../../ui/overlays";
import { conflictTitle, otherName, removed, sideText } from "./conflictText";

type Choice = Parameters<typeof answerConflict>[1];

/** Which questions the user has put off, until something about them changes. */
export const laterKey = (conflict: Conflict) => `${conflict.item} ${conflict.revision}`;

function useAnswer() {
  const { attempt } = useFeedback();
  const [isBusy, setIsBusy] = useState(false);
  const answer = async (conflicts: Conflict[], choice: Choice) => {
    setIsBusy(true);
    await attempt(async () => {
      for (const conflict of conflicts) {
        const isAccept = choice === "theirs" && conflict.canAccept;
        await answerConflict(conflict, isAccept ? "accept" : choice);
      }
    });
    setIsBusy(false);
  };
  return { answer, isBusy };
}

function Sides({ conflict }: { conflict: Conflict }) {
  return (
    <dl className="flex flex-col gap-2 text-sm">
      <div>
        <dt className="font-medium">This device</dt>
        <dd className="break-words text-muted">{sideText(conflict, conflict.mine)}</dd>
      </div>
      <div>
        <dt className="font-medium break-words">{otherName(conflict)}</dt>
        <dd className="break-words text-muted">{sideText(conflict, conflict.theirs)}</dd>
      </div>
    </dl>
  );
}

function Option({
  title,
  note,
  disabled,
  onClick,
}: {
  title: string;
  note?: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      className="w-full flex-col !gap-0 py-2 text-center"
      disabled={disabled}
      onClick={onClick}
    >
      <span className="max-w-full whitespace-normal break-words">{title}</span>
      {note && <span className="whitespace-normal text-xs font-normal text-muted">{note}</span>}
    </Button>
  );
}

/** A story is asked about when it is opened. */
export function StoryConflict({ chatId }: { chatId: string }) {
  const conflict = askable(useSync()).find((c) => c.kind === "story" && c.id === chatId);
  const [later, setLater] = useState<string>();
  const { answer, isBusy } = useAnswer();
  if (!conflict) return null;
  const other = otherName(conflict);
  const isLater = later === laterKey(conflict);
  const choose = (choice: Choice) => void answer([conflict], choice);

  return (
    <>
      {isLater && (
        <div role="status" className="flex items-center gap-2 bg-accent px-4 py-2 text-label">
          <span className="min-w-0 flex-1">This story was changed on two devices.</span>
          <Button size="sm" look="tint" onClick={() => setLater(undefined)}>
            Choose
          </Button>
        </div>
      )}
      <Sheet
        isOpen={!isLater}
        onClose={() => !isBusy && setLater(laterKey(conflict))}
        title="Changed on two devices"
        description={
          conflict.canAccept ? `A choice was already made on ${other}. Use it here too?` : undefined
        }
      >
        <div className="flex flex-col gap-4">
          <h3 className="text-sm font-semibold break-words">{conflictTitle(conflict)}</h3>
          <Sides conflict={conflict} />
          <div className="flex flex-col gap-2">
            <Option
              title="Keep this device's"
              note={removed(conflict.theirs, `${other}'s`)}
              disabled={isBusy}
              onClick={() => choose("mine")}
            />
            <Option
              title={`Use ${other}'s`}
              note={removed(conflict.mine, "This device's")}
              disabled={isBusy}
              onClick={() => choose("theirs")}
            />
            {/* Only for a story that was written further on both sides. */}
            {conflict.canKeepBoth && !!conflict.mine.messages && !!conflict.theirs.messages && (
              <Option
                title="Keep both"
                note="You can swipe between the two versions"
                disabled={isBusy}
                onClick={() => choose("both")}
              />
            )}
            <Button look="quiet" disabled={isBusy} onClick={() => setLater(laterKey(conflict))}>
              Decide later
            </Button>
          </div>
        </div>
      </Sheet>
    </>
  );
}

/** Everything that isn't a story, on one screen. */
export function ConflictList({
  conflicts,
  isOpen,
  onClose,
}: {
  conflicts: Conflict[];
  isOpen: boolean;
  onClose: () => void;
}) {
  const { answer, isBusy } = useAnswer();
  const others = [...new Set(conflicts.map(otherName))];
  const other = others.length === 1 ? (others[0] as string) : "the other device";
  return (
    <Sheet
      isOpen={isOpen && conflicts.length > 0}
      onClose={() => !isBusy && onClose()}
      title="Changed on two devices"
      isTall
    >
      <div className="flex flex-col gap-4">
        {conflicts.length > 1 && (
          <div className="flex flex-col gap-2">
            <Option
              title="Use this device's for all"
              disabled={isBusy}
              onClick={() => void answer(conflicts, "mine")}
            />
            <Option
              title={`Use ${other}'s for all`}
              disabled={isBusy}
              onClick={() => void answer(conflicts, "theirs")}
            />
          </div>
        )}
        <ul className="flex flex-col divide-y divide-hairline">
          {conflicts.map((conflict) => (
            <li key={conflict.item} className="py-3 first:pt-0">
              <h3 className="mb-2 text-sm font-semibold break-words">{conflictTitle(conflict)}</h3>
              {conflict.canAccept && (
                <p className="mb-2 text-label text-muted">
                  A choice was already made on {otherName(conflict)}. Use it here too?
                </p>
              )}
              <Sides conflict={conflict} />
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" disabled={isBusy} onClick={() => void answer([conflict], "mine")}>
                  Keep this device's
                </Button>
                <Button
                  size="sm"
                  className="max-w-full"
                  disabled={isBusy}
                  onClick={() => void answer([conflict], "theirs")}
                >
                  <span className="truncate">Use {otherName(conflict)}'s</span>
                </Button>
              </div>
            </li>
          ))}
        </ul>
        <Button look="quiet" disabled={isBusy} onClick={onClose}>
          Decide later
        </Button>
      </div>
    </Sheet>
  );
}
