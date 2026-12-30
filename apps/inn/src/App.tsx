import type { StartResult } from "@thelazyinn/core";
import {
  Compass,
  Library,
  MessageCircle,
  PanelLeftClose,
  PanelLeftOpen,
  Puzzle,
  Settings as SettingsIcon,
} from "lucide-react";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { ask, engine, platform, toError, useIsWide, useQuery } from "./lib/engine";
import { watchMenu } from "./lib/menuCommands";
import { go, href, installNativeBackHandler, type Place, useLayers, usePlace } from "./lib/nav";
import { SettingsContext, useSettings } from "./lib/settings";
import { isHandheld } from "./lib/sizes";
import { installBackGesture, installSwipeBack } from "./lib/swipeBack";
import { SHOW_SYNC } from "./lib/sync";
import { useTheme } from "./lib/theme";
import { isAndroidApp, isIosApp } from "./platform";
import { AddonPanelHost } from "./screens/addons/AddonPanels";
import { AddonsScreen } from "./screens/addons/AddonsScreen";
import { CommandPalette } from "./screens/CommandPalette";
import { DiscoverScreen } from "./screens/discover/DiscoverScreen";
import { LibraryScreen } from "./screens/library/LibraryScreen";
import {
  useNetworkNotices,
  useReplyNotices,
  useStartupUpdateCheck,
} from "./screens/settings/notices";
import { SettingsScreen } from "./screens/settings/SettingsScreen";
import { WhatsNewOnUpdate } from "./screens/settings/WhatsNew";
import { StoriesScreen } from "./screens/story/StoriesScreen";
import { watchDeleted } from "./screens/story/undoDelete";
import { SyncPrompts } from "./screens/sync/SyncPrompts";
import { Invitation } from "./screens/tour/Invitation";
import { Tour } from "./screens/tour/Tour";
import { LazyInnIcon } from "./ui/brand";
import { Button, cx, Tooltips } from "./ui/controls";
import { FloatingTabs } from "./ui/glass";
import { EmptyState, Loading } from "./ui/layout";
import { MotionRoot, SlidingPill } from "./ui/motion";
import { FeedbackProvider } from "./ui/overlays";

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
  switch (state.status) {
    case "opening":
      return <Loading label="Opening the inn" />;
    case "inUse":
      return (
        <EmptyState
          drawing="lantern"
          title="The inn is open in another window"
          text="Only one window can use it at a time, so your stories stay safe."
          action={here}
        />
      );
    case "moved":
      return (
        <EmptyState drawing="lantern" title="Your inn moved to another window" action={here} />
      );
    case "closed":
      return (
        <EmptyState
          drawing="lantern"
          title="The inn closed"
          text="Everything up to now is saved."
          action={again}
        />
      );
    case "tooNew":
      return (
        <EmptyState
          drawing="lantern"
          title="These stories were made with a newer version"
          text="Update the app to open them. Nothing was changed."
        />
      );
    case "failed":
      return (
        <EmptyState
          drawing="lantern"
          title="The inn couldn't open"
          text={state.message}
          action={again}
        />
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
        <WhatsNewOnUpdate />
        {SHOW_SYNC && <SyncPrompts />}
        <AddonPanelHost />
        <CommandPalette />
        <Shell onReplaced={onReplaced} />
        <Invitation />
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
  useEffect(() => watchDeleted(), []);
  useEffect(() => watchMenu(), []);
  useEffect(() => installNativeBackHandler(), []);
  useEffect(() => {
    if (isIosApp()) return installSwipeBack();
    // After the plain handler above, whose place it takes.
    if (isAndroidApp()) return installBackGesture();
    return undefined;
  }, []);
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
  const isTouch = isHandheld();
  const [isRailWide, setRailWide] = useRail();
  const isWideRail = isRailWide && !isTouch;
  const isWide = useIsWide();
  const { top, under } = useLayers();
  const showsBar = (page: Place) => isTouch && !isWide && page.tab !== "story";
  const hasBar = showsBar(place) || (under !== undefined && showsBar(under));
  // A story has no bar, so while it is pulled aside, the bar comes along with the page below.
  const goesUnder = hasBar && !showsBar(place);
  return (
    <div className="relative flex h-dvh flex-col-reverse bg-bg pr-[var(--inn-safe-right)] md:flex-row">
      {hasBar && (
        <div
          aria-hidden
          data-bar
          data-goes-under={goesUnder || undefined}
          className="inn-bar-fade"
        />
      )}
      {hasBar && (
        <nav
          aria-label="Main"
          data-goes-under={goesUnder || undefined}
          className="pointer-events-none absolute inset-x-0 bottom-0 z-30 flex justify-center px-4 pb-[var(--inn-float-bottom)]"
        >
          <div className="pointer-events-auto w-full max-w-md">
            <FloatingTabs
              tabs={allTabs.map(({ tab, label, icon: Icon }) => ({
                value: tab,
                label,
                icon: <Icon aria-hidden />,
                href: href(tab),
              }))}
              current={current}
            />
          </div>
        </nav>
      )}
      <nav
        aria-label="Main"
        className={cx(
          "inn-drag isolate flex shrink-0 justify-around border-t border-hairline bg-sidebar pb-[var(--inn-safe-bottom)] md:flex-col md:justify-start md:gap-1 md:border-t-0 md:border-r md:pr-1.5 md:pl-[calc(0.375rem+var(--inn-safe-left))] md:pt-[max(0.75rem,var(--inn-mac-controls-top),var(--inn-safe-top))] md:pb-[max(0.75rem,var(--inn-safe-bottom))]",
          isWideRail ? "md:w-60" : "md:w-[calc(86px+var(--inn-safe-left))]",
          (place.tab === "story" || isTouch) && "hidden md:flex",
        )}
      >
        {showRailMark && (
          <a
            href={href("stories")}
            title="The Lazy Inn"
            aria-label="The Lazy Inn home"
            className={cx(
              "mb-3 hidden size-10 touch:size-11 items-center justify-center rounded-control transition-transform hover:scale-105 active:scale-95 md:flex",
              isWideRail ? "ml-0.5" : "mx-auto",
            )}
          >
            <LazyInnIcon size={30} />
          </a>
        )}
        {!isTouch && (
          <button
            type="button"
            aria-expanded={isRailWide}
            aria-label={isRailWide ? "Make the sidebar narrow" : "Make the sidebar wide"}
            title={isRailWide ? "Make the sidebar narrow" : "Make the sidebar wide"}
            onClick={() => setRailWide(!isRailWide)}
            className={cx(
              "hidden h-9 items-center rounded-control text-muted transition-colors hover:bg-accent/45 hover:text-text md:flex [&_svg]:size-4.5",
              isWideRail ? "w-11 justify-center" : "w-full justify-center",
            )}
          >
            {isRailWide ? <PanelLeftClose aria-hidden /> : <PanelLeftOpen aria-hidden />}
          </button>
        )}
        {allTabs.map(({ tab, label, icon: Icon }) => {
          const isActive = tab === current;
          return (
            <a
              key={tab}
              href={href(tab)}
              aria-current={isActive ? "page" : undefined}
              className={cx(
                "relative flex min-h-13 flex-1 flex-col items-center justify-center gap-0.5 rounded-control text-tiny font-medium transition-[background-color,color] md:min-h-12 md:flex-none",
                tab === "settings" && "md:mt-auto",
                isWideRail &&
                  "md:min-h-10 md:flex-row md:justify-start md:gap-3 md:px-3 md:text-sm",
                isActive ? "text-primary" : "text-muted hover:text-text md:hover:bg-accent/45",
              )}
            >
              {isActive && (
                <SlidingPill layoutId="inn-rail" className="-z-10 bg-primary/12 max-md:hidden" />
              )}
              <Icon className="size-5" aria-hidden />
              <span>{label}</span>
            </a>
          );
        })}
      </nav>
      <main className="relative min-h-0 min-w-0 flex-1">
        {[...(under ? [{ key: top + 1, page: under }] : []), { key: top, page: place }].map(
          ({ key, page }) => {
            const isUnder = key !== top;
            return (
              <div
                key={key}
                data-layer={isUnder ? "under" : "over"}
                data-bar={showsBar(page) || undefined}
                inert={isUnder}
                className={cx(
                  "h-full",
                  isUnder && "absolute inset-0",
                  under && !isUnder && "relative bg-bg shadow-float",
                  under && !isUnder && (goesUnder ? "z-31" : "z-10"),
                )}
              >
                <Screen place={page} onReplaced={onReplaced} />
              </div>
            );
          },
        )}
      </main>
      <Tour hasBar={hasBar} />
    </div>
  );
}

const RAIL = "inn.rail";

/** Whether the strip on the left shows names beside its icons. Kept on this device. */
function useRail(): [boolean, (isWide: boolean) => void] {
  const [isWide, setWide] = useState(() => {
    try {
      return localStorage.getItem(RAIL) === "wide";
    } catch {
      return false;
    }
  });
  const change = (next: boolean) => {
    setWide(next);
    try {
      localStorage.setItem(RAIL, next ? "wide" : "narrow");
    } catch {
      // Without storage the choice only lasts until this page closes.
    }
  };
  return [isWide, change];
}

type ScreenProps = { place: Place; onReplaced: (result: StartResult) => void };

/** Left alone while a finger pulls it aside, or the marks of its tabs would lag behind it. */
const Screen = memo(
  function Screen({ place, onReplaced }: ScreenProps) {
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
        return (
          <StoriesScreen
            storyId={place.tab === "story" ? place.rest[0] : undefined}
            isNew={place.tab === "stories" && place.rest[0] === "new"}
            isTalking={place.tab === "story" && place.rest[1] === "voice"}
          />
        );
    }
  },
  (before, after) =>
    before.onReplaced === after.onReplaced &&
    href(before.place.tab, ...before.place.rest) === href(after.place.tab, ...after.place.rest),
);
