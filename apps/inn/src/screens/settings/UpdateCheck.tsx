import type { UpdateInfo, UpdateProgress } from "@thelazyinn/platform";
import { Download, RefreshCw, RotateCw } from "lucide-react";
import { useEffect, useState } from "react";
import repository from "../../../../../package.json";
import { platform } from "../../lib/engine";
import { openPage } from "../../lib/guides";
import { Button } from "../../ui/controls";
import { useFeedback } from "../../ui/overlays";
import { isNewer } from "../discover/registry";

const REPO =
  /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(repository.repository.url)?.[1] ??
  "thelazyinn/thelazyinn";
const LATEST_RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`;
const RELEASES_URL = `https://github.com/${REPO}/releases/latest`;

async function checkLatestRelease(): Promise<UpdateInfo | null> {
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
    assets?: { name?: string; browser_download_url?: string }[];
  };
  const latest = (data.tag_name ?? "").replace(/^v/, "").trim();
  if (!latest || !isNewer(__APP_VERSION__, latest)) return null;
  const url = data.html_url || RELEASES_URL;

  if (platform.android) {
    const assets = data.assets ?? [];
    const apk =
      assets.find((a) => a.name === `TheLazyInn-${latest}-android.apk`) ??
      assets.find((a) => a.name?.endsWith(".apk"));
    if (apk?.name && apk.browser_download_url) {
      const sumAsset = assets.find((a) => a.name === "SHA256SUMS.txt");
      return {
        version: latest,
        url,
        mode: "android-apk",
        assetUrl: apk.browser_download_url,
        assetName: apk.name,
        ...(sumAsset?.browser_download_url && { checksumUrl: sumAsset.browser_download_url }),
      };
    }
  }

  return { version: latest, url, mode: "external" };
}

/** iPhones install through AltStore or SideStore, which this page explains. */
const IPHONE_PAGE = "https://thelazyinn.app/download";

export function UpdateCheck() {
  const { attempt, toast } = useFeedback();
  const [isChecking, setIsChecking] = useState(false);
  const [isInstalling, setIsInstalling] = useState(false);
  const [found, setFound] = useState<UpdateInfo | null>();
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [phase, setPhase] = useState<"idle" | "ready" | "opened" | "permission">("idle");

  useEffect(() => {
    const offDesktop = platform.desktop?.onUpdateProgress((p) => setProgress(p));
    const offAndroid = platform.android?.onUpdateProgress((p) => setProgress(p));
    return () => {
      offDesktop?.();
      offAndroid?.();
    };
  }, []);

  const check = async () => {
    setIsChecking(true);
    setProgress(null);
    setPhase("idle");
    await attempt(async () => setFound(await checkLatestRelease()));
    setIsChecking(false);
  };

  const install = async () => {
    if (!found) return;
    if (found.mode === "android-apk" && found.assetUrl && found.assetName && platform.android) {
      setIsInstalling(true);
      setProgress({ stage: "downloading", percent: 0 });
      await attempt(async () => {
        const status = await platform.android?.installApk({
          url: found.assetUrl ?? "",
          fileName: found.assetName ?? `TheLazyInn-${found.version}-android.apk`,
          ...(found.sha256 && { sha256: found.sha256 }),
          ...(found.checksumUrl && { checksumUrl: found.checksumUrl }),
        });
        if (status === "permission-requested") {
          setPhase("permission");
          toast("Allow installing updates from The Lazy Inn, then choose Update app again.");
        } else {
          setPhase("opened");
        }
      });
      setIsInstalling(false);
      return;
    }

    if (platform.desktop && found.mode && found.mode !== "external") {
      setIsInstalling(true);
      setProgress({ stage: "downloading", percent: 0 });
      await attempt(async () => {
        const result = await platform.desktop?.installUpdate(found);
        setPhase(result === "ready" ? "ready" : "opened");
      });
      setIsInstalling(false);
      return;
    }

    openPage(platform.phone === "ios" ? IPHONE_PAGE : found.url);
  };

  const restart = async () => {
    await attempt(async () => {
      await platform.desktop?.quitAndInstall();
    });
  };

  const primaryLabel =
    found?.mode === "auto-restart"
      ? "Download update"
      : found?.mode === "open-installer"
        ? `Download & open ${found.assetName?.endsWith(".dmg") ? ".dmg" : "installer"}`
        : found?.mode === "android-apk"
          ? "Update app"
          : "Download update";

  const progressText =
    progress?.stage === "verifying"
      ? "Verifying checksum…"
      : progress?.stage === "downloading"
        ? progress.percent && progress.percent > 0
          ? `Downloading ${progress.percent}%…`
          : "Downloading…"
        : null;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          className="self-start"
          isBusy={isChecking}
          disabled={isInstalling}
          onClick={() => void check()}
        >
          <RefreshCw aria-hidden />
          Check for updates
        </Button>

        {found && phase === "ready" && (
          <Button size="sm" look="primary" onClick={() => void restart()}>
            <RotateCw aria-hidden />
            Restart to install v{found.version}
          </Button>
        )}

        {found && phase !== "ready" && (
          <Button size="sm" look="primary" isBusy={isInstalling} onClick={() => void install()}>
            <Download aria-hidden />
            {primaryLabel}
          </Button>
        )}
      </div>

      {isInstalling && progressText && (
        <div role="status" className="flex flex-col gap-1.5">
          <p className="text-xs text-muted tabular-nums">{progressText}</p>
          {typeof progress?.percent === "number" && (
            <div className="h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-surface">
              <div
                className="h-full rounded-full bg-primary transition-[width]"
                style={{ width: `${Math.max(4, Math.min(100, progress.percent))}%` }}
              />
            </div>
          )}
        </div>
      )}

      {found === null && (
        <p role="status" className="text-sm text-muted">
          You have the newest version.
        </p>
      )}

      {found && phase === "ready" && (
        <p role="status" className="text-sm text-text">
          Version {found.version} is downloaded and ready to install on restart.
        </p>
      )}

      {found && phase === "opened" && (
        <p role="status" className="text-sm text-text">
          {found.mode === "android-apk"
            ? `Version ${found.version} is downloaded and checked. Follow Android's install prompt to finish.`
            : found.assetName?.endsWith(".dmg")
              ? `Opened ${found.assetName}. Drag The Lazy Inn into Applications to finish updating.`
              : `Opened installer for v${found.version}.`}
        </p>
      )}

      {found && phase === "permission" && (
        <p role="status" className="text-sm text-muted">
          Enable “Install unknown apps” for The Lazy Inn in Android settings, then choose Update app
          again.
        </p>
      )}

      {found && phase === "idle" && !isInstalling && (
        <p role="status" className="text-sm">
          Version {found.version} is ready.{" "}
          <button
            type="button"
            onClick={() => openPage(found.url)}
            className="text-primary underline"
          >
            Release notes
          </button>
          {platform.phone === "ios" && (
            <span className="mt-1 block text-muted">
              If you added the app's source to AltStore or SideStore, update it there.
            </span>
          )}
        </p>
      )}
    </div>
  );
}
