import { useRef, useState } from "react";
import { go } from "../../lib/nav";
import { saveSettings, useSettings } from "../../lib/settings";
import { SHOW_SYNC } from "../../lib/sync";
import { offerTips } from "../../lib/tips";
import { startTour } from "../../lib/tour";
import { Button } from "../../ui/controls";
import { Sheet, useFeedback } from "../../ui/overlays";

/** Offered once, the first time the app opens on a device. Any answer counts. */
export function Invitation() {
  const settings = useSettings();
  const { attempt } = useFeedback();
  const take = useRef<HTMLButtonElement>(null);
  const [isBusy, setIsBusy] = useState(false);
  const answer = async (next?: () => void) => {
    setIsBusy(true);
    if (await attempt(() => saveSettings({ finishedSetup: true }))) {
      offerTips();
      next?.();
    }
    setIsBusy(false);
  };
  return (
    <Sheet
      isOpen={settings?.finishedSetup === false}
      onClose={() => void answer()}
      title="Welcome to The LazyInn"
      firstFocus={take}
      footer={
        <>
          <Button disabled={isBusy} onClick={() => void answer()}>
            Not now
          </Button>
          <Button
            ref={take}
            look="primary"
            disabled={isBusy}
            onClick={() => void answer(startTour)}
          >
            Take the tour
          </Button>
        </>
      }
    >
      <p className="text-sm text-pretty">
        Would you like a short tour? It takes you through the app and shows you where to connect an
        AI, choose your models and start a story.
      </p>
      <p className="mt-2 text-sm text-muted text-pretty">
        You can also take it later, from Settings, About.
      </p>
      {SHOW_SYNC && (
        <Button
          look="quiet"
          size="sm"
          className="mt-3 -ml-3"
          disabled={isBusy}
          onClick={() => void answer(() => go("settings", "sync"))}
        >
          Already using it on another device?
        </Button>
      )}
    </Sheet>
  );
}
