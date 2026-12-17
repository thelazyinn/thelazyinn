import useEmblaCarousel from "embla-carousel-react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Download,
  Eye,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { go } from "../../lib/nav";
import { Button, cx, IconButton } from "../../ui/controls";
import { ErrorState, Loading, Page, Portrait } from "../../ui/layout";
import { Unfold } from "../../ui/motion";
import { Menu, useFeedback } from "../../ui/overlays";
import { RichMarkdown, resolvePreviewMacros } from "../../ui/RichMarkdown";
import { LooksPanel } from "../pictures/Looks";
import { useExport } from "./common";
import { copyName, storiesUsing } from "./logic";

const back = () => go("library", "characters");

export function CharacterView({ id }: { id: string }) {
  const { data: character, error, reload } = useQuery("characters.get", { id }, ["characters"]);
  const { attempt, confirm, toast } = useFeedback();
  const exportItem = useExport();
  const [showRaw, setShowRaw] = useState(false);

  if (error) {
    return (
      <Page title="Character" onBack={back}>
        <ErrorState error={error} onRetry={reload} />
      </Page>
    );
  }
  if (!character) {
    return (
      <Page title="Character" onBack={back}>
        <Loading />
      </Page>
    );
  }

  const start = () =>
    attempt(async () => {
      const { id: story } = await ask("chats.create", { characterIds: [id] });
      go("story", story);
    });

  const copy = () =>
    attempt(async () => {
      const avatar = character.avatarHash
        ? await ask("files.get", { hash: character.avatarHash })
        : undefined;
      const { id: _id, avatarHash: _hash, ...fields } = character;
      const made = await ask("characters.save", {
        ...fields,
        name: copyName(character.name),
        avatar,
      });
      toast("Made a copy");
      go("library", "characters", made.id);
    });

  const remove = async () => {
    const stories = await ask("library.usedBy", { kind: "characters", id }).catch(() => 0);
    const yes = await confirm({
      title: `Delete ${character.name}?`,
      text:
        stories > 0
          ? `${storiesUsing(stories, "character")} Stories with them stay readable, but you'll need to choose someone else before the next reply. This can't be undone.`
          : "This can't be undone.",
      yes: "Delete",
      isDanger: true,
    });
    if (!yes) return;
    const done = await attempt(() => ask("characters.delete", { id }));
    if (done) back();
  };

  const displayName = character.nickname?.trim() || character.name;
  const format = (text: string) =>
    showRaw ? text : resolvePreviewMacros(text, { charName: displayName, userName: "You" });

  return (
    <Page
      title="Characters"
      onBack={back}
      isWide
      actions={
        <>
          <Button
            look="quiet"
            size="sm"
            aria-pressed={showRaw}
            onClick={() => setShowRaw((raw) => !raw)}
          >
            {showRaw ? <Eye aria-hidden /> : <Code2 aria-hidden />}
            {showRaw ? "Preview" : "Raw macros"}
          </Button>
          <Menu
            items={[
              {
                label: "Edit",
                icon: <Pencil />,
                onSelect: () => go("library", "characters", id, "edit"),
              },
              { label: "Make a copy", icon: <Copy />, onSelect: () => void copy() },
              "line",
              ...(character.avatarHash
                ? [
                    {
                      label: "Export as picture card (PNG)",
                      icon: <Download />,
                      onSelect: () => void exportItem("characters", id, "png"),
                    },
                  ]
                : []),
              {
                label: "Export as text file (JSON)",
                icon: <Download />,
                onSelect: () => void exportItem("characters", id, "json"),
              },
              "line",
              { label: "Delete", icon: <Trash2 />, isDanger: true, onSelect: () => void remove() },
            ]}
          >
            <IconButton label="More" size="sm">
              <MoreHorizontal />
            </IconButton>
          </Menu>
        </>
      }
    >
      <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[15rem_minmax(0,1fr)]">
        {/* Sticky Editorial Portrait Sidebar */}
        <aside className="flex flex-col items-center gap-4 text-center lg:sticky lg:top-4 lg:items-start lg:text-left">
          <Portrait
            name={character.name}
            hash={character.avatarHash}
            className="w-44 rounded-2xl lg:w-full"
            letterClassName="text-5xl"
          />
          <div className="min-w-0 w-full">
            <h2 className="text-[28px]/[1.15] font-semibold tracking-tight text-balance">
              {character.name}
            </h2>
            {character.nickname && (
              <p className="mt-1 text-sm text-muted">Called “{character.nickname}” in stories</p>
            )}
          </div>
          {character.tags.length > 0 && (
            <ul className="flex flex-wrap justify-center gap-1.5 lg:justify-start">
              {character.tags.map((tag) => (
                <li
                  key={tag}
                  className="rounded-full border border-hairline bg-surface px-2.5 py-0.5 text-xs font-medium text-muted"
                >
                  {tag}
                </li>
              ))}
            </ul>
          )}
          <div className="flex w-full flex-wrap justify-center gap-2 lg:flex-col">
            <Button look="primary" onClick={start} className="lg:w-full">
              <MessageCircle aria-hidden />
              Start a story
            </Button>
            <Button onClick={() => go("library", "characters", id, "edit")} className="lg:w-full">
              <Pencil aria-hidden />
              Edit character
            </Button>
          </div>
        </aside>

        {/* Right Reading Column (~65ch comfortable measure) */}
        <div className="flex min-w-0 max-w-2xl flex-col gap-5">
          {character.creatorNotes.trim() && (
            <div className="rounded-2xl border border-hairline bg-surface/70 px-4 py-3 text-sm text-text/90">
              <p className="mb-1.5 text-xs font-semibold text-muted">Creator notes</p>
              <RichMarkdown text={format(character.creatorNotes)} mode="notes" />
            </div>
          )}

          {character.greetings.length > 0 && (
            <GreetingsCarousel greetings={character.greetings.map(format)} />
          )}

          <div className="divide-y divide-hairline overflow-hidden rounded-2xl border border-hairline bg-card shadow-[var(--shadow-card)]">
            {character.description.trim() && (
              <Accordion title="Description" defaultOpen>
                <RichMarkdown
                  text={format(character.description)}
                  mode="notes"
                  className="text-sm text-text/90"
                />
              </Accordion>
            )}
            <Accordion title="Looks" defaultOpen>
              <LooksPanel
                person={{
                  characterId: id,
                  name: character.name,
                  description: character.description,
                  looks: character.looks,
                  avatarHash: character.avatarHash,
                }}
              />
            </Accordion>
            {character.scenario.trim() && (
              <Accordion title="Scenario" defaultOpen>
                <RichMarkdown
                  text={format(character.scenario)}
                  mode="notes"
                  className="text-sm text-text/90"
                />
              </Accordion>
            )}
            {character.personality.trim() && (
              <Accordion title="Personality">
                <RichMarkdown
                  text={format(character.personality)}
                  mode="notes"
                  className="text-sm text-text/90"
                />
              </Accordion>
            )}
            {character.exampleDialogue.trim() && (
              <Accordion title="Example dialogue">
                <RichMarkdown text={format(character.exampleDialogue)} mode="prose" />
              </Accordion>
            )}
            {character.systemPrompt.trim() && (
              <Accordion title="Instructions for the AI">
                <RichMarkdown
                  text={format(character.systemPrompt)}
                  mode="notes"
                  className="text-sm text-muted"
                />
              </Accordion>
            )}
            {character.postHistoryInstructions.trim() && (
              <Accordion title="Reminder after each message">
                <RichMarkdown
                  text={format(character.postHistoryInstructions)}
                  mode="notes"
                  className="text-sm text-muted"
                />
              </Accordion>
            )}
          </div>
        </div>
      </div>
    </Page>
  );
}

function GreetingsCarousel({ greetings }: { greetings: string[] }) {
  const [emblaRef, emblaApi] = useEmblaCarousel({ loop: false, align: "start" });
  const [selected, setSelected] = useState(0);

  const onSelect = useCallback(() => {
    if (emblaApi) setSelected(emblaApi.selectedScrollSnap());
  }, [emblaApi]);

  useEffect(() => {
    if (!emblaApi) return;
    onSelect();
    emblaApi.on("select", onSelect);
    return () => {
      emblaApi.off("select", onSelect);
    };
  }, [emblaApi, onSelect]);

  const count = greetings.length;
  return (
    <section className="rounded-2xl border border-hairline bg-card p-2 shadow-[var(--shadow-card)]">
      <div className="mb-2 flex items-center justify-between gap-2 px-2 pt-1">
        <div>
          <h3 className="text-[13px] font-semibold tracking-tight text-text">
            {count === 1 ? "Opening greeting" : `Opening greetings (${selected + 1} / ${count})`}
          </h3>
          {count > 1 && (
            <p className="mt-0.5 text-xs text-muted">
              Swipe or switch greetings once you start a story.
            </p>
          )}
        </div>
        {count > 1 && (
          <div className="flex items-center gap-0.5">
            <IconButton
              label="Previous greeting"
              size="xs"
              disabled={selected === 0}
              onClick={() => emblaApi?.scrollPrev()}
            >
              <ChevronLeft />
            </IconButton>
            <IconButton
              label="Next greeting"
              size="xs"
              disabled={selected >= count - 1}
              onClick={() => emblaApi?.scrollNext()}
            >
              <ChevronRight />
            </IconButton>
          </div>
        )}
      </div>
      <div ref={emblaRef} className="overflow-hidden">
        <div className="flex">
          {greetings.map((text, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: greetings can repeat
            <div key={index} className="min-w-0 shrink-0 basis-full">
              <div className="rounded-lg border border-hairline bg-surface/65 px-4 py-3">
                <RichMarkdown text={text} mode="prose" />
              </div>
            </div>
          ))}
        </div>
      </div>
      {count > 1 && (
        <div className="mt-2 flex justify-center gap-1.5 pb-1">
          {greetings.map((_, index) => (
            <button
              // biome-ignore lint/suspicious/noArrayIndexKey: dot indicator per slide
              key={index}
              type="button"
              aria-label={`Show greeting ${index + 1}`}
              onClick={() => emblaApi?.scrollTo(index)}
              className={cx(
                "h-1.5 rounded-full transition-[width,background-color] duration-150",
                index === selected ? "w-4 bg-primary" : "w-1.5 bg-line hover:bg-muted",
              )}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function Accordion({
  title,
  defaultOpen = false,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
        className="flex min-h-11 w-full items-center justify-between gap-2 px-4 py-2.5 text-left transition-colors hover:bg-accent/45"
      >
        <span className="text-sm font-semibold text-text">{title}</span>
        <ChevronDown
          className={cx(
            "size-4 shrink-0 text-muted transition-transform duration-150",
            open && "rotate-180",
          )}
          aria-hidden
        />
      </button>
      <Unfold isOpen={open}>
        <div className="px-4 pt-0.5 pb-4">{children}</div>
      </Unfold>
    </div>
  );
}
