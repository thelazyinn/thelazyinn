import type { Settings, StoryOwn, TalkCue } from "@thelazyinn/core";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { ask, useQuery } from "../../lib/engine";
import { useSettings } from "../../lib/settings";
import type { HeldScene } from "./heldScene";
import type { Scape } from "./scapePlayer";
import type { Talking } from "./talkStore";

/** After this long, the words an effect belongs to have gone by. */
const LATEST = 1_500;

export const hasSounds = (settings: Settings, own: StoryOwn): boolean =>
  settings.decisionModel !== null && { ...settings, ...own }.talkSoundscape;

/** Plays an effect when its words are heard, unless it comes too late. */
export function useCues(scape: Scape, isWanted: () => boolean) {
  return useCallback(
    (cue: TalkCue) => {
      const from = performance.now();
      const isInTime = () => performance.now() - from < LATEST && isWanted();
      cue.effect
        .then((sound) => (sound && isInTime() ? scape.effect(sound, cue, isInTime) : undefined))
        .catch((error: unknown) => console.warn("A sound can't be played", error));
    },
    [scape, isWanted],
  );
}

/** Keeps the background of a story going while the person is in voice mode. */
export function useSoundscape(
  scape: Scape,
  scene: HeldScene,
  chatId: string,
  own: StoryOwn,
  phase: Talking["phase"],
): void {
  const settings = useSettings();
  const isOn = settings !== undefined && hasSounds(settings, own);
  const background = own.backgroundLevel ?? settings?.backgroundLevel ?? "normal";
  const effects = own.effectLevel ?? settings?.effectLevel ?? "normal";
  const isHeard = isOn && background !== "off";
  const sections = `${settings?.soundSections} ${own.soundSections}`;

  const { data } = useQuery("sounds.scene", isHeard ? { chatId } : null, ["sounds"]);
  useEffect(() => {
    if (data) scene.arrive(data);
  }, [scene, data]);
  const now = useSyncExternalStore(scene.subscribe, scene.now);
  const ids = useMemo(() => (isHeard ? now : []), [isHeard, now]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: other sections can mean other sounds
  useEffect(() => {
    if (!isHeard) return;
    ask("sounds.look", { chatId }).catch((error: unknown) =>
      console.warn("The story stays silent", error),
    );
  }, [chatId, isHeard, sections]);
  useEffect(() => scape.setLevels(background, effects), [scape, background, effects]);
  useEffect(() => {
    scape.makeRoom(
      phase === "opening" || phase === "listening"
        ? "microphone"
        : phase === "speaking"
          ? "voice"
          : "open",
    );
    // Also with each new phase, so a background that couldn't be loaded gets another chance.
    if (ids) void scape.setScene(ids);
  }, [scape, phase, ids]);
}
