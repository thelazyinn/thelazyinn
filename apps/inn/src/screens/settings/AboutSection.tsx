import { RefreshCw } from "lucide-react";
import { useState } from "react";
import repository from "../../../../../package.json";
import { platform } from "../../lib/engine";
import { BrandLockup } from "../../ui/brand";
import { Button } from "../../ui/controls";
import { Section } from "../../ui/layout";
import { useFeedback } from "../../ui/overlays";
import { isNewer } from "../discover/registry";
import { openPage } from "./services";

const REPO =
  /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(repository.repository.url)?.[1] ??
  "thelazyinn/thelazyinn";
const LATEST_RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`;
const RELEASES_URL = `https://github.com/${REPO}/releases/latest`;

async function checkLatestRelease(): Promise<{ version: string; url: string } | null> {
  if (platform.desktop) {
    return (await platform.desktop.checkForUpdate()) ?? null;
  }
  const response = await fetch(LATEST_RELEASE_API, {
    headers: { Accept: "application/vnd.github+json" },
  });
  if (!response.ok) {
    throw new Error("Couldn't reach GitHub to check for updates right now.");
  }
  const data = (await response.json()) as {
    tag_name?: string;
    html_url?: string;
  };
  const latest = (data.tag_name ?? "").replace(/^v/, "").trim();
  if (!latest || !isNewer(__APP_VERSION__, latest)) return null;
  return { version: latest, url: data.html_url || RELEASES_URL };
}

export function AboutSection() {
  const { attempt } = useFeedback();
  const [isBusy, setIsBusy] = useState(false);
  const [found, setFound] = useState<{ version: string; url: string } | null>();

  const check = async () => {
    setIsBusy(true);
    await attempt(async () => setFound(await checkLatestRelease()));
    setIsBusy(false);
  };

  return (
    <>
      <Section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <BrandLockup iconSize={28} wordmarkClass="h-4.5" />
          <span className="rounded-full border border-hairline bg-surface px-2.5 py-0.5 font-mono text-xs text-muted tabular-nums">
            v{__APP_VERSION__}
          </span>
        </div>
        <p className="text-[13.5px] leading-relaxed text-muted">
          A warm, local-first sanctuary for roleplay and living stories with AI characters — kept
          privately on your own device.
        </p>
        <dl className="flex flex-col gap-1.5 border-t border-hairline pt-3 text-[13px]">
          <div className="flex justify-between gap-4">
            <dt className="text-muted">Licence</dt>
            <dd className="text-text">GNU AGPL-3.0 or later (open source)</dd>
          </div>
        </dl>
        <div className="flex flex-col gap-2 border-t border-hairline pt-3">
          <Button size="sm" className="self-start" isBusy={isBusy} onClick={() => void check()}>
            <RefreshCw aria-hidden />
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
      </Section>
      <Section title="What leaves this device">
        <p className="text-[13.5px] leading-relaxed">
          Your stories, characters and settings are saved on this device. There is no account and
          nothing is tracked.
        </p>
        <p className="text-[13.5px] leading-relaxed">
          What the AI needs to write a reply is sent to the service you chose: the story so far, the
          characters and notes in it, and your persona. Your key is added by the app itself and
          never shown to addons.
        </p>
        <p className="text-[13px] leading-relaxed text-muted">
          Addons can only reach the websites you approved for them. The app contacts GitHub to look
          for updates only when you ask it to.
        </p>
      </Section>
    </>
  );
}
