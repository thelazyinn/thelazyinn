import type { WaveLook } from "@thelazyinn/core";
import { saveSettings, useSettings } from "../../lib/settings";
import { Choice, Field, Segments } from "../../ui/controls";
import { Loading, Section } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import { Tip } from "../tour/Tip";
import { LANGUAGES } from "../voice/languages";
import { TalkSettings } from "../voice/TalkSettings";
import { pretendVoice, VoiceGlow, VoiceWave } from "../voice/VoiceWave";
import { DictationSettings } from "./DictationSettings";
import { LookCard } from "./LookCard";
import { ReaderSettings } from "./ReaderSettings";

const WAVES: { id: WaveLook; name: string; hint: string }[] = [
  { id: "ribbons", name: "Ribbons", hint: "Soft bands that fold over each other" },
  { id: "glow", name: "Glow", hint: "Light that rises from the bottom edge" },
  { id: "silk", name: "Silk", hint: "Sheets that slide over each other" },
  { id: "prism", name: "Prism", hint: "Colors that turn bright where they cross" },
];

/** Everything the app says out loud and everything it listens to. */
export function VoiceSection() {
  const settings = useSettings();
  const { attempt } = useFeedback();
  if (!settings) return <Loading />;
  const chosenWave = WAVES.find(({ id }) => id === settings.waveLook)?.id ?? "ribbons";
  const set = (changes: Parameters<typeof saveSettings>[0]) => attempt(() => saveSettings(changes));
  return (
    <>
      <Tip id="voice" isUsed={settings.speechModel !== null} />
      <Section
        title="Reading aloud"
        guide="reading-aloud"
        help="Who speaks with which voice is up to each story, in its details."
      >
        {(settings.speechModel || settings.dictationModel) && <LanguageField />}
        <ReaderSettings />
      </Section>
      <Section title="Dictation" guide="dictation">
        <DictationSettings />
      </Section>
      <Section
        title="Voice mode"
        guide="voice-mode"
        help="Talk with the people of a story out loud. Open it with the wave button in the message box."
      >
        <TalkSettings />
      </Section>
      <Section
        title="How it looks"
        variant="plain"
        help="What moves while the app reads to you or writes down what you say."
      >
        <div className="grid grid-cols-2 gap-2.5">
          {WAVES.map((option) => (
            <LookCard
              key={option.id}
              name={option.name}
              hint={option.hint}
              isChosen={chosenWave === option.id}
              onChoose={() => void set({ waveLook: option.id })}
            >
              {option.id === "glow" ? (
                <span className="relative isolate block h-10 w-full rounded-part border border-hairline bg-card">
                  <VoiceGlow look="glow" mode="live" read={pretendVoice} />
                </span>
              ) : (
                <VoiceWave
                  look={option.id}
                  mode="live"
                  read={pretendVoice}
                  className="h-10 w-full"
                />
              )}
            </LookCard>
          ))}
        </div>
        <Field
          label="Controls while it reads"
          help={
            settings.readingControls === "message"
              ? "Along the bottom of the message. Small ones float above the text box when you scroll away."
              : "Always in one place, floating above the text box."
          }
        >
          {() => (
            <Segments
              label="Controls while it reads"
              value={settings.readingControls}
              onChange={(place) => void set({ readingControls: place as "message" | "box" })}
              options={[
                { value: "message", label: "In the message" },
                { value: "box", label: "Above the text box" },
              ]}
            />
          )}
        </Field>
      </Section>
    </>
  );
}

const FIND_OUT = "auto";

function LanguageField() {
  const settings = useSettings();
  const { attempt } = useFeedback();
  return (
    <Field
      label="Language"
      help="What you hear and speak, for reading aloud and for dictation. Voices in this language come first, and the app picks from them."
    >
      {(id) => (
        <Choice
          id={id}
          value={settings?.voiceLanguage ?? FIND_OUT}
          options={[{ value: FIND_OUT, label: "Find out by itself" }, ...LANGUAGES]}
          onChange={(language) =>
            void attempt(() =>
              saveSettings({ voiceLanguage: language === FIND_OUT ? null : language }),
            )
          }
        />
      )}
    </Field>
  );
}
