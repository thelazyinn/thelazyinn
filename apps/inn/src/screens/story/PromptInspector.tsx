import type { PromptPart } from "@thelazyinn/core";
import { Copy } from "lucide-react";
import { useQuery } from "../../lib/engine";
import { Button } from "../../ui/controls";
import { EmptyState, ErrorState, Loading } from "../../ui/layout";
import { Sheet, useFeedback } from "../../ui/overlays";
import { describePart, shortCount } from "./format";

type Sent = { modelId?: string; connectionName?: string; parts?: PromptPart[] };

/** Exactly what the AI was sent for the latest reply, part by part. */
export function PromptInspector({
  isOpen,
  onClose,
  chatId,
}: {
  isOpen: boolean;
  onClose: () => void;
  chatId: string;
}) {
  const sent = useQuery("prompt.lastSent", isOpen ? { chatId } : null, ["messages"]);
  const { attempt, toast } = useFeedback();
  const prompt = sent.data?.prompt as Sent | undefined;
  const parts = prompt?.parts ?? [];
  const numbered = parts.map((part, index) => ({ part, id: String(index) }));
  const copy = () =>
    attempt(async () => {
      await navigator.clipboard.writeText(
        parts.map((part) => `[${part.role}]\n${part.text}`).join("\n\n"),
      );
      toast("Copied");
    });
  return (
    <Sheet
      isOpen={isOpen}
      onClose={onClose}
      isWide
      title="What the AI was sent"
      description="Everything the AI read for the latest reply, in order. Sizes are rough."
      footer={
        parts.length > 0 && (
          <Button onClick={() => void copy()}>
            <Copy className="size-4" aria-hidden /> Copy all
          </Button>
        )
      }
    >
      {sent.isLoading && <Loading />}
      {sent.error && <ErrorState error={sent.error} onRetry={() => void sent.reload()} />}
      {sent.data === null && (
        <EmptyState
          title="Nothing sent yet"
          text="Once the AI has written a reply, you can see here what it was given."
        />
      )}
      {prompt?.modelId && (
        <p className="mb-3 text-sm text-muted">
          Written by {prompt.modelId}
          {prompt.connectionName ? ` through ${prompt.connectionName}` : ""}.
        </p>
      )}
      <ol className="flex flex-col gap-3">
        {numbered.map(({ part, id }) => (
          <li key={id} className="rounded-xl border border-line p-3">
            <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
              <span className="font-medium">{describePart(part)}</span>
              <span className="text-muted">
                {part.role === "system"
                  ? "Instruction"
                  : part.role === "user"
                    ? "From you"
                    : "From the AI"}
                {" · "}about {shortCount(part.tokens)} tokens
                {part.pictures.length > 0 ? ` · ${part.pictures.length} pictures` : ""}
              </span>
            </p>
            <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap break-words font-sans text-sm text-muted">
              {part.text}
            </pre>
          </li>
        ))}
      </ol>
    </Sheet>
  );
}
