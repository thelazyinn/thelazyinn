import type { PresetLayerNotice, PromptPart, RemovedPromptPart } from "@thelazyinn/core";
import { Copy } from "lucide-react";
import { useQuery } from "../../lib/engine";
import { Button } from "../../ui/controls";
import { EmptyState, ErrorState, Loading } from "../../ui/layout";
import { Sheet, useFeedback } from "../../ui/overlays";
import { describePart, shortCount } from "./format";

type Sent = {
  modelId?: string;
  connectionName?: string;
  parts?: PromptPart[];
  removedParts?: RemovedPromptPart[];
  presetNotices?: PresetLayerNotice[];
};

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
  const removedParts = prompt?.removedParts ?? [];
  const presetNotices = prompt?.presetNotices ?? [];
  const numbered = parts.map((part, index) => ({ part, id: part.id || String(index) }));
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
            {(part.addedBy || (part.editedBy && part.editedBy.length > 0)) && (
              <p className="mt-1 text-xs text-muted">
                {part.addedBy ? `Added by ${part.addedBy.name}` : ""}
                {part.addedBy && part.editedBy?.length ? " · " : ""}
                {part.editedBy?.length
                  ? `Edited by ${part.editedBy.map((a) => a.name).join(", ")}`
                  : ""}
              </p>
            )}
            <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap break-words font-sans text-sm text-muted">
              {part.text}
            </pre>
          </li>
        ))}
      </ol>
      {presetNotices.length > 0 && (
        <div className="mt-4">
          <h3 className="mb-2 text-[13px] font-semibold text-text">
            Preset changes skipped or moved
          </h3>
          <ul className="flex flex-col gap-2">
            {presetNotices.map((notice, index) => (
              <li
                key={`${notice.addonId}-${notice.kind}-${notice.target ?? index}`}
                className="rounded-xl border border-hairline bg-surface/50 px-3 py-2 text-xs text-muted"
              >
                {notice.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      {removedParts.length > 0 && (
        <div className="mt-4">
          <h3 className="mb-2 text-[13px] font-semibold text-text">Removed by addons</h3>
          <ol className="flex flex-col gap-2">
            {removedParts.map((part) => (
              <li
                key={`${part.id}-${part.removedBy.addonId}`}
                className="rounded-xl border border-hairline bg-surface/50 p-3"
              >
                <p className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted">
                  <span className="font-medium text-text">{part.source}</span>
                  <span>Removed by {part.removedBy.name}</span>
                </p>
                <pre className="mt-1.5 max-h-36 overflow-auto whitespace-pre-wrap break-words font-sans text-xs text-muted line-through">
                  {part.text}
                </pre>
              </li>
            ))}
          </ol>
        </div>
      )}
    </Sheet>
  );
}
