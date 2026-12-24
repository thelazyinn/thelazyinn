import {
  type DeviceSettings,
  type Settings,
  type SharedSettings,
  SOUND_SECTIONS,
  SOUNDS_TASK,
  type SoundLevel,
  type SoundSection,
} from "@thelazyinn/core";
import { Download, Trash2 } from "lucide-react";
import { useState } from "react";
import { ask, useEngineEvent, useQuery } from "../../lib/engine";
import { saveSettings, useSettings } from "../../lib/settings";
import { Button, Chip, Choice, Field, Toggle } from "../../ui/controls";
import { Sheet, useFeedback } from "../../ui/overlays";
import { DecisionNotice } from "../settings/DecisionNotice";
import { OwnChoice, type Story, useOwn } from "../story/OwnChoices";

const LEVELS = [
  { value: "off", label: "Off" },
  { value: "soft", label: "Soft" },
  { value: "normal", label: "Normal" },
  { value: "loud", label: "Loud" },
] as const satisfies readonly { value: SoundLevel; label: string }[];

const SECTIONS: Record<SoundSection, { label: string; about: string }> = {
  home: { label: "Home", about: "kitchens, doors, clocks, pets" },
  modern: { label: "Modern world", about: "traffic, phones, offices, machines" },
  old: { label: "Old times and adventure", about: "horses, swords, ships, fire" },
  dark: { label: "Dark and strange", about: "storms, weapons, eerie sounds" },
};

const NEEDS = "Sounds need a decision model, which picks the ones that fit the story.";

const megabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1_000_000))} MB`;

function SectionChips({
  chosen,
  offered = SOUND_SECTIONS,
  onChange,
}: {
  chosen: readonly SoundSection[];
  offered?: readonly SoundSection[];
  onChange: (sections: SoundSection[]) => void;
}) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-[13px] font-medium text-text">Kinds of sounds</legend>
      <div className="flex flex-wrap gap-1.5">
        {offered.map((id) => {
          const isOn = chosen.includes(id);
          return (
            <Chip
              key={id}
              isOn={isOn}
              aria-pressed={isOn}
              title={SECTIONS[id].about}
              onClick={() =>
                onChange(
                  SOUND_SECTIONS.filter((one) => (one === id ? !isOn : chosen.includes(one))),
                )
              }
            >
              {SECTIONS[id].label}
            </Chip>
          );
        })}
      </div>
    </fieldset>
  );
}

/** The sounds' part of the settings for voice mode. */
export function SoundSettings() {
  const settings = useSettings();
  const { attempt } = useFeedback();
  const [isAsking, setAsking] = useState(false);
  if (!settings) return null;
  const save = (changes: Partial<SharedSettings & DeviceSettings>) =>
    attempt(() => saveSettings(changes));
  const canPick = settings.decisionModel !== null;
  const isOn = settings.talkSoundscape && canPick;
  return (
    <>
      <Toggle
        label="Background sounds and effects"
        help="Rain on the roof, a fire, a door that slams: you hear where the story is and what happens in it. A story can have its own choice."
        disabled={!canPick}
        checked={isOn}
        onChange={(talkSoundscape) => {
          void save({ talkSoundscape });
          if (talkSoundscape && settings.soundsKept === "ask") setAsking(true);
        }}
      />
      <DecisionNotice>{NEEDS}</DecisionNotice>
      {isOn && (
        <>
          <Levels settings={settings} onChange={(changes) => void save(changes)} />
          <SectionChips
            chosen={settings.soundSections}
            onChange={(soundSections) => void save({ soundSections })}
          />
          <p className="-mt-1 text-[13px] leading-snug text-muted">
            Each story gets the kinds that fit it, and you can change them there. Basic sounds such
            as weather, steps and doors are always there.
          </p>
          <KeptSounds settings={settings} />
        </>
      )}
      <AskToKeep
        sections={settings.soundSections}
        isOpen={isAsking}
        onClose={() => setAsking(false)}
      />
    </>
  );
}

function Levels({
  settings,
  onChange,
}: {
  settings: Settings;
  onChange: (changes: Partial<Pick<Settings, "backgroundLevel" | "effectLevel">>) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-3">
      {(
        [
          ["backgroundLevel", "Background"],
          ["effectLevel", "Effects"],
        ] as const
      ).map(([name, label]) => (
        <Field key={name} label={label}>
          {(id) => (
            <Choice
              id={id}
              value={settings[name]}
              options={[...LEVELS]}
              onChange={(level) => onChange({ [name]: level as SoundLevel })}
            />
          )}
        </Field>
      ))}
    </div>
  );
}

function useDownload(sections: SoundSection[]) {
  const { attempt } = useFeedback();
  return () =>
    void attempt(async () => {
      await saveSettings({ soundsKept: "all" });
      // A download the browser may throw away again would be for nothing.
      await navigator.storage?.persist?.().catch(() => false);
      await ask("sounds.download", { sections });
    });
}

function AskToKeep({
  sections,
  isOpen,
  onClose,
}: {
  sections: SoundSection[];
  isOpen: boolean;
  onClose: () => void;
}) {
  const { attempt } = useFeedback();
  const { data } = useQuery("sounds.about", isOpen ? { sections } : null, ["sounds"]);
  const download = useDownload(sections);
  return (
    <Sheet
      isOpen={isOpen}
      onClose={onClose}
      title="Get the sounds"
      description="They come from the internet once and then stay on this device."
      footer={
        <>
          <Button
            onClick={() => {
              void attempt(() => saveSettings({ soundsKept: "asYouPlay" }));
              onClose();
            }}
          >
            Download as I play
          </Button>
          <Button
            look="primary"
            onClick={() => {
              download();
              onClose();
            }}
          >
            Download all{data ? ` (${megabytes(data.size)})` : ""}
          </Button>
        </>
      }
    >
      <p className="text-sm leading-relaxed text-muted text-pretty">
        With all of them here, every sound starts at once and works offline too. Otherwise each one
        is downloaded the first time a story needs it, and an effect that comes too late is left
        out.
      </p>
    </Sheet>
  );
}

/** What is on this device, and how to get or remove it. */
function KeptSounds({ settings }: { settings: Settings }) {
  const { attempt } = useFeedback();
  const sections = settings.soundSections;
  const { data: about } = useQuery("sounds.about", { sections }, ["sounds"]);
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  useEngineEvent("progress", ({ taskId, done, total }) => {
    if (taskId === SOUNDS_TASK) setProgress({ done, total });
  });
  const download = useDownload(sections);
  if (!about) return null;
  const { isDownloading, isWhole, size, kept } = about;
  const share = progress && progress.total > 0 ? progress.done / progress.total : 0;
  return (
    <div className="flex flex-col gap-2">
      <p role="status" className="text-[13px] leading-snug text-muted tabular-nums">
        {isDownloading
          ? `Downloading, ${Math.round(share * 100)}%`
          : isWhole
            ? `All sounds are on this device (${megabytes(kept)}), so they work offline.`
            : kept > 0
              ? `${megabytes(kept)} of sounds are on this device. The rest comes from the internet when a story needs it.`
              : "No sounds are on this device yet. They come from the internet when a story needs them."}
      </p>
      {isDownloading && (
        <div className="h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-surface">
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-150"
            style={{ width: `${Math.max(3, share * 100)}%` }}
          />
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {isDownloading ? (
          <Button
            size="sm"
            onClick={() =>
              void attempt(async () => {
                await saveSettings({ soundsKept: "asYouPlay" });
                await ask("sounds.stop");
              })
            }
          >
            Stop
          </Button>
        ) : (
          !isWhole && (
            <Button size="sm" onClick={download}>
              <Download aria-hidden />
              Download all ({megabytes(size)})
            </Button>
          )
        )}
        {!isDownloading && kept > 0 && (
          <Button
            size="sm"
            look="quiet"
            onClick={() =>
              void attempt(async () => {
                await saveSettings({ soundsKept: "asYouPlay" });
                await ask("sounds.remove");
              })
            }
          >
            <Trash2 aria-hidden />
            Remove downloaded sounds
          </Button>
        )}
      </div>
    </div>
  );
}

/** How one story sounds. */
export function StorySounds(story: Story) {
  const settings = useSettings();
  const save = useOwn(story);
  if (!settings) return null;
  if (!settings.decisionModel) return <DecisionNotice>{NEEDS}</DecisionNotice>;
  const { own } = story.meta;
  return (
    <>
      <OwnChoice
        {...story}
        name="talkSoundscape"
        label="Background sounds and effects"
        options={[
          { value: true, label: "On" },
          { value: false, label: "Off" },
        ]}
      />
      {(own.talkSoundscape ?? settings.talkSoundscape) && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <OwnChoice {...story} name="backgroundLevel" label="Background" options={LEVELS} />
            <OwnChoice {...story} name="effectLevel" label="Effects" options={LEVELS} />
          </div>
          {settings.soundSections.length > 0 && (
            <SectionChips
              offered={settings.soundSections}
              chosen={own.soundSections ?? settings.soundSections}
              onChange={(soundSections) => save({ soundSections })}
            />
          )}
        </>
      )}
    </>
  );
}
