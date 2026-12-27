import type { HiddenPrompt, HiddenPromptKey } from "@thelazyinn/core";
import { useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { saveSettings, useSettings } from "../../lib/settings";
import { Button, Choice, Field, TextArea, Toggle } from "../../ui/controls";
import { ErrorState, Loading, Section } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import { GROUP_REPLIES } from "../story/OwnChoices";
import { DecisionNotice } from "./DecisionNotice";
import { PageTabs } from "./PageTabs";
import { SavedTexts } from "./SavedTexts";

const WHAT: Record<HiddenPromptKey, string> = {
  chooseSpeaker: "Asks the helper model who should speak next when a story has several characters.",
  title: "Asks the helper model to name a story after the first few messages.",
  writeAsMe: "Used by Write as me, which drafts your next message in your own voice.",
  continue: "Used when a reply is cut short and you press Continue.",
  performScript:
    "Tells the script writer how to turn a message into a performance with voices and feelings.",
  speakWithNarrator: "Tells the model how to answer in voice mode when a narrator sets the scene.",
  speakAlone: "Tells the model how to answer in voice mode when only the characters speak.",
  addSounds: "Asks for sound effects in voice mode, when sounds are on.",
  findWords: "Finds names and made-up words in your stories, so dictation spells them right.",
  rememberFacts: "Finds the facts to remember in the oldest part of a long story.",
  rememberChapter: "Sums up the oldest part of a long story as a chapter.",
  rememberChanges: "Checks which remembered facts the story has changed since.",
  findMemories: "Asks the helper model which earlier scenes matter for your message.",
  nextReply: "Used when you ask for a reply without writing a message first.",
};

const PARTS = [
  { value: "stories", label: "Stories" },
  { value: "texts", label: "Saved texts" },
  { value: "instructions", label: "Instructions" },
] as const;

export function WritingSection({ part }: { part: string | undefined }) {
  return (
    <PageTabs section="writing" label="Writing" parts={PARTS} part={part}>
      {(shown) => {
        if (shown === "texts") return <SavedTexts />;
        return shown === "instructions" ? <HiddenInstructions /> : <StoryWriting />;
      }}
    </PageTabs>
  );
}

function StoryWriting() {
  const settings = useSettings();
  const { attempt } = useFeedback();
  return (
    <>
      <Section title="Titles">
        <Toggle
          label="Name stories automatically"
          help="The helper model gives a new story a short title after a few messages."
          checked={settings?.autoTitles ?? true}
          onChange={(on) => void attempt(() => saveSettings({ autoTitles: on }))}
        />
      </Section>
      <Section title="Group stories">
        <Field
          label="After each message"
          help="When several may answer, they can also answer each other. The decision model says whose turn it is after each reply, and after six it's always yours. Whoever answered you first twice in a row lets someone else go first, if anyone else is there. Each reply costs as much as any other. A story can have its own choice."
        >
          {(id) => (
            <Choice
              id={id}
              value={settings?.groupReplies ?? "voice"}
              options={GROUP_REPLIES}
              onChange={(picked) => {
                const groupReplies = GROUP_REPLIES.find(({ value }) => value === picked)?.value;
                void attempt(() => saveSettings({ groupReplies }));
              }}
            />
          )}
        </Field>
        <DecisionNotice>
          A decision model tells whose turn it is best. Until you choose one, a slower model does
          it.
        </DecisionNotice>
      </Section>
    </>
  );
}

function HiddenInstructions() {
  const {
    data: prompts,
    error,
    reload,
  } = useQuery("prompt.overrides.list", undefined, ["settings"]);
  return (
    <Section
      title="Hidden instructions"
      help="Small notes the inn sends to the AI behind the scenes. Words in double braces, like {{user}}, are filled in by the inn. You can always go back to the original."
    >
      {error ? (
        <ErrorState error={error} onRetry={() => void reload()} />
      ) : !prompts ? (
        <Loading />
      ) : (
        prompts.map((prompt) => <PromptEditor key={prompt.key} prompt={prompt} />)
      )}
    </Section>
  );
}

function PromptEditor({ prompt }: { prompt: HiddenPrompt }) {
  const { attempt, confirm, toast } = useFeedback();
  const [text, setText] = useState(prompt.text);
  const isEdited = text !== prompt.text;

  const save = async () => {
    if (await attempt(() => ask("prompt.overrides.save", { key: prompt.key, text }))) {
      toast("Saved");
    }
  };
  const reset = async () => {
    const yes = await confirm({
      title: `Go back to the original?`,
      text: `Your version of "${prompt.name}" is replaced by the one that came with the app.`,
      yes: "Use the original",
    });
    if (!yes) return;
    if (await attempt(() => ask("prompt.overrides.reset", { key: prompt.key }))) {
      setText(prompt.original);
    }
  };

  return (
    <div className="flex flex-col gap-2 border-b border-line pb-4 last:border-0 last:pb-0">
      <h3 className="text-label font-medium">{prompt.name}</h3>
      <p className="text-label leading-snug text-muted">{WHAT[prompt.key]}</p>
      {prompt.hasNewOriginal && (
        <p className="text-label leading-snug text-primary">
          The app's own version changed since you edited this one. Yours is still used.
        </p>
      )}
      <TextArea
        aria-label={prompt.name}
        rows={5}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="flex flex-wrap justify-end gap-2">
        {prompt.isChanged && (
          <Button look="quiet" onClick={() => void reset()}>
            Use the original
          </Button>
        )}
        <Button look="primary" disabled={!isEdited || !text.trim()} onClick={() => void save()}>
          Save
        </Button>
      </div>
    </div>
  );
}
