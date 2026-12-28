import { useState } from "react";
import { useQuery } from "../../lib/engine";
import { saveSettings, useSettings } from "../../lib/settings";
import { Field, Range, Segments, Toggle } from "../../ui/controls";
import { useFeedback } from "../../ui/overlays";
import { WhoReads } from "../voice/VoiceCast";
import { VoicePicker } from "../voice/VoicePicker";
import { ModelPicker } from "./ModelPicker";

/** The model that reads stories aloud, its usual voice, and what it reads. */
export function ReaderSettings() {
  const settings = useSettings();
  const { attempt } = useFeedback();
  const { data: about } = useQuery("speech.about", undefined, ["settings", "models"]);
  const [speed, setSpeed] = useState<number>();
  if (!settings) return null;
  const save = (changes: Parameters<typeof saveSettings>[0]) =>
    void attempt(() => saveSettings(changes));
  const range = about?.speed;
  const shown = speed ?? settings.speechSpeed;
  return (
    <>
      <Field
        label="Reading aloud"
        help="Reads messages to you. OpenRouter, NanoGPT, Google and ElevenLabs have voices."
      >
        {(id) => (
          <ModelPicker
            id={id}
            value={settings.speechModel}
            emptyLabel="Don't read aloud"
            ability="speech"
            onChange={(speechModel) => save({ speechModel })}
          />
        )}
      </Field>
      {settings.speechModel && about && (
        <>
          <Field label="Usual voice" help="Characters and stories can have a voice of their own.">
            {(id) => (
              <VoicePicker
                id={id}
                value={settings.speechVoices[about.voiceSet] ?? null}
                emptyLabel="The first voice"
                onChange={(voice) => {
                  const { [about.voiceSet]: _, ...rest } = settings.speechVoices;
                  save({ speechVoices: voice ? { ...rest, [about.voiceSet]: voice } : rest });
                }}
              />
            )}
          </Field>
          {about.canPerform && (
            <Field
              label="How it reads"
              help={
                settings.readingStyle === "simple"
                  ? "One voice reads the message as it is."
                  : about.cast > 1
                    ? `A helper turns each finished message into a script. Up to ${about.cast} voices play the narrator and the characters, with feeling. It starts a little later and costs more.`
                    : "A helper turns each finished message into a script, and the narrator acts every part with feeling. It starts a little later and costs more."
              }
            >
              {() => (
                <Segments
                  label="How it reads"
                  value={settings.readingStyle}
                  onChange={(style) => save({ readingStyle: style as "simple" | "performed" })}
                  options={[
                    { value: "simple", label: "Simple" },
                    { value: "performed", label: "Performed" },
                  ]}
                />
              )}
            </Field>
          )}
          {!(about.canPerform && settings.readingStyle === "performed" && about.cast > 1) && (
            <WhoReads
              help={
                about.cast > 1
                  ? "One voice reads each message: the voice of the character who wrote it, or always the narrator's."
                  : "This model has one voice at a time. It can be the voice of the character who wrote the message, or always the narrator's."
              }
            />
          )}
          {about.canPerform && settings.readingStyle === "performed" && (
            <Field label="Writing the script" help="Decides who speaks, and how.">
              {(id) => (
                <ModelPicker
                  id={id}
                  value={settings.scriptModel}
                  emptyLabel="Use the helper model"
                  onChange={(scriptModel) => save({ scriptModel })}
                />
              )}
            </Field>
          )}
          {range && (
            <Field label={`Speed: ${shown.toFixed(2)}×`}>
              {() => (
                <Range
                  label="Speed"
                  min={range.min}
                  max={range.max}
                  step={0.05}
                  value={Math.min(range.max, Math.max(range.min, shown))}
                  onChange={setSpeed}
                  onDone={(speechSpeed) => {
                    setSpeed(undefined);
                    save({ speechSpeed });
                  }}
                />
              )}
            </Field>
          )}
          <Toggle
            label="Read only what is said"
            help="Leaves out the narration."
            checked={settings.readOnlyDialogue}
            onChange={(readOnlyDialogue) => save({ readOnlyDialogue })}
          />
          <Toggle
            label="Read new replies by itself"
            help={
              about.canPerform && settings.readingStyle === "performed"
                ? "Starts when the reply is finished. Every reply then costs more."
                : "Starts while the reply is still being written. Every reply then costs a little more."
            }
            checked={settings.readReplies}
            onChange={(readReplies) => save({ readReplies })}
          />
        </>
      )}
    </>
  );
}
