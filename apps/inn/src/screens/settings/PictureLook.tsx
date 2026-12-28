import type { PictureRate } from "@thelazyinn/core";
import { useState } from "react";
import { saveSettings, useSettings } from "../../lib/settings";
import { Field, Segments, TextInput } from "../../ui/controls";
import { useFeedback } from "../../ui/overlays";
import { SIZES } from "../pictures/logic";
import { DecisionNotice } from "./DecisionNotice";

const RATES: readonly { value: PictureRate; label: string }[] = [
  { value: "rarely", label: "Rarely" },
  { value: "sometimes", label: "Sometimes" },
  { value: "often", label: "Often" },
];

/** How pictures look, and how often the AI adds one by itself. */
export function PictureLook() {
  const settings = useSettings();
  const { attempt } = useFeedback();
  if (!settings) return null;
  return (
    <>
      <Field label="Usual shape">
        {() => (
          <Segments
            label="Usual shape"
            value={settings.pictureSize}
            options={SIZES}
            onChange={(size) =>
              void attempt(() =>
                saveSettings({ pictureSize: size as (typeof settings)["pictureSize"] }),
              )
            }
          />
        )}
      </Field>
      <StyleField />
      <Field
        label="How often the AI adds one"
        help="In stories where you turned on AI may make pictures. After a reply, a small model decides whether the moment deserves one."
      >
        {() => (
          <Segments
            label="How often the AI adds one"
            value={settings.aiPictureRate}
            options={RATES}
            onChange={(rate) =>
              void attempt(() => saveSettings({ aiPictureRate: rate as PictureRate }))
            }
          />
        )}
      </Field>
      <DecisionNotice>
        A decision model finds the right moments best. Until you choose one, a slower model does it.
      </DecisionNotice>
    </>
  );
}

function StyleField() {
  const settings = useSettings();
  const { attempt } = useFeedback();
  const [text, setText] = useState(settings?.pictureStyle ?? "");
  return (
    <Field label="Style" help="Added to every picture, for example soft watercolour, storybook.">
      {(id) => (
        <TextInput
          id={id}
          value={text}
          placeholder="e.g. soft watercolour, storybook"
          onChange={(event) => setText(event.target.value)}
          onBlur={() => {
            if (text !== settings?.pictureStyle) {
              void attempt(() => saveSettings({ pictureStyle: text.trim() }));
            }
          }}
        />
      )}
    </Field>
  );
}
