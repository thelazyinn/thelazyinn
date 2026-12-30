import { ask, useQuery } from "../../lib/engine";
import { href } from "../../lib/nav";
import { Toggle } from "../../ui/controls";
import { ErrorState, Loading } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";

/** Which lorebooks this story uses. Books linked to its characters or to everything are noted. */
export function LorebooksSection({ chatId }: { chatId: string }) {
  const books = useQuery("lorebooks.list", undefined, ["lorebooks"]);
  if (books.isLoading) return <Loading />;
  if (books.error) return <ErrorState error={books.error} onRetry={() => void books.reload()} />;
  if (!books.data?.length) {
    return (
      <p className="text-label leading-normal text-muted">
        You have no lorebooks yet. A lorebook holds facts about your world that the AI reads when
        they come up.{" "}
        <a className="text-primary underline" href={href("library", "lorebooks")}>
          Open lorebooks
        </a>
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <ul className="flex flex-col gap-3">
        {books.data.map((book) => (
          <BookRow key={book.id} chatId={chatId} book={book} />
        ))}
      </ul>
      <InUse chatId={chatId} />
    </div>
  );
}

/** Which entries the AI gets for its next reply, and why. */
function InUse({ chatId }: { chatId: string }) {
  const { attempt } = useFeedback();
  const lore = useQuery("lore.inUse", { chatId }, ["messages", "lorebooks", "chats", "settings"]);
  if (lore.error) return <ErrorState error={lore.error} onRetry={() => void lore.reload()} />;
  if (!lore.data) return null;
  const { isOn, isOnHere, books } = lore.data;
  if (!isOn) {
    return (
      <p className="text-label leading-normal text-muted">
        Lorebooks are switched off for every story.{" "}
        <a className="text-primary underline" href={href("library", "lorebooks")}>
          Open lorebooks
        </a>
      </p>
    );
  }
  const used = books.filter((book) => book.entries.length > 0);
  const slow = books.flatMap((book) =>
    book.slowPatterns.map((pattern) => ({ ...pattern, book: book.name })),
  );
  return (
    <div className="flex flex-col gap-3 border-t border-hairline pt-3">
      <Toggle
        label="Use lorebooks in this story"
        checked={isOnHere}
        onChange={(on) => void attempt(() => ask("lore.setOnHere", { chatId, isOn: on }))}
      />
      {isOnHere && (
        <section aria-label="In use now" className="flex flex-col gap-2">
          <h3 className="text-label font-medium text-text">In use now</h3>
          {used.length === 0 && (
            <p className="text-label leading-normal text-muted">
              Nothing in the latest messages matches an entry.
            </p>
          )}
          {used.map((book) => (
            <div key={book.id}>
              <p className="text-xs text-muted">{book.name}</p>
              <ul className="mt-1 flex flex-col gap-1">
                {book.entries.map((entry, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: two entries can share a name
                  <li key={index} className="text-label leading-normal">
                    <span className="font-medium">{entry.name}</span>{" "}
                    <span className="text-muted">
                      {entry.why}
                      {entry.isLeftOut && ". Left out, because the book's limit is reached"}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {slow.map((pattern) => (
            <p
              key={`${pattern.book}:${pattern.entry}:${pattern.pattern}`}
              className="text-label leading-normal break-words text-danger"
            >
              {pattern.entry} in {pattern.book} is skipped: its search pattern {pattern.pattern}{" "}
              takes too long.
            </p>
          ))}
        </section>
      )}
    </div>
  );
}

function BookRow({
  chatId,
  book,
}: {
  chatId: string;
  book: { id: string; name: string; isGlobal: boolean; isEnabled: boolean; entries: number };
}) {
  const { attempt } = useFeedback();
  const full = useQuery("lorebooks.get", { id: book.id }, ["lorebooks"]);
  const isLinked = full.data?.chatIds.includes(chatId) ?? false;
  const change = (on: boolean) => {
    const ids = full.data?.chatIds ?? [];
    void attempt(async () => {
      await ask("lorebooks.setLinks", {
        id: book.id,
        chatIds: on ? [...ids, chatId] : ids.filter((id) => id !== chatId),
      });
      await full.reload();
    });
  };
  return (
    <li>
      <Toggle
        label={book.name}
        help={
          <>
            {book.entries} {book.entries === 1 ? "entry" : "entries"}
            {book.isGlobal && " · used in every story"}
            {!book.isEnabled && " · switched off"}
            {" · "}
            <a className="text-primary underline" href={href("library", "lorebooks", book.id)}>
              Edit
            </a>
          </>
        }
        checked={isLinked || book.isGlobal}
        disabled={book.isGlobal || !full.data}
        onChange={change}
      />
    </li>
  );
}
