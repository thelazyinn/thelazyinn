import type { Ability, SharedSettings } from "@thelazyinn/core";
import { useQuery } from "../../lib/engine";
import { href } from "../../lib/nav";
import { saveSettings, useSettings } from "../../lib/settings";
import { Field, Toggle } from "../../ui/controls";
import { Sheet, useFeedback } from "../../ui/overlays";
import { DecisionNotice } from "../settings/DecisionNotice";
import { ModelPicker } from "../settings/ModelPicker";
import { isGroup, StoryGroupReplies, StoryNarrator } from "../story/OwnChoices";
import type { StoryMeta } from "../story/useStory";
import { SoundSettings, StorySounds } from "./SoundSettings";
import { VoiceCast } from "./VoiceCast";

const JOBS: readonly {
  key: "talkModel" | "talkSpeechModel" | "talkDictationModel";
  label: string;
  help: string;
  ability?: Ability;
}[] = [
  {
    key: "talkModel",
    label: "Who thinks of the answers",
    help: "A fast model answers sooner. It never stops to think first in voice mode.",
  },
  {
    key: "talkSpeechModel",
    label: "Who speaks",
    help: "Models that send their sound while they make it start much sooner.",
    ability: "speech",
  },
  {
    key: "talkDictationModel",
    label: "Who writes down what you say",
    help: "Your voice goes to this service, and the app keeps no recording.",
    ability: "dictation",
  },
];

function useSave() {
  const { attempt } = useFeedback();
  return (changes: Partial<SharedSettings & { talkSounds: boolean }>) =>
    void attempt(() => saveSettings(changes));
}

/** Voice mode's part of the settings. */
export function TalkSettings() {
  const settings = useSettings();
  const save = useSave();
  if (!settings) return null;
  return (
    <>
      {JOBS.map(({ key, label, help, ability }) => (
        <Field key={key} label={label} help={help}>
          {(id) => (
            <ModelPicker
              id={id}
              value={settings[key]}
              emptyLabel="Same as in stories"
              ability={ability}
              onChange={(model) => save({ [key]: model })}
            />
          )}
        </Field>
      ))}
      <BackdropChoice />
      {settings.talkBackdrop && (settings.picturePainter || settings.talkPainter) && (
        <Field
          label="Who paints the backdrop"
          help="It stays dim and soft, so a small, cheap model is enough."
        >
          {(id) => (
            <ModelPicker
              id={id}
              value={settings.talkPainter}
              emptyLabel="Same as for pictures"
              ability="pictures"
              onChange={(talkPainter) => save({ talkPainter })}
            />
          )}
        </Field>
      )}
      <Toggle
        label="A narrator sets the scene"
        help="Says where you are and what happens around you, between the lines of the characters. A story can have its own choice."
        checked={settings.talkNarrator}
        onChange={(talkNarrator) => save({ talkNarrator })}
      />
      <SoundSettings />
      <TalkHabits />
    </>
  );
}

function BackdropChoice() {
  const settings = useSettings();
  const save = useSave();
  if (!settings) return null;
  const canPaint = settings.picturePainter !== null || settings.talkPainter !== null;
  return (
    <>
      <Toggle
        label="Paint the place behind it all"
        help={
          canPaint
            ? "A dim picture of where the story is, and a new one when the scene changes. It is saved with the story, not in the chat. Each one costs as much as any other picture."
            : "Choose a model for painting under Pictures first."
        }
        disabled={!canPaint}
        checked={settings.talkBackdrop && canPaint}
        onChange={(talkBackdrop) => save({ talkBackdrop })}
      />
      {settings.talkBackdrop && canPaint && (
        <DecisionNotice>
          A decision model sees best when the scene has changed. Until you choose one, a slower
          model does it.
        </DecisionNotice>
      )}
    </>
  );
}

function TalkHabits() {
  const settings = useSettings();
  const save = useSave();
  if (!settings) return null;
  return (
    <>
      <Toggle
        label="Show the narrator's words"
        help="Puts them on the screen while the narrator speaks."
        checked={settings.talkShowsNarrator}
        onChange={(talkShowsNarrator) => save({ talkShowsNarrator })}
      />
      <Toggle
        label="Send when I stop talking"
        help="After two seconds of quiet it sends by itself, and listens again after the answer. A noisy room can keep it waiting."
        checked={settings.talkSendsItself}
        onChange={(talkSendsItself) => save({ talkSendsItself })}
      />
      <Toggle
        label="Small sounds"
        help="Soft notes when someone starts to speak, and when you talk, send or cut in."
        checked={settings.talkSounds}
        onChange={(talkSounds) => save({ talkSounds })}
      />
    </>
  );
}

/** What matters during a conversation, without leaving it. */
export function TalkSheet({
  chatId,
  meta,
  isOpen,
  onClose,
}: {
  chatId: string;
  meta: StoryMeta;
  isOpen: boolean;
  onClose: () => void;
}) {
  const { data: cast } = useQuery("speech.cast", isOpen ? { chatId, isTalk: true } : null, [
    "voices",
    "settings",
    "models",
    "chats",
  ]);
  return (
    <Sheet isOpen={isOpen} onClose={onClose} title="Voice mode" guide="voice-mode" isWide>
      <div className="flex flex-col gap-5">
        <StoryNarrator chatId={chatId} meta={meta} />
        {isGroup(meta) && <StoryGroupReplies chatId={chatId} meta={meta} />}
        <StorySounds chatId={chatId} meta={meta} />
        <BackdropChoice />
        <TalkHabits />
        {cast && <VoiceCast chatId={chatId} cast={cast} language={meta.own.voiceLanguage} isTalk />}
        <a className="text-sm text-primary underline" href={href("settings", "models", "voice")}>
          Models for voice mode
        </a>
      </div>
    </Sheet>
  );
}
