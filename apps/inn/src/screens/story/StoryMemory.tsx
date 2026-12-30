import type { EngineError } from "@thelazyinn/core";
import { type ReactNode, useState } from "react";
import { ask } from "../../lib/engine";
import { describeError } from "../../lib/errors";
import { Button, Field, TextInput, Toggle } from "../../ui/controls";
import { More } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import { shortCount } from "./format";
import { LorebooksSection } from "./LorebooksSection";
import { fillOf } from "./MemoryGauge";
import { NotesSection } from "./NotesSection";
import { OwnChoice } from "./OwnChoices";
import { Remembered } from "./Remembered";
import type { Memory } from "./useMemory";
import type { StoryMeta } from "./useStory";

const PARTS: Record<string, string> = {
  preset: "The preset's instructions",
  characters: "Characters",
  persona: "Your persona",
  notes: "Pinned notes",
  lore: "Lorebooks",
  memory: "What it remembers",
  addons: "Addons",
  story: "The story, word for word",
};
/** How full the AI's memory is, what is in it, and what the person wants kept in it. */
export function StoryMemory({
  chatId,
  meta,
  memory,
  error,
}: {
  chatId: string;
  meta: StoryMeta;
  memory?: Memory;
  error?: EngineError;
}) {
  const { attempt } = useFeedback();
  const fill = memory ? fillOf(memory) : 0;
  const isOn = memory?.isMemoryOn ?? true;
  return (
    <div className="flex flex-col gap-6">
      <p className="text-label leading-normal text-muted">
        The AI can only read so much at once. When a story grows past that, its oldest part is
        remembered instead of read.
      </p>
      {error && !memory && (
        <p role="alert" className="text-sm text-danger">
          {describeError(error).title}. {describeError(error).help}
        </p>
      )}
      {memory && (
        <section aria-label="How full">
          <div className="mb-1 flex items-baseline justify-between text-sm">
            <span className="font-medium">{Math.round(fill * 100)}% full</span>
            <span className="text-muted">
              about {shortCount(memory.total)} of {shortCount(memory.limit - memory.reserve)} tokens
            </span>
          </div>
          <div
            role="progressbar"
            aria-valuenow={Math.round(fill * 100)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Memory used"
            className="h-2 overflow-hidden rounded-full bg-line"
          >
            <div
              className={`h-full rounded-full ${memory.isOverLimit ? "bg-danger" : "bg-primary"}`}
              style={{ width: `${fill * 100}%` }}
            />
          </div>
          {(memory.isNearLimit || memory.isOverLimit) && (
            <p role="alert" className="mt-2 text-sm text-primary">
              {isOn
                ? "The oldest part can't be remembered yet. See below what it needs."
                : memory.isOverLimit
                  ? "The story no longer fits. Raise the limit, or leave out the oldest messages."
                  : "Nearly full. Soon the oldest messages will have to be left out."}
            </p>
          )}
          {!memory.knowsSize && (
            <p className="mt-2 text-label leading-normal text-muted">
              This model's size isn't known, so these numbers are a rough guess.
            </p>
          )}
          <More label="What fills it">
            <ul className="flex flex-col gap-1 text-sm">
              {Object.entries(memory.parts)
                .sort((a, b) => b[1] - a[1])
                .map(([kind, size]) => (
                  <li key={kind} className="flex justify-between">
                    <span>{PARTS[kind] ?? kind}</span>
                    <span className="text-muted tabular-nums">{shortCount(size)}</span>
                  </li>
                ))}
            </ul>
          </More>
          {memory.costUsd !== null && (
            <p className="mt-3 text-label leading-normal text-muted">
              The next message costs about{" "}
              {memory.costUsd < 0.01 ? "less than 1 cent" : `$${memory.costUsd.toFixed(2)}`}.
            </p>
          )}
          {memory.seesPictures === false && (
            <p className="mt-2 text-label leading-normal text-muted">
              This model can't see pictures.
            </p>
          )}
        </section>
      )}
      <Part title="What it remembers">
        <Remembered chatId={chatId} />
      </Part>
      <Part title="Notes">
        <NotesSection chatId={chatId} notes={meta.notes} />
      </Part>
      <Part title="Lorebooks">
        <LorebooksSection chatId={chatId} />
      </Part>
      <Part title="Size">
        <LimitField
          key={meta.memoryLimit ?? "auto"}
          value={meta.memoryLimit}
          window={memory?.window}
          onSave={(value) => attempt(() => ask("chats.update", { id: chatId, memoryLimit: value }))}
        />
        <OwnChoice
          chatId={chatId}
          meta={meta}
          name="rememberStories"
          label="When this story grows too long"
          options={[
            { value: true, label: "Remember the oldest part" },
            { value: false, label: "Don't remember it" },
          ]}
        />
        <Toggle
          label={
            isOn
              ? "Go on when the oldest part can't be remembered"
              : "Leave out the oldest messages by itself"
          }
          help={
            isOn
              ? "It is left out until it can be, instead of stopping the story."
              : "When the memory is full, the AI starts reading later in the story."
          }
          checked={meta.autoMoveStart}
          onChange={(on) =>
            void attempt(() => ask("chats.update", { id: chatId, autoMoveStart: on }))
          }
        />
        <p className="text-label leading-normal text-muted">
          You can also pick where the AI starts reading: open a message's menu and choose "Start the
          AI's memory here". Nothing before it is read or remembered.
        </p>
      </Part>
    </div>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-hairline pt-5">
      <h4 className="mb-2.5 text-label font-semibold text-text">{title}</h4>
      <div className="flex flex-col gap-4">{children}</div>
    </section>
  );
}

function LimitField({
  value,
  window,
  onSave,
}: {
  value: number | null;
  window?: number;
  onSave: (value: number | null) => Promise<boolean>;
}): ReactNode {
  const [text, setText] = useState(value === null ? "" : String(value));
  const parsed = Number(text);
  const isValid = text === "" || (Number.isFinite(parsed) && parsed >= 1_000);
  return (
    <Field
      label="Memory limit"
      help={`Leave empty for the limit set for this model, or 100k tokens if it has none.${window ? ` This model can read ${shortCount(window)}.` : ""} A smaller limit is cheaper.`}
      error={isValid ? undefined : "Use a number of at least 1000, or leave it empty."}
    >
      {(id) => (
        <div className="flex gap-2">
          <TextInput
            id={id}
            inputMode="numeric"
            placeholder="Automatic"
            value={text}
            onChange={(event) => setText(event.target.value.replace(/[^\d]/g, ""))}
          />
          <Button
            disabled={!isValid || (text === "" ? value === null : parsed === value)}
            onClick={() => void onSave(text === "" ? null : parsed)}
          >
            Save
          </Button>
        </div>
      )}
    </Field>
  );
}
