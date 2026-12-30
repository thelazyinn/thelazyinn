import type { SetupState } from "@thelazyinn/core";
import { ask } from "../../lib/engine";
import { href } from "../../lib/nav";
import { Button } from "../../ui/controls";
import { useFeedback } from "../../ui/overlays";

/** What was chosen from the card when this story started, until it is put away. */
export function SetupNote({
  chatId,
  setup,
  onChange,
}: {
  chatId: string;
  setup: SetupState;
  onChange: () => void;
}) {
  const { attempt } = useFeedback();
  const putAway = () => void attempt(() => ask("chats.dismissSetup", { id: chatId }));
  if (setup.status === "running") {
    return (
      <p role="status" className="py-2 text-center font-sans text-label text-muted">
        <span className="inn-shimmer font-medium">Reading the card to set the story up…</span>
      </p>
    );
  }
  return (
    <section
      aria-label="How this story is set up"
      className="mx-auto my-2 w-full max-w-md rounded-panel border border-hairline bg-card p-3.5 font-sans shadow-[var(--shadow-card)]"
    >
      {setup.status === "failed" ? (
        <p className="text-label leading-normal text-muted">
          The AI couldn't set this story up from the card, so it starts with your usual settings.
        </p>
      ) : (
        <>
          <h3 className="text-label font-semibold">Set up from the card</h3>
          <dl className="mt-2 flex flex-wrap gap-1.5">
            {setup.choices.map((choice) => (
              <div
                key={choice.id}
                className="flex gap-1.5 rounded-button bg-accent px-2.5 py-1 text-xs font-medium"
              >
                <dt className="text-muted">{choice.label}</dt>
                <dd>{choice.text}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button size="sm" look="tint" onClick={putAway}>
          {setup.status === "failed" ? "Got it" : "Keep"}
        </Button>
        {setup.status === "done" && (
          <>
            <Button size="sm" look="quiet" onClick={onChange}>
              Change
            </Button>
            <Button
              size="sm"
              look="quiet"
              onClick={() => void attempt(() => ask("chats.undoSetup", { id: chatId }))}
            >
              Undo
            </Button>
          </>
        )}
        <a
          className="ml-auto inline-flex min-h-11 items-center pointer-fine:min-h-0 text-xs text-muted underline underline-offset-2 hover:text-text"
          href={href("settings", "writing")}
        >
          Turn off
        </a>
      </div>
    </section>
  );
}
