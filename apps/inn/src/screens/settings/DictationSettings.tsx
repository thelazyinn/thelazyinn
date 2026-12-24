import { useQuery } from "../../lib/engine";
import { saveSettings, useSettings } from "../../lib/settings";
import { Field, Toggle } from "../../ui/controls";
import { useFeedback } from "../../ui/overlays";
import { ModelPicker } from "./ModelPicker";

/** The model that writes down what the person says. */
export function DictationSettings() {
  const settings = useSettings();
  const { attempt } = useFeedback();
  const { data: about } = useQuery("dictation.about", undefined, ["settings", "models"]);
  if (!settings) return null;
  const save = (changes: Parameters<typeof saveSettings>[0]) =>
    void attempt(() => saveSettings(changes));
  return (
    <>
      <Field
        label="Writing down what you say"
        help="Puts a microphone in the message box. Your voice goes to the service you choose here, and the app keeps no recording."
      >
        {(id) => (
          <ModelPicker
            id={id}
            value={settings.dictationModel}
            emptyLabel="No dictation"
            ability="dictation"
            onChange={(dictationModel) => save({ dictationModel })}
          />
        )}
      </Field>
      {settings.dictationModel && about && about.words === 0 && (
        <p className="text-sm text-muted">
          This model can't be told which names to expect, so it may spell unusual ones wrong. Models
          marked "Learns names" in the list can.
        </p>
      )}
      {settings.dictationModel && about && about.words > 0 && (
        <Toggle
          label="Help it with names and unusual words"
          help={`Sends names, places and made-up words along, so they are spelled right. The helper finds them in your messages and adds new ones as the story goes. Each story's list is in its side panel.${about.wordsCostExtra ? " This service charges about a fifth more for it." : ""}`}
          checked={settings.dictationWords}
          onChange={(dictationWords) => save({ dictationWords })}
        />
      )}
      {settings.dictationModel && about && about.words > 0 && settings.dictationWords && (
        <Field label="Finding the words" help="Reads new messages now and then, only for this.">
          {(id) => (
            <ModelPicker
              id={id}
              value={settings.wordsModel}
              emptyLabel="Use the helper model"
              onChange={(wordsModel) => save({ wordsModel })}
            />
          )}
        </Field>
      )}
    </>
  );
}
