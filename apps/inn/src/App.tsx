import type { StartResult } from "@thelazyinn/core";
import { Compass, Library, MessageCircle, Puzzle, Settings as SettingsIcon } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { ask, engine, platform, toError, useQuery } from "./lib/engine";
import { go, href, installNativeBackHandler, type Place, usePlace } from "./lib/nav";
import { SettingsContext, useSettings } from "./lib/settings";
import { SHOW_SYNC } from "./lib/sync";
import { useTheme } from "./lib/theme";
import { AddonPanelHost } from "./screens/addons/AddonPanels";
import {
  useNetworkNotices,
  useReplyNotices,
  useStartupUpdateCheck,
} from "./screens/settings/notices";
import { StoriesScreen } from "./screens/story/StoriesScreen";
import { LazyInnIcon } from "./ui/brand";
import { Button, cx, Tooltips } from "./ui/controls";
import { EmptyState, Loading } from "./ui/layout";
import { MotionRoot, SlidingPill } from "./ui/motion";
import { FeedbackProvider } from "./ui/overlays";

// Split secondary screens out of the startup bundle so opening a story does not parse and retain
// unused settings, library, discover, addon, or onboarding code upfront.
const AddonsScreen = lazy(() =>
  import("./screens/addons/AddonsScreen").then((m) => ({ default: m.AddonsScreen })),
);
const DiscoverScreen = lazy(() =>
  import("./screens/discover/DiscoverScreen").then((m) => ({ default: m.DiscoverScreen })),
);
const LibraryScreen = lazy(() =>
  import("./screens/library/LibraryScreen").then((m) => ({ default: m.LibraryScreen })),
);
const SettingsScreen = lazy(() =>
  import("./screens/settings/SettingsScreen").then((m) => ({ default: m.SettingsScreen })),
);
const WelcomeScreen = lazy(() =>
  import("./screens/settings/WelcomeScreen").then((m) => ({ default: m.WelcomeScreen })),
);
const WhatsNewOnUpdate = lazy(() =>
  import("./screens/settings/WhatsNew").then((m) => ({ default: m.WhatsNewOnUpdate })),
);
const SyncPrompts = lazy(() =>
  import("./screens/sync/SyncPrompts").then((m) => ({ default: m.SyncPrompts })),
);
const CommandPalette = lazy(() =>
  import("./ui/CommandPalette").then((m) => ({ default: m.CommandPalette })),
);

type State = StartResult | { status: "opening" } | { status: "moved" } | { status: "closed" };

if (typeof document !== "undefined" && platform.desktop && platform.desktop.titleBar !== "none") {
  document.documentElement.dataset.desktopTitlebar = platform.desktop.titleBar;
}

export function App() {
  const [state, setState] = useState<State>({ status: "opening" });
  const [opened, setOpened] = useState(0);
  const startRun = useRef(0);

  const start = useCallback(async (takeOver = false) => {
    const mine = ++startRun.current;
    setState({ status: "opening" });
    try {
      let result = await ask(takeOver ? "app.takeOver" : "app.start");
      // Brief grace retry on normal startup avoids flashing "inUse" while a previous tab reloads.
      if (!takeOver && result.status === "inUse" && mine === startRun.current) {
        await new Promise((resolve) => setTimeout(resolve, 350));
        if (mine !== startRun.current) return;
        result = await ask("app.start");
      }
      if (mine === startRun.current) setState(result);
    } catch (error) {
      if (mine === startRun.current) {
        setState({ status: "failed", message: toError(error).message });
      }
    }
  }, []);

  useEffect(() => {
    const desktop = platform.desktop;
    if (!desktop || desktop.titleBar === "none") return;
    const root = document.documentElement;
    root.dataset.desktopTitlebar = desktop.titleBar;
    const setFullScreen = (fullScreen: boolean) => {
      root.dataset.desktopFullscreen = fullScreen ? "true" : "false";
    };
    let active = true;
    void desktop
      .isFullScreen()
      .then((fullScreen) => {
        if (active) setFullScreen(fullScreen);
      })
      .catch(() => {});
    const stop = desktop.onFullScreenChange(setFullScreen);
    return () => {
      active = false;
      stop();
    };
  }, []);

  useEffect(() => {
    void start();
    const off = engine.on("released", ({ reason }) =>
      setState({ status: reason === "takenOver" ? "moved" : "closed" }),
    );
    return () => {
      startRun.current += 1;
      off();
    };
  }, [start]);

  return (
    <MotionRoot>
      <Tooltips>
        {state.status === "ready" ? (
          <Ready
            key={opened}
            onReplaced={(result) => {
              setState(result);
              setOpened((count) => count + 1);
            }}
          />
        ) : (
          <main className="relative flex h-dvh items-center justify-center bg-bg">
            <div className="inn-drag absolute inset-x-0 top-0 h-11" aria-hidden />
            <Closed state={state} onStart={start} />
          </main>
        )}
      </Tooltips>
    </MotionRoot>
  );
}

function Closed({ state, onStart }: { state: State; onStart: (takeOver?: boolean) => void }) {
  const here = (
    <Button look="primary" onClick={() => onStart(true)}>
      Use here instead
    </Button>
  );
  const again = <Button onClick={() => onStart()}>Try again</Button>;
  const mark = <LazyInnIcon size={28} />;
  switch (state.status) {
    case "opening":
      return <Loading label="Opening the inn" />;
    case "inUse":
      return (
        <EmptyState
          icon={mark}
          title="The inn is open in another window"
          text="Only one window can use it at a time, so your stories stay safe."
          action={here}
        />
      );
    case "moved":
      return <EmptyState icon={mark} title="Your inn moved to another window" action={here} />;
    case "closed":
      return (
        <EmptyState
          icon={mark}
          title="The inn closed"
          text="Everything up to now is saved."
          action={again}
        />
      );
    case "tooNew":
      return (
        <EmptyState
          icon={mark}
          title="These stories were made with a newer version"
          text="Update the app to open them. Nothing was changed."
        />
      );
    case "failed":
      return (
        <EmptyState icon={mark} title="The inn couldn't open" text={state.message} action={again} />
      );
    default:
      return null;
  }
}

/** `onReplaced` takes the result of restoring a backup, which opens the app again. */
function Ready({ onReplaced }: { onReplaced: (result: StartResult) => void }) {
  const { data: settings } = useQuery("settings.get", undefined, ["settings"]);
  if (!settings) return <Loading />;
  return (
    <SettingsContext value={settings}>
      <FeedbackProvider>
        <Themed />
        <Background />
        <Suspense fallback={null}>
          <WhatsNewOnUpdate />
          {SHOW_SYNC && <SyncPrompts />}
          {settings.finishedSetup && <CommandPalette />}
        </Suspense>
        {settings.finishedSetup && <AddonPanelHost />}
        {settings.finishedSetup ? (
          <Shell onReplaced={onReplaced} />
        ) : (
          <Suspense fallback={<Loading />}>
            <WelcomeScreen />
          </Suspense>
        )}
      </FeedbackProvider>
    </SettingsContext>
  );
}

function Themed() {
  useTheme();
  return null;
}

/** Work that goes on whichever screen is open. */
function Background() {
  useReplyNotices();
  useNetworkNotices();
  useStartupUpdateCheck();
  const closeToTray = useSettings()?.closeToTray === true;
  useEffect(() => {
    platform.desktop
      ?.setCloseToTray(closeToTray)
      .catch((error) => console.error("Couldn't set what closing the window does", error));
  }, [closeToTray]);
  useEffect(() => installNativeBackHandler(), []);
  useEffect(() => platform.onNotificationOpened((chatId) => go("story", chatId)), []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === ",") {
        event.preventDefault();
        go("settings");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return null;
}

const PRIMARY_TABS = [
  { tab: "stories", label: "Stories", icon: MessageCircle },
  { tab: "library", label: "Library", icon: Library },
  { tab: "discover", label: "Discover", icon: Compass },
  { tab: "addons", label: "Addons", icon: Puzzle },
] as const;

const SETTINGS_TAB = { tab: "settings", label: "Settings", icon: SettingsIcon } as const;

function Shell({ onReplaced }: { onReplaced: (result: StartResult) => void }) {
  const place = usePlace();
  const current = place.tab === "story" ? "stories" : place.tab;
  const allTabs = [...PRIMARY_TABS, SETTINGS_TAB] as const;
  const showRailMark = platform.desktop?.titleBar !== "mac";
  return (
    <div className="flex h-dvh flex-col-reverse bg-bg md:flex-row">
      <nav
        aria-label="Main"
        className={cx(
          "inn-drag isolate flex shrink-0 justify-around border-t border-hairline bg-sidebar pb-[var(--inn-safe-bottom)] md:w-[86px] md:flex-col md:justify-start md:gap-1 md:border-t-0 md:border-r md:px-1.5 md:pt-[max(0.75rem,var(--inn-mac-controls-top))] md:pb-3",
          place.tab === "story" && "hidden md:flex",
        )}
      >
        {showRailMark && (
          <a
            href={href("stories")}
            title="The LazyInn"
            aria-label="The LazyInn home"
            className="mx-auto mb-3 hidden size-10 items-center justify-center rounded-xl transition-transform duration-150 hover:scale-105 active:scale-95 md:flex"
          >
            <LazyInnIcon size={30} />
          </a>
        )}
        {allTabs.map(({ tab, label, icon: Icon }) => {
          const isActive = tab === current;
          return (
            <a
              key={tab}
              href={href(tab)}
              aria-current={isActive ? "page" : undefined}
              className={cx(
                "relative flex min-h-13 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium transition-[background-color,color] duration-150 md:min-h-12 md:flex-none",
                tab === "settings" && "md:mt-auto",
                isActive ? "text-primary" : "text-muted hover:text-text md:hover:bg-accent/45",
              )}
            >
              {isActive && (
                <SlidingPill
                  layoutId="inn-rail"
                  className="-z-10 rounded-xl bg-primary/12 max-md:hidden"
                />
              )}
              <Icon className="size-5" aria-hidden />
              <span>{label}</span>
            </a>
          );
        })}
      </nav>
      <main className="min-h-0 min-w-0 flex-1">
        <Suspense fallback={<Loading />}>
          <Screen place={place} onReplaced={onReplaced} />
        </Suspense>
      </main>
    </div>
  );
}

function Screen({
  place,
  onReplaced,
}: {
  place: Place;
  onReplaced: (result: StartResult) => void;
}) {
  switch (place.tab) {
    case "library":
      return <LibraryScreen path={place.rest} />;
    case "discover":
      return <DiscoverScreen path={place.rest} />;
    case "addons":
      return <AddonsScreen path={place.rest} />;
    case "settings":
      return <SettingsScreen path={place.rest} onReplaced={onReplaced} />;
    default:
      return <StoriesScreen storyId={place.tab === "story" ? place.rest[0] : undefined} />;
  }
}
