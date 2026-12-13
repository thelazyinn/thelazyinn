import { useEffect } from "react";
import { ask, engine, platform } from "../../lib/engine";
import { useSettings } from "../../lib/settings";
import { useFeedback } from "../../ui/overlays";

let users = 0;
let isOn = false;
let stop: (() => void) | undefined;

/**
 * Tells the user a reply is ready while the window is hidden. It only ever names the story, never
 * what was written. Safe to mount more than once: only one listener runs.
 */
export function useReplyNotices(): void {
  const settings = useSettings();
  const notifyReplies = settings?.notifyReplies === true;
  useEffect(() => {
    isOn = notifyReplies;
  }, [notifyReplies]);
  useEffect(() => {
    users += 1;
    if (users === 1) {
      stop = engine.on("turn", ({ chatId, stage, status }) => {
        if (!isOn || stage !== "ended" || status !== "complete" || !document.hidden) return;
        ask("chats.open", { id: chatId })
          .then((story) =>
            platform.notify({ title: story.title, body: "Your reply is ready", chatId }),
          )
          .catch((error) => console.warn("Couldn't show a notification", error));
      });
    }
    return () => {
      users -= 1;
      if (users === 0) stop?.();
    };
  }, []);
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
      (found) => found && toast(`Version ${found.version} is ready. Open Settings, App to get it.`),
      (error) => console.warn("Couldn't check for updates", error),
    );
  }, [wanted, toast]);
}
