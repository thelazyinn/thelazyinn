import type { ModelRef, StoredMessage } from "@thelazyinn/core";
import { useState } from "react";
import { ask } from "../../lib/engine";
import { saveSettings, useSettings } from "../../lib/settings";
import { Sheet, useFeedback } from "../../ui/overlays";
import { ConnectionForm } from "../settings/ConnectionForm";
import { ModelSheet } from "../settings/ModelPicker";
import type { StoryMeta } from "./useStory";

export type Fixing = {
  step: "connect" | "model";
  /** The reply that went wrong, which is written again. */
  failed?: StoredMessage;
};

/** Connects an AI or chooses a model without leaving the story, and then gets the reply. */
export function ConnectSheets({
  chatId,
  model,
  cast,
  fixing,
  onChange,
}: {
  chatId: string;
  /** The story's own model. */
  model: ModelRef | null;
  cast: StoryMeta["cast"];
  fixing: Fixing | undefined;
  onChange: (fixing: Fixing | undefined) => void;
}) {
  const { attempt } = useFeedback();
  const settings = useSettings();
  const [connectionId, setConnectionId] = useState<string>();
  const [opens, setOpens] = useState(0);

  // A character with a model of their own goes on using it, whatever the story has.
  const speaker = cast.find((one) => one.id === fixing?.failed?.participantId && one.model);

  const pick = async (next: ModelRef | null) => {
    const failed = fixing?.failed;
    onChange(undefined);
    await attempt(async () => {
      if (speaker) {
        await ask("cast.update", { chatId, id: speaker.id, model: next });
      } else if (next && (model || settings?.mainModel)) {
        await ask("chats.update", { id: chatId, model: next });
      } else if (next) {
        await saveSettings({ mainModel: next });
      } else {
        await ask("chats.update", { id: chatId, model: null });
      }
      if (failed) await ask("turn.regenerate", { chatId, messageId: failed.id });
      else await ask("turn.reply", { chatId });
    });
  };

  return (
    <>
      <Sheet
        isOpen={fixing?.step === "connect"}
        onClose={() => onChange(undefined)}
        title="Connect an AI"
        description="An AI service writes the replies. Your message is kept, and gets its reply when you're done."
        asksFirst
      >
        <ConnectionForm
          onDone={(id) => {
            setConnectionId(id);
            setOpens((count) => count + 1);
            onChange({ ...fixing, step: "model" });
          }}
          canCancel
        />
      </Sheet>
      <ModelSheet
        key={opens}
        isOpen={fixing?.step === "model"}
        value={speaker?.model ?? model}
        connectionId={connectionId}
        emptyLabel={
          speaker ? "Same as the story" : settings?.mainModel ? "Use my main model" : undefined
        }
        ability="text"
        onClose={() => onChange(undefined)}
        onPick={(next) => void pick(next)}
      />
    </>
  );
}
