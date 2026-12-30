import { useEffect } from "react";
import { ask, engine, platform } from "../../lib/engine";
import { watchNetwork } from "../../lib/network";
import { useSettings } from "../../lib/settings";
import { isSyncOn } from "../../lib/sync";
import { useFeedback } from "../../ui/overlays";

/**
 * Tells the user a reply is ready while the window is hidden. It only ever names the story, never
 * what was written. Safe to mount more than once: only one listener runs.
 */
export function useReplyNotices(): void {
  const isOn = useSettings()?.notifyReplies === true;
  useEffect(() => {
    if (!isOn) return;
    return engine.on("turn", ({ chatId, stage, status }) => {
      if (stage !== "ended" || status !== "complete" || !document.hidden) return;
      ask("chats.open", { id: chatId })
        .then((story) =>
          platform.notify({ title: story.title, body: "Your reply is ready", chatId }),
        )
        .catch((error) => console.warn("Couldn't show a notification", error));
    });
  }, [isOn]);
}

/** Says when the internet is gone and when it is back. */
export function useNetworkNotices(): void {
  const { toast } = useFeedback();
  useEffect(
    () =>
      watchNetwork((isOnline) => {
        if (isOnline) toast(isSyncOn() ? "Back online. Syncing now." : "Back online");
        else {
          toast(
            isSyncOn()
              ? "You’re offline. Changes stay on this device and sync when you’re back."
              : "You’re offline",
          );
        }
      }),
    [toast],
  );
}

let checked = false;

/** Once when the app opens, if the user asked for it. Desktop only. */
export function useStartupUpdateCheck(): void {
  const settings = useSettings();
  const { toast } = useFeedback();
  const wanted = settings?.checkUpdates === true;
  useEffect(() => {
    if (!wanted || checked || !platform.desktop) return;
    checked = true;
    platform.desktop.checkForUpdate().then(
      (found) =>
        found && toast(`Version ${found.version} is ready. Open Settings, About to get it.`),
      (error) => console.warn("Couldn't check for updates", error),
    );
  }, [wanted, toast]);
}
