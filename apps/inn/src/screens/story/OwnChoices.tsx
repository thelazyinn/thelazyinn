import type { Settings, StoryOwn } from "@thelazyinn/core";
import { type ReactNode, useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { href } from "../../lib/nav";
import { useSettings } from "../../lib/settings";
import { Choice, Field, TextInput } from "../../ui/controls";
import { useFeedback } from "../../ui/overlays";
import { LANGUAGES, languageName } from "../voice/languages";
import type { StoryMeta } from "./useStory";

export type Story = { chatId: string; meta: StoryMeta };
type Option<K extends keyof StoryOwn> = { value: Settings[K]; label: string };

export const GROUP_REPLIES = [
  { value: "one", label: "One person answers" },
  { value: "voice", label: "One answers, or several in voice mode" },
  { value: "several", label: "Whoever has something to say" },
] as const satisfies readonly Option<"groupReplies">[];

const USUAL = "usual";

export const isGroup = ({ cast }: Pick<StoryMeta, "cast">) =>
  cast.filter(({ kind, hasLeft }) => kind === "ai" && !hasLeft).length > 1;

export function useOwn({ chatId, meta }: Story) {
  const { attempt } = useFeedback();
  return (changes: Partial<StoryOwn>, more: { aiPictures?: boolean } = {}) =>
    void attempt(() =>
      ask("chats.update", { id: chatId, own: { ...meta.own, ...changes }, ...more }),
    );
}

/** A choice this story can have its own way. The first option follows the settings. */
export function OwnChoice<K extends keyof StoryOwn>({
  chatId,
  meta,
  name,
  label,
  help,
  options,
}: Story & { name: K; label: string; help?: ReactNode; options: readonly Option<K>[] }) {
  const settings = useSettings();
  const save = useOwn({ chatId, meta });
  if (!settings) return null;
  const usual = options.find(({ value }) => value === settings[name]);
  const own = options.findIndex(({ value }) => name in meta.own && value === meta.own[name]);
  return (
    <Field label={label} help={help}>
      {(id) => (
        <Choice
          id={id}
          value={own < 0 ? USUAL : String(own)}
          options={[
            { value: USUAL, label: usual ? `As usual: ${usual.label}` : "As usual" },
            ...options.map((option, index) => ({ value: String(index), label: option.label })),
          ]}
          onChange={(picked) =>
            save({ [name]: picked === USUAL ? undefined : options[Number(picked)]?.value })
          }
        />
      )}
    </Field>
  );
}

/** How this story is read aloud. */
export function StoryReading({ isPerformed, ...story }: Story & { isPerformed: boolean }) {
  const { data: about } = useQuery("speech.about", undefined, ["settings", "models"]);
  if (!about) return null;
  return (
    <>
      {about.canPerform && (
        <OwnChoice
          {...story}
          name="readingStyle"
          label="How it reads"
          help="Performed plays the narrator and the characters with feeling. It starts a little later and costs more."
          options={[
            { value: "simple", label: "Simple" },
            { value: "performed", label: "Performed" },
          ]}
        />
      )}
      {!isPerformed && (
        <OwnChoice
          {...story}
          name="oneVoice"
          label="Who reads"
          options={[
            { value: "character", label: "The character who wrote it" },
            { value: "narrator", label: "The narrator" },
          ]}
        />
      )}
      <OwnChoice
        {...story}
        name="readOnlyDialogue"
        label="What is read"
        options={[
          { value: false, label: "Everything" },
          { value: true, label: "Only what is said" },
        ]}
      />
      <OwnChoice
        {...story}
        name="readReplies"
        label="New replies"
        options={[
          { value: false, label: "Wait until I ask" },
          { value: true, label: "Read by themselves" },
        ]}
      />
    </>
  );
}

/** Whether a narrator joins in voice mode. */
export const StoryNarrator = (story: Story) => (
  <OwnChoice
    {...story}
    name="talkNarrator"
    label="Narrator in voice mode"
    help="Sets the scene out loud, between the lines of the characters."
    options={[
      { value: true, label: "Speaks" },
      { value: false, label: "Stays silent" },
    ]}
  />
);

/** Whether several people of a group may answer before it is the person's turn again. */
export const StoryGroupReplies = (story: Story) => (
  <OwnChoice
    {...story}
    name="groupReplies"
    label="After each message"
    help="When several may answer, they can also answer each other. The decision model says whose turn it is after each reply, and after six it's always yours. Send something or tap Stop to step in."
    options={GROUP_REPLIES}
  />
);

const SPOKEN = [{ value: null, label: "Find out by itself" }, ...LANGUAGES];

/** The language this story is read and dictated in. */
export function StoryLanguage(story: Story) {
  const usual = useSettings()?.voiceLanguage;
  const isListed = SPOKEN.some(({ value }) => value === usual);
  return (
    <OwnChoice
      {...story}
      name="voiceLanguage"
      label="Language you hear and speak"
      options={
        usual && !isListed ? [...SPOKEN, { value: usual, label: languageName(usual) }] : SPOKEN
      }
    />
  );
}

const RATES = { rarely: "Rarely", sometimes: "Sometimes", often: "Often" } as const;

/** Whether the AI adds pictures to this story, and how pictures look in it. */
export function StoryPictures(story: Story) {
  const { meta } = story;
  const settings = useSettings();
  const save = useOwn(story);
  if (!settings) return null;
  if (!settings.picturePainter) {
    return (
      <p className="text-label leading-normal text-muted">
        <a className="text-primary underline" href={href("settings", "models", "pictures")}>
          Choose who paints in Settings
        </a>{" "}
        to add pictures to this story.
      </p>
    );
  }
  const rate = meta.own.aiPictureRate;
  return (
    <div className="flex flex-col gap-4">
      <Field
        label="AI may make pictures"
        help="The AI can add a picture to a reply now and then. Each picture may cost money."
      >
        {(id) => (
          <Choice
            id={id}
            value={!meta.aiPictures ? "off" : (rate ?? USUAL)}
            options={[
              { value: "off", label: "Never" },
              { value: USUAL, label: `As usual: ${RATES[settings.aiPictureRate]}` },
              ...Object.entries(RATES).map(([value, label]) => ({ value, label })),
            ]}
            onChange={(picked) =>
              save(
                picked === "off"
                  ? {}
                  : {
                      aiPictureRate:
                        picked === USUAL ? undefined : (picked as Settings["aiPictureRate"]),
                    },
                { aiPictures: picked !== "off" },
              )
            }
          />
        )}
      </Field>
      <StyleField key={meta.own.pictureStyle ?? ""} usual={settings.pictureStyle} {...story} />
    </div>
  );
}

function StyleField({ usual, ...story }: Story & { usual: string }) {
  const saved = story.meta.own.pictureStyle ?? "";
  const save = useOwn(story);
  const [text, setText] = useState(saved);
  return (
    <Field
      label="Style"
      help={
        usual
          ? "Added to every picture of this story. Leave it empty for your usual style."
          : "Added to every picture of this story."
      }
    >
      {(id) => (
        <TextInput
          id={id}
          value={text}
          placeholder={usual || "e.g. soft watercolour, storybook"}
          onChange={(event) => setText(event.target.value)}
          onBlur={() => {
            const style = text.trim();
            if (style !== saved) save({ pictureStyle: style || undefined });
          }}
        />
      )}
    </Field>
  );
}
