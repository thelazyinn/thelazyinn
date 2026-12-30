import { speaksLanguage, type Voice, type VoiceOwner } from "@thelazyinn/core";
import { Check, ChevronDown, Play, Search, Square } from "lucide-react";
import { useEffect, useState } from "react";
import { ask, useQuery } from "../../lib/engine";
import { useSettings } from "../../lib/settings";
import { Button, Choice, cx, Field, IconButton, Segments, TextInput } from "../../ui/controls";
import { ErrorState, Loading } from "../../ui/layout";
import { Sheet, useFeedback } from "../../ui/overlays";
import { describeVoice, languagesOf } from "./languages";
import { isTrying, onReadingProblem, player, tryVoice, useReading } from "./player";

const matches = (voice: Voice, query: string) =>
  query
    .toLowerCase()
    .split(/\s+/)
    .every((word) =>
      `${voice.id} ${voice.name} ${describeVoice(voice)}`.toLowerCase().includes(word),
    );

const ANY = "any";

/** Chooses one of the voices of the model that reads aloud. */
export function VoicePicker({
  id,
  value,
  stand,
  standNote,
  language,
  isTalk = false,
  emptyLabel,
  onChange,
}: {
  id?: string;
  value: string | null;
  /** The voice used while none is chosen, and why it is that one. */
  stand?: string | null;
  standNote?: string;
  /** Shows voices in this language first. Left out, the usual one counts. */
  language?: string | null;
  /** Picks for voice mode, which can have a model of its own. */
  isTalk?: boolean;
  emptyLabel: string;
  onChange: (voice: string | null) => void;
}) {
  const [isOpen, setOpen] = useState(false);
  const { data: voices } = useQuery("speech.voices", { isTalk }, ["settings", "models"]);
  const used = value ?? stand;
  const name = voices?.find((voice) => voice.id === used)?.name ?? used;
  return (
    <>
      <button
        id={id}
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-h-11 w-full items-center gap-2 rounded-control border border-line-soft bg-bg px-3 text-left text-base pointer-fine:min-h-8 pointer-fine:text-label touch:min-h-12 touch:border-transparent touch:bg-fill"
      >
        <span className={cx("min-w-0 flex-1 truncate", !name && "text-muted")}>
          {name || emptyLabel}
          {name && !value && standNote && <span className="text-muted"> · {standNote}</span>}
        </span>
        <ChevronDown className="size-4 shrink-0 text-muted" aria-hidden />
      </button>
      <VoiceSheet
        isOpen={isOpen}
        value={value}
        emptyLabel={emptyLabel}
        language={language}
        isTalk={isTalk}
        onClose={() => setOpen(false)}
        onPick={(voice) => {
          setOpen(false);
          onChange(voice);
        }}
      />
    </>
  );
}

function VoiceSheet({
  isOpen,
  value,
  emptyLabel,
  language: wanted,
  isTalk,
  onPick,
  onClose,
}: {
  isOpen: boolean;
  value: string | null;
  emptyLabel: string;
  language?: string | null;
  isTalk: boolean;
  onPick: (voice: string | null) => void;
  onClose: () => void;
}) {
  const {
    data: voices,
    error,
    reload,
  } = useQuery("speech.voices", isOpen ? { isTalk } : null, ["settings", "models"]);
  const { showError } = useFeedback();
  const reading = useReading();
  const inSettings = useSettings()?.voiceLanguage ?? null;
  const usual = wanted === undefined ? inSettings : wanted;
  const [query, setQuery] = useState("");
  const [chosenLanguage, setLanguage] = useState<string>();
  const [gender, setGender] = useState("any");
  useEffect(() => {
    if (!isOpen) return;
    const off = onReadingProblem(showError);
    return () => {
      off();
      player.stop();
    };
  }, [isOpen, showError]);
  const typed = query.trim();
  const languages = languagesOf(voices ?? []);
  const language =
    chosenLanguage ?? (languages.some(({ value }) => value === usual) ? (usual ?? ANY) : ANY);
  const hasGenders =
    voices?.some((voice) => voice.gender === "female") &&
    voices.some((voice) => voice.gender === "male");
  const shown = voices?.filter(
    (voice) =>
      matches(voice, typed) &&
      speaksLanguage(voice, language === ANY ? null : language) &&
      (gender === "any" || voice.gender === gender),
  );
  return (
    <Sheet isOpen={isOpen} onClose={onClose} title="Choose a voice" isWide>
      {error ? (
        <ErrorState error={error} onRetry={() => void reload()} />
      ) : !shown ? (
        <Loading />
      ) : (
        <div className="flex flex-col gap-3">
          <Button
            look="quiet"
            className="justify-start"
            onClick={() => onPick(null)}
            aria-current={value === null ? "true" : undefined}
          >
            {value === null && <Check className="size-4 text-primary" aria-hidden />}
            {emptyLabel}
          </Button>
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted touch:left-4 touch:size-4.5"
              aria-hidden
            />
            <TextInput
              type="search"
              aria-label="Search voices"
              placeholder={voices?.length ? "Search voices" : "Type the name of a voice"}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="pl-9 touch:pl-11"
            />
          </div>
          {(languages.length > 1 || hasGenders) && (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              {languages.length > 1 && (
                <div className="min-w-0 flex-1">
                  <Choice
                    label="Language"
                    value={language}
                    options={[{ value: ANY, label: "Every language" }, ...languages]}
                    onChange={setLanguage}
                  />
                </div>
              )}
              {hasGenders && (
                <Segments
                  label="Kind of voice"
                  value={gender}
                  onChange={setGender}
                  options={[
                    { value: "any", label: "All" },
                    { value: "female", label: "Female" },
                    { value: "male", label: "Male" },
                  ]}
                />
              )}
            </div>
          )}
          <p className="text-label leading-normal text-muted">
            Listening to a voice costs a little.
          </p>
          <ul className="flex flex-col gap-1">
            {shown.map((voice) => (
              <VoiceRow
                key={voice.id}
                voice={voice}
                isChosen={voice.id === value}
                isPlaying={isTrying(reading, voice.id)}
                isLoading={isTrying(reading, voice.id) && reading?.phase === "loading"}
                onTry={() => tryVoice(voice.id, isTalk)}
                onPick={() => onPick(voice.id)}
              />
            ))}
            {shown.length === 0 && !typed && (
              <li className="px-2 py-3 text-label text-muted">No voice fits. Show more above.</li>
            )}
            {typed && !shown.some(({ id }) => id === typed) && (
              <VoiceRow
                voice={{ id: typed, name: `Use "${typed}"`, about: "Not in the list" }}
                isChosen={false}
                isPlaying={isTrying(reading, typed)}
                isLoading={isTrying(reading, typed) && reading?.phase === "loading"}
                onTry={() => tryVoice(typed, isTalk)}
                onPick={() => onPick(typed)}
              />
            )}
          </ul>
        </div>
      )}
    </Sheet>
  );
}

function VoiceRow({
  voice,
  isChosen,
  isPlaying,
  isLoading,
  onTry,
  onPick,
}: {
  voice: Voice;
  isChosen: boolean;
  isPlaying: boolean;
  isLoading: boolean;
  onTry: () => void;
  onPick: () => void;
}) {
  const about = describeVoice(voice);
  return (
    <li
      className={cx(
        "flex items-center gap-2 rounded-control pl-2 hover:bg-accent",
        isChosen && "bg-primary/12",
      )}
    >
      <IconButton
        label={isPlaying ? "Stop" : `Listen to ${voice.name}`}
        size="sm"
        className={cx(
          "bg-primary/14 text-primary hover:bg-primary/22 hover:text-primary",
          isLoading && "motion-safe:animate-pulse",
        )}
        onClick={() => (isPlaying ? player.stop() : onTry())}
      >
        {isPlaying ? <Square className="fill-current" /> : <Play className="fill-current" />}
      </IconButton>
      <button
        type="button"
        onClick={onPick}
        aria-current={isChosen ? "true" : undefined}
        className="flex min-h-11 min-w-0 flex-1 items-center gap-2 py-2 pr-3 text-left"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{voice.name}</span>
          {about && <span className="block truncate text-xs text-muted">{about}</span>}
        </span>
        {isChosen && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
      </button>
    </li>
  );
}

/** The voice of a story, a character or a persona. Hidden until something can read aloud. */
export function VoiceField({
  owner,
  label,
  help,
  emptyLabel,
}: {
  owner: VoiceOwner;
  label: string;
  help: string;
  emptyLabel: string;
}) {
  const settings = useSettings();
  const { attempt } = useFeedback();
  const hasReader = settings?.speechModel != null;
  const { data: voice } = useQuery("speech.voiceOf", hasReader ? owner : null, [
    "voices",
    "settings",
  ]);
  if (!hasReader) return null;
  return (
    <Field label={label} help={help}>
      {(id) => (
        <VoicePicker
          id={id}
          value={voice ?? null}
          emptyLabel={emptyLabel}
          onChange={(next) => void attempt(() => ask("speech.setVoice", { owner, voice: next }))}
        />
      )}
    </Field>
  );
}
