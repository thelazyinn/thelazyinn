import { Pencil, Pin, PinOff, Trash2 } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { ask, type RequestResult, useQuery } from "../../lib/engine";
import { describeError } from "../../lib/errors";
import { href } from "../../lib/nav";
import { SHOW_SYNC } from "../../lib/sync";
import { Button, cx, IconButton, TextArea, TextInput } from "../../ui/controls";
import { ErrorState, Loading } from "../../ui/layout";
import { LOSE_CHANGES, useFeedback } from "../../ui/overlays";

type Memory = RequestResult<"memory.read">;
type Fact = Memory["facts"][number];

const AT_ONCE = 40;

/** What the AI remembers of a story: what happened, and every single thing it noted. */
export function Remembered({ chatId }: { chatId: string }) {
  const { data, error, reload } = useQuery("memory.read", { chatId }, [
    "memory",
    "messages",
    "chats",
    "settings",
  ]);
  if (error) return <ErrorState error={error} onRetry={() => void reload()} />;
  if (!data) return <Loading />;
  if (!data.isOn) {
    return (
      <p className="text-sm text-muted">
        This story isn't remembered. When it grows too long, its oldest messages have to be left
        out. You can turn memory on under Size, further down.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      <MemoryState chatId={chatId} state={data.state} />
      {data.chapters.length > 0 && <Chapters chapters={data.chapters} />}
      {data.chapters.length === 0 && data.state.kind === "idle" && (
        <p className="text-sm text-muted">
          {data.hasStart
            ? "The AI still reads everything from the start you chose, word for word."
            : "The AI still reads this whole story word for word."}{" "}
          When it grows too long, the oldest part is kept here as chapters and memories. Your
          messages always stay in the story.
        </p>
      )}
      <Facts chatId={chatId} facts={data.facts} />
    </div>
  );
}

/** What memory is doing, or what it needs from the person. */
export function MemoryState({ chatId, state }: { chatId: string; state: Memory["state"] }) {
  const { attempt } = useFeedback();
  const retry = (how: { useStoryModel?: boolean; isAgreed?: boolean } = {}) =>
    ask("memory.retry", { chatId, ...how });
  if (state.kind === "idle") return null;
  if (state.kind === "writing") {
    return (
      <p role="status" className="text-sm">
        <span className="inn-shimmer font-medium">Remembering the oldest part of the story…</span>
        {state.total > 1 && (
          <span className="ml-2 text-muted tabular-nums">
            {state.done} of {state.total}
          </span>
        )}
      </p>
    );
  }
  const choose = (
    <a
      href={href("settings", "models")}
      className="inline-flex min-h-11 items-center rounded-button px-4 text-sm font-medium hover:bg-accent pointer-fine:min-h-9"
    >
      Choose another model
    </a>
  );
  if (state.kind === "asks") {
    const { isLarge } = state;
    const cost =
      state.costUsd === null
        ? "The app doesn't know what this model costs."
        : `This time it costs ${state.costUsd < 0.01 ? "less than 1 cent" : `about $${state.costUsd.toFixed(2)}`}.`;
    return (
      <section aria-label="Memory needs a model" className="rounded-control bg-surface p-4 text-sm">
        <p className="font-medium">May {state.modelId} write down the oldest part?</p>
        <p className="mt-1 text-muted">
          The AI needs that to know what happened there. {cost}{" "}
          {isLarge
            ? "There is a lot to write down at once. After that it is much less."
            : "It happens again as stories grow, and the app won't ask again."}{" "}
          A cheaper helper model does this well too.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            look="primary"
            size="md"
            onClick={() => void attempt(() => retry({ isAgreed: true }))}
          >
            Use this model
          </Button>
          {choose}
        </div>
      </section>
    );
  }
  const { title, help, service } = describeError(state.error);
  return (
    <section
      role="alert"
      className="rounded-control border border-danger/40 bg-danger/5 p-4 text-sm"
    >
      <p className="font-medium">The oldest part couldn't be remembered</p>
      <p className="mt-1 text-muted">
        {title}. {help}
      </p>
      {service && (
        <p className="mt-1 break-words text-xs text-muted">The service said: {service}</p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button look="primary" size="md" onClick={() => void attempt(() => retry())}>
          Try again
        </Button>
        {state.canUseStoryModel && (
          <Button size="md" onClick={() => void attempt(() => retry({ useStoryModel: true }))}>
            Use the story's model
          </Button>
        )}
        {choose}
      </div>
    </section>
  );
}

function Chapters({ chapters }: { chapters: Memory["chapters"] }) {
  return (
    <section aria-label="Chapters">
      <h5 className="mb-1 text-label font-medium">What happened</h5>
      <ol className="divide-y divide-hairline">
        {chapters.map((chapter) => (
          <li key={chapter.id}>
            <details>
              <summary className="flex min-h-11 cursor-pointer items-baseline gap-3 py-2.5 text-sm">
                <span className="w-5 shrink-0 text-right text-xs text-muted tabular-nums">
                  {chapter.number}
                </span>
                <span className={cx("min-w-0 flex-1", chapter.isStale && "text-muted")}>
                  {chapter.isStale
                    ? "You changed something here. It is written again with the next reply."
                    : chapter.line}
                </span>
              </summary>
              {!chapter.isStale && (
                <p className="pb-3 pl-8 text-label leading-relaxed whitespace-pre-line text-muted">
                  {chapter.recap}
                </p>
              )}
            </details>
          </li>
        ))}
      </ol>
    </section>
  );
}

const matches = (fact: Fact, words: string) =>
  `${fact.fact} ${fact.about} ${fact.passage}`.toLowerCase().includes(words);

function Facts({ chatId, facts }: { chatId: string; facts: Fact[] }) {
  const { attempt } = useFeedback();
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState(AT_ONCE);
  const words = useDeferredValue(search.trim().toLowerCase());
  const found = facts.filter((fact) => matches(fact, words));
  const sorted = [
    ...found.filter((fact) => fact.isPinned),
    ...found.filter((fact) => !fact.isPinned),
  ];
  const add = async () => {
    if (await attempt(() => ask("memory.save", { chatId, fact: text }))) setText("");
  };
  return (
    <section aria-label="Memories" className="flex flex-col gap-3">
      <div>
        <h5 className="text-label font-medium">Memories</h5>
        <p className="mt-0.5 text-label leading-normal text-muted">
          The AI gets the ones that fit the moment. Pinned ones come first and are sent every time
          there is room.
        </p>
      </div>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (text.trim()) void add();
        }}
      >
        <TextInput
          aria-label="New memory"
          placeholder="Add one, such as: Mira hates fish"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <Button type="submit" size="md" disabled={!text.trim()}>
          Add
        </Button>
      </form>
      {(facts.length > 8 || search) && (
        <TextInput
          type="search"
          aria-label="Search memories"
          placeholder={`Search ${facts.length} memories`}
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setShown(AT_ONCE);
          }}
        />
      )}
      {facts.length > 0 && found.length === 0 && (
        <p className="text-sm text-muted">Nothing remembered about that.</p>
      )}
      <ul className="divide-y divide-hairline">
        {sorted.slice(0, shown).map((fact) => (
          <FactRow key={fact.id} chatId={chatId} fact={fact} />
        ))}
      </ul>
      {sorted.length > shown && (
        <Button look="quiet" size="sm" onClick={() => setShown(shown + AT_ONCE * 2)}>
          Show more
        </Button>
      )}
    </section>
  );
}

function FactRow({ chatId, fact }: { chatId: string; fact: Fact }) {
  const { attempt, confirm } = useFeedback();
  const [draft, setDraft] = useState<string>();
  const remove = async () => {
    const yes = await confirm({
      title: "Forget this?",
      text: "The AI no longer gets this memory. The messages stay, and a chapter can still mention it.",
      yes: "Forget it",
      isDanger: true,
      isShared: SHOW_SYNC,
    });
    if (yes) await attempt(() => ask("memory.delete", { chatId, id: fact.id }));
  };
  if (draft !== undefined) {
    const cancel = async () => {
      if (draft === fact.fact || (await confirm(LOSE_CHANGES))) setDraft(undefined);
    };
    const save = async () => {
      const isSaved = await attempt(() => ask("memory.save", { chatId, id: fact.id, fact: draft }));
      if (isSaved) setDraft(undefined);
    };
    return (
      <li className="flex flex-col gap-2 py-3">
        <TextArea
          aria-label="Memory"
          rows={3}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <div className="flex justify-end gap-2">
          <Button size="sm" look="quiet" onClick={() => void cancel()}>
            Cancel
          </Button>
          <Button size="sm" disabled={!draft.trim()} onClick={() => void save()}>
            Save
          </Button>
        </div>
      </li>
    );
  }
  const notes = [
    fact.isPinned && "Pinned",
    fact.isPast && "No longer true",
    fact.isEdited && (fact.messageId ? "Changed by you" : "Added by you"),
  ].filter(Boolean);
  return (
    <li className="flex items-start gap-1 py-2">
      <div className="min-w-0 flex-1 py-1.5">
        <p className={cx("text-sm break-words", fact.isPast && "text-muted")}>{fact.fact}</p>
        {notes.length > 0 && <p className="mt-0.5 text-xs text-muted">{notes.join(" · ")}</p>}
        {fact.passage && (
          <details className="mt-0.5 text-xs text-muted">
            <summary className="cursor-pointer py-1">From the story</summary>
            <p className="pb-1 leading-relaxed break-words">
              {fact.who && `${fact.who}: `}
              {fact.passage}
            </p>
          </details>
        )}
      </div>
      <IconButton
        size="sm"
        label={fact.isPinned ? "Unpin" : "Pin"}
        onClick={() =>
          void attempt(() => ask("memory.pin", { chatId, id: fact.id, isPinned: !fact.isPinned }))
        }
      >
        {fact.isPinned ? <PinOff /> : <Pin />}
      </IconButton>
      <IconButton size="sm" label="Change" onClick={() => setDraft(fact.fact)}>
        <Pencil />
      </IconButton>
      <IconButton size="sm" label="Forget" onClick={() => void remove()}>
        <Trash2 />
      </IconButton>
    </li>
  );
}
