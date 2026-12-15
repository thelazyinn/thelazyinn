import { Download, HardDrive, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { platform } from "../../lib/engine";
import { saveSettings, useSettings } from "../../lib/settings";
import { Button, Toggle } from "../../ui/controls";
import { Loading, Section } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import { formatBytes } from "./backupText";
import { openPage } from "./services";

type InstallPrompt = Event & { prompt: () => Promise<void> };

export function AppSection() {
  const settings = useSettings();
  const { attempt, confirm, toast } = useFeedback();
  if (!settings) return <Loading />;
  const set = (changes: Parameters<typeof saveSettings>[0]) =>
    void attempt(() => saveSettings(changes));

  const toggleMature = (on: boolean) =>
    void attempt(async () => {
      if (on) {
        const confirmed = await confirm({
          title: "Confirm you are 18 or older",
          text: "Turning on mature content shows character cards tagged NSFW or 18+ in your Library. Confirm you are 18 or older to continue.",
          yes: "I am 18 or older",
        });
        if (!confirmed) return;
      }
      await saveSettings({ showMatureContent: on });
    });

  const toggleNotices = (on: boolean) =>
    void attempt(async () => {
      if (on) {
        const answer = await platform.notifications({ ask: true });
        if (answer !== "granted") {
          toast(
            answer === "unsupported"
              ? "This device can't show notifications."
              : "Notifications are blocked. Allow them in your device or browser settings, then try again.",
          );
          return;
        }
      }
      await saveSettings({ notifyReplies: on });
    });

  return (
    <>
      <Section title="Content">
        <Toggle
          label="Show mature (NSFW) cards"
          help="Off by default. Hides character cards tagged NSFW or 18+ until you turn this on."
          checked={settings.showMatureContent}
          onChange={toggleMature}
        />
      </Section>
      <Section title="Notifications">
        <Toggle
          label="Tell me when a reply is ready"
          help="Only when the inn is in the background. The notice names the story, never what was written."
          checked={settings.notifyReplies}
          onChange={toggleNotices}
        />
      </Section>
      {platform.desktop && (
        <Section title="This computer">
          <Toggle
            label="Keep running in the tray"
            help="Closing the window keeps replies arriving. Quit from the tray icon."
            checked={settings.closeToTray}
            onChange={(on) =>
              void attempt(async () => {
                await platform.desktop?.setCloseToTray(on);
                await saveSettings({ closeToTray: on });
              })
            }
          />
          <Toggle
            label="Check for updates when the inn opens"
            checked={settings.checkUpdates}
            onChange={(on) => set({ checkUpdates: on })}
          />
          <UpdateCheck />
        </Section>
      )}
      {platform.target === "web" && <InstallHint />}
      <Space />
    </>
  );
}

function UpdateCheck() {
  const { attempt } = useFeedback();
  const [isBusy, setIsBusy] = useState(false);
  const [found, setFound] = useState<{ version: string; url: string } | null>();
  const check = async () => {
    setIsBusy(true);
    await attempt(async () => setFound(await platform.desktop?.checkForUpdate()));
    setIsBusy(false);
  };
  return (
    <div className="flex flex-col gap-2">
      <Button className="self-start" isBusy={isBusy} onClick={() => void check()}>
        <RefreshCw className="size-4" aria-hidden />
        Check for updates
      </Button>
      {found === null && (
        <p role="status" className="text-sm text-muted">
          You have the newest version.
        </p>
      )}
      {found && (
        <p role="status" className="text-sm">
          Version {found.version} is ready.{" "}
          <button
            type="button"
            onClick={() => openPage(found.url)}
            className="text-primary underline"
          >
            See what's new and download it
          </button>
        </p>
      )}
    </div>
  );
}

function InstallHint() {
  const [prompt, setPrompt] = useState<InstallPrompt>();
  const { attempt } = useFeedback();
  useEffect(() => {
    const listen = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallPrompt);
    };
    window.addEventListener("beforeinstallprompt", listen);
    return () => window.removeEventListener("beforeinstallprompt", listen);
  }, []);
  if (window.matchMedia("(display-mode: standalone)").matches) return null;
  return (
    <Section title="Install as an app">
      <p className="text-sm text-muted">
        Installing gives the inn its own window and lets it open without a connection to the
        internet. Your stories stay on this device either way.
      </p>
      {prompt ? (
        <Button className="self-start" onClick={() => void attempt(() => prompt.prompt())}>
          <Download className="size-4" aria-hidden />
          Install
        </Button>
      ) : (
        <p className="text-sm">Look for Install or Add to Home Screen in your browser's menu.</p>
      )}
    </Section>
  );
}

function Space() {
  const [free, setFree] = useState<number | null | undefined>();
  useEffect(() => {
    let wanted = true;
    platform.freeSpace().then(
      (bytes) => wanted && setFree(bytes ?? null),
      () => wanted && setFree(null),
    );
    return () => {
      wanted = false;
    };
  }, []);
  return (
    <Section title="Space">
      <p className="flex items-center gap-2 text-sm">
        <HardDrive className="size-4 shrink-0 text-muted" aria-hidden />
        {free === undefined
          ? "Checking…"
          : free === null
            ? "This device doesn't say how much space is left."
            : `${formatBytes(free)} left on this device.`}
      </p>
    </Section>
  );
}
