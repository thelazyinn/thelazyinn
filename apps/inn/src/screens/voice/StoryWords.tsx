import { ask, useQuery } from "../../lib/engine";
import { useSettings } from "../../lib/settings";
import { Field } from "../../ui/controls";
import { useFeedback } from "../../ui/overlays";
import { ChipInput } from "../library/ChipInput";

/** The unusual words of a story that dictation listens for. */
export function StoryWords({ chatId }: { chatId: string }) {
  const settings = useSettings();
  const { attempt } = useFeedback();
  const isOn = settings?.dictationModel != null && settings.dictationWords;
  const { data: about } = useQuery("dictation.about", undefined, ["settings", "models"]);
  const { data: words } = useQuery("dictation.words", isOn ? { chatId } : null, ["voices"]);
  if (!isOn || !words || !about?.words) return null;
  return (
    <Field
      label="Words for dictation"
      help="Names, places and made-up words from this story, so they are spelled right when you speak. The helper adds new ones as the story goes. Remove what is wrong, or add your own."
    >
      {(id) => (
        <ChipInput
          id={id}
          label="Words for dictation"
          value={words}
          placeholder="Type a word and press Enter"
          onChange={(next) =>
            void attempt(() => ask("dictation.saveWords", { chatId, words: next }))
          }
        />
      )}
    </Field>
  );
}
