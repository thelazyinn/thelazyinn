import type { Character } from "@thelazyinn/core";
import { Copy, Download, MessageCircle, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { ask, usePicture, useQuery } from "../../lib/engine";
import { go } from "../../lib/nav";
import { Button, IconButton } from "../../ui/controls";
import { ErrorState, Loading, Page, Section } from "../../ui/layout";
import { Menu, useFeedback } from "../../ui/overlays";
import { useExport } from "./common";
import { copyName, storiesUsing } from "./logic";

const back = () => go("library", "characters");

export function CharacterView({ id }: { id: string }) {
  const { data: character, error, reload } = useQuery("characters.get", { id }, ["characters"]);
  const picture = usePicture(character?.avatarHash);
  const { attempt, confirm, toast } = useFeedback();
  const exportItem = useExport();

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

  return (
    <Page
      title={character.name}
      onBack={back}
      isWide
      actions={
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
          <IconButton label="More">
            <MoreHorizontal />
          </IconButton>
        </Menu>
      }
    >
      <div className="mb-6 flex flex-col items-center gap-4 sm:flex-row sm:items-start">
        <div className="flex aspect-2/3 w-44 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-line bg-accent text-5xl font-semibold text-primary uppercase">
          {picture ? (
            <img src={picture} alt="" className="size-full object-cover object-top" />
          ) : (
            <span aria-hidden>{[...character.name.trim()][0] ?? "?"}</span>
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col items-center gap-3 sm:items-start">
          <div className="text-center sm:text-left">
            <h2 className="text-2xl font-semibold">{character.name}</h2>
            {character.nickname && (
              <p className="text-muted">Called “{character.nickname}” in stories</p>
            )}
          </div>
          {character.tags.length > 0 && (
            <ul className="flex flex-wrap justify-center gap-1.5 sm:justify-start">
              {character.tags.map((tag) => (
                <li key={tag} className="rounded-full bg-accent px-3 py-0.5 text-sm">
                  {tag}
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap justify-center gap-2 sm:justify-start">
            <Button look="primary" onClick={start}>
              <MessageCircle className="size-4" aria-hidden />
              Start a story
            </Button>
            <Button onClick={() => go("library", "characters", id, "edit")}>
              <Pencil className="size-4" aria-hidden />
              Edit
            </Button>
          </div>
        </div>
      </div>
      <Details character={character} />
    </Page>
  );
}

function Details({ character }: { character: Character }) {
  const parts: [string, string][] = [
    ["Description", character.description],
    ["Personality", character.personality],
    ["Scenario", character.scenario],
    ["Example dialogue", character.exampleDialogue],
    ["Notes from the creator", character.creatorNotes],
    ["Instructions for the AI", character.systemPrompt],
    ["Reminder after each message", character.postHistoryInstructions],
  ];
  return (
    <>
      {parts
        .filter(([, text]) => text.trim())
        .map(([title, text]) => (
          <Section key={title} title={title}>
            <p className="text-sm leading-relaxed whitespace-pre-wrap">{text}</p>
          </Section>
        ))}
      {character.greetings.length > 0 && (
        <Section
          title={character.greetings.length === 1 ? "Greeting" : "Greetings"}
          help="A story starts with the first greeting. The others can be chosen in the story."
        >
          {character.greetings.map((text, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: greetings can repeat
            <p key={index} className="text-sm leading-relaxed whitespace-pre-wrap">
              {text}
            </p>
          ))}
        </Section>
      )}
    </>
  );
}
