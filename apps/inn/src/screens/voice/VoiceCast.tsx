import type { StoryCast, VoiceOwner } from "@thelazyinn/core";
import { ask, useQuery } from "../../lib/engine";
import { saveSettings, useSettings } from "../../lib/settings";
import { Button, Field, Segments } from "../../ui/controls";
import { useFeedback } from "../../ui/overlays";
import { VoicePicker } from "./VoicePicker";

const CHANGES = ["voices", "settings", "models", "chats", "characters", "personas"] as const;
export const useVoiceCast = (chatId: string | null) =>
  useQuery("speech.cast", chatId ? { chatId } : null, CHANGES).data ?? null;

/** Whose voice reads a message when there is only one to read it. */
export function WhoReads({ help }: { help: string }) {
  const settings = useSettings();
  const { attempt } = useFeedback();
  if (!settings) return null;
  return (
    <Field label="Who reads" help={help}>
      {() => (
        <Segments
          label="Who reads"
          value={settings.oneVoice}
          onChange={(oneVoice) =>
            void attempt(() => saveSettings({ oneVoice: oneVoice as "character" | "narrator" }))
          }
          options={[
            { value: "character", label: "The character" },
            { value: "narrator", label: "The narrator" },
          ]}
        />
      )}
    </Field>
  );
}

function explain({ isPerformed, most }: StoryCast): string {
  if (!isPerformed) {
    return most > 1
      ? "One voice reads each message. To hear the narrator and the characters together, choose Performed under How it reads."
      : "The model you chose has one voice at a time, so one voice reads each whole message.";
  }
  return most === 2
    ? "This model plays two voices at a time: the narrator, and the character who says the most in that message."
    : `Up to ${most} voices play in each message.`;
}

/** Who sounds like what in this story, with the voices the app picked by itself. */
export function VoiceCast({
  chatId,
  cast,
  language,
  isTalk,
}: {
  chatId: string;
  cast: StoryCast;
  /** The story's own language, when it has one. */
  language?: string | null;
  /** For voice mode, which can have a model with other voices. */
  isTalk?: boolean;
}) {
  const { attempt } = useFeedback();
  const change = (owner: VoiceOwner) => (voice: string | null) =>
    void attempt(() => ask("speech.setVoice", { owner, voice, isTalk }));
  return (
    <div className="flex flex-col gap-4">
      <Field label="Narrator">
        {(id) => (
          <VoicePicker
            id={id}
            value={cast.narrator.isChosen ? cast.narrator.voice : null}
            stand={cast.narrator.voice}
            standNote="your usual voice"
            language={language}
            isTalk={isTalk}
            emptyLabel="Your usual voice"
            onChange={change({ kind: "story", id: chatId })}
          />
        )}
      </Field>
      {cast.people.map((person) => (
        <Field key={person.participantId} label={person.name}>
          {(id) => (
            <VoicePicker
              id={id}
              value={person.isChosen ? person.voice : null}
              stand={person.voice}
              standNote="picked by the app"
              language={language}
              isTalk={isTalk}
              emptyLabel={
                cast.isPerformed && !person.voice
                  ? "Picked when they first speak"
                  : "Let the app pick"
              }
              onChange={change(person.owner)}
            />
          )}
        </Field>
      ))}
      {!isTalk && <p className="text-label leading-normal text-muted">{explain(cast)}</p>}
    </div>
  );
}

/** Says which voices the app has just picked, under the message that is read with them. */
export function VoicesNote({
  chatId,
  cast,
  onChange,
}: {
  chatId: string;
  cast: StoryCast;
  onChange: () => void;
}) {
  const { attempt } = useFeedback();
  const { data: voices } = useQuery("speech.voices", undefined, ["settings", "models"]);
  const nameOf = (id: string) => voices?.find((voice) => voice.id === id)?.name ?? id;
  const shown = [
    { key: "narrator", name: "Narrator", voice: cast.narrator.voice },
    ...cast.people.map(({ participantId, name, voice }) => ({ key: participantId, name, voice })),
  ];
  return (
    <section
      aria-label="The voices of this story"
      className="mx-auto mt-3 w-full max-w-md rounded-panel border border-hairline bg-card p-3.5 font-sans shadow-[var(--shadow-card)]"
    >
      <h3 className="text-label font-semibold">Voices picked for this story</h3>
      <dl className="mt-2 flex flex-wrap gap-1.5">
        {shown.map(
          ({ key, name, voice }) =>
            voice && (
              <div
                key={key}
                className="flex max-w-full gap-1.5 rounded-button bg-accent px-2.5 py-1 text-xs font-medium"
              >
                <dt className="truncate text-muted">{name}</dt>
                <dd className="truncate">{nameOf(voice)}</dd>
              </div>
            ),
        )}
      </dl>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          look="tint"
          onClick={() => void attempt(() => ask("speech.keepCast", { chatId }))}
        >
          Keep
        </Button>
        <Button
          size="sm"
          look="quiet"
          onClick={() => {
            onChange();
            void attempt(() => ask("speech.keepCast", { chatId }));
          }}
        >
          Change
        </Button>
      </div>
    </section>
  );
}
