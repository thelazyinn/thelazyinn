import { joinLooks, splitLooks } from "@thelazyinn/core";
import { type ReactNode, useState } from "react";
import { Field, TextArea } from "../../ui/controls";
import { MAX_LOOKS } from "../library/logic";
import { DraftLooks } from "./PortraitTools";

const MAX_OUTFIT = 500;

/** Someone's looks in two parts: what stays the same, and what they usually wear. */
export function LooksFields({
  name,
  description,
  looks,
  onChange,
  tools,
}: {
  name: string;
  description: string;
  looks: string;
  onChange: (looks: string) => void;
  /** More buttons under the fields. */
  tools?: ReactNode;
}) {
  // Kept as typed, because joining and splitting trims the space somebody has just typed.
  const [typed, setTyped] = useState({ looks, ...splitLooks(looks) });
  const { features, outfit } = typed.looks === looks ? typed : splitLooks(looks);
  const change = (parts: { features: string; outfit: string }) => {
    const next = joinLooks(parts);
    setTyped({ looks: next, ...parts });
    onChange(next);
  };
  return (
    <div className="flex flex-col gap-4">
      <Field
        label="Looks"
        help="What stays the same, for pictures: age, build, face, hair, eyes. Optional."
      >
        {(id) => (
          <TextArea
            id={id}
            rows={3}
            value={features}
            maxLength={MAX_LOOKS - MAX_OUTFIT - 20}
            onChange={(event) => change({ features: event.target.value, outfit })}
          />
        )}
      </Field>
      <Field label="Usually wears" help="Used until the story says they wear something else.">
        {(id) => (
          <TextArea
            id={id}
            rows={2}
            value={outfit}
            maxLength={MAX_OUTFIT}
            onChange={(event) => change({ features, outfit: event.target.value })}
          />
        )}
      </Field>
      <div className="flex flex-wrap justify-end gap-1">
        {tools}
        <DraftLooks name={name} description={description} onDrafted={onChange} />
      </div>
    </div>
  );
}
