import type { CastMember } from "@thelazyinn/core";
import { BookUser } from "lucide-react";
import { usePicture, useQuery } from "../../lib/engine";
import { go } from "../../lib/nav";
import { Button } from "../../ui/controls";
import { ErrorState } from "../../ui/layout";
import { Sheet } from "../../ui/overlays";

/** A closer look at who is speaking: their art and description, without leaving the story. */
export function CharacterPeek({
  member,
  isOpen,
  onClose,
}: {
  member: CastMember | undefined;
  isOpen: boolean;
  onClose: () => void;
}) {
  const id = member?.characterId ?? null;
  const {
    data: character,
    error,
    reload,
  } = useQuery("characters.get", id ? { id } : null, ["characters"]);
  const url = usePicture(member?.avatarHash);
  const name = member?.name ?? "";
  const description = character?.description
    .replace(/\{\{char\}\}/gi, name)
    .replace(/\{\{user\}\}/gi, "you")
    .trim();
  return (
    <Sheet
      isOpen={isOpen}
      onClose={onClose}
      title={name}
      footer={
        id && (
          <Button
            look="tint"
            size="sm"
            onClick={() => {
              onClose();
              go("library", "characters", id);
            }}
          >
            <BookUser aria-hidden /> Open in Library
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-4">
        {url && (
          <img
            src={url}
            alt={name}
            className="mx-auto max-h-[52dvh] w-auto max-w-full rounded-2xl border border-hairline object-contain shadow-[var(--shadow-float)]"
          />
        )}
        {error ? (
          <ErrorState error={error} onRetry={() => void reload()} />
        ) : (
          description && (
            <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-text/90">
              {description}
            </p>
          )
        )}
      </div>
    </Sheet>
  );
}
