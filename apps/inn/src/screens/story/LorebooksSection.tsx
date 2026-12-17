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
      <p className="text-[13px] leading-snug text-muted">
        You have no lorebooks yet. A lorebook holds facts about your world that the AI reads when
        they come up.{" "}
        <a className="text-primary underline" href={href("library", "lorebooks")}>
          Open lorebooks
        </a>
      </p>
    );
  }
  return (
    <ul className="flex flex-col gap-3">
      {books.data.map((book) => (
        <BookRow key={book.id} chatId={chatId} book={book} />
      ))}
    </ul>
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
