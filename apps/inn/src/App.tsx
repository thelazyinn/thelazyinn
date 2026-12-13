import type { StartResult } from "@thelazyinn/core";
import { BookOpen, Compass, Library, MessageCircle, Settings as SettingsIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ask, engine, platform, toError, useQuery } from "./lib/engine";
import { go, href, type Place, usePlace } from "./lib/nav";
import { SettingsContext, useSettings } from "./lib/settings";
import { useTheme } from "./lib/theme";
import { AddonPanelHost } from "./screens/addons/AddonPanels";
import { DiscoverScreen } from "./screens/discover/DiscoverScreen";
import { LibraryScreen } from "./screens/library/LibraryScreen";
import { useReplyNotices, useStartupUpdateCheck } from "./screens/settings/notices";
import { SettingsScreen } from "./screens/settings/SettingsScreen";
import { WelcomeScreen } from "./screens/settings/WelcomeScreen";
import { StoriesScreen } from "./screens/story/StoriesScreen";
import { Button, cx } from "./ui/controls";
import { EmptyState, Loading } from "./ui/layout";
import { FeedbackProvider } from "./ui/overlays";

type State = StartResult | { status: "opening" } | { status: "moved" } | { status: "closed" };

export function App() {
  const [state, setState] = useState<State>({ status: "opening" });
  const [opened, setOpened] = useState(0);

  const start = useCallback(async (takeOver = false) => {
    setState({ status: "opening" });
    try {
      setState(await ask(takeOver ? "app.takeOver" : "app.start"));
    } catch (error) {
      setState({ status: "failed", message: toError(error).message });
    }
  }, []);

  useEffect(() => {
    void start();
    return engine.on("released", ({ reason }) =>
      setState({ status: reason === "takenOver" ? "moved" : "closed" }),
    );
  }, [start]);

  // A new key after restoring a backup, so no screen keeps showing what was there before.
  if (state.status === "ready") {
    return (
      <Ready
        key={opened}
        onReplaced={(result) => {
          setState(result);
          setOpened((count) => count + 1);
        }}
      />
    );
  }
  return (
    <main className="flex h-full items-center justify-center">
      <Closed state={state} onStart={start} />
    </main>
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
          title="The inn is open in another window"
          text="Only one window can use it at a time, so your stories stay safe."
          action={here}
        />
      );
    case "moved":
      return <EmptyState title="Your inn moved to another window" action={here} />;
    case "closed":
      return (
        <EmptyState title="The inn closed" text="Everything up to now is saved." action={again} />
      );
    case "tooNew":
      return (
        <EmptyState
          title="These stories were made with a newer version"
          text="Update the app to open them. Nothing was changed."
        />
      );
    case "failed":
      return <EmptyState title="The inn couldn't open" text={state.message} action={again} />;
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
        {settings.finishedSetup && <AddonPanelHost />}
        {settings.finishedSetup ? <Shell onReplaced={onReplaced} /> : <WelcomeScreen />}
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
  useStartupUpdateCheck();
  const closeToTray = useSettings()?.closeToTray === true;
  useEffect(() => {
    platform.desktop
      ?.setCloseToTray(closeToTray)
      .catch((error) => console.error("Couldn't set what closing the window does", error));
  }, [closeToTray]);
  useEffect(() => platform.onNotificationOpened((chatId) => go("story", chatId)), []);
  return null;
}

const TABS = [
  { tab: "stories", label: "Stories", icon: MessageCircle },
  { tab: "library", label: "Library", icon: Library },
  { tab: "discover", label: "Discover", icon: Compass },
  { tab: "settings", label: "Settings", icon: SettingsIcon },
] as const;

function Shell({ onReplaced }: { onReplaced: (result: StartResult) => void }) {
  const place = usePlace();
  const current = place.tab === "story" ? "stories" : place.tab;
  return (
    <div className="flex h-full flex-col-reverse md:flex-row">
      <nav
        aria-label="Main"
        className={cx(
          "flex shrink-0 justify-around border-t border-line bg-card pb-[env(safe-area-inset-bottom)] md:w-18 md:flex-col md:justify-start md:gap-1 md:border-t-0 md:border-r md:px-2 md:py-4",
          // An open story has the whole phone screen to itself.
          place.tab === "story" && "hidden md:flex",
        )}
      >
        <BookOpen className="mx-auto mb-3 hidden size-6 text-primary md:block" aria-hidden />
        {TABS.map(({ tab, label, icon: Icon }) => (
          <a
            key={tab}
            href={href(tab)}
            aria-current={tab === current ? "page" : undefined}
            className={cx(
              "flex min-h-14 flex-1 flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-medium transition md:flex-none",
              tab === current ? "text-primary md:bg-accent" : "text-muted hover:text-text",
            )}
          >
            <Icon className="size-5" aria-hidden />
            {label}
          </a>
        ))}
      </nav>
      <main className="min-h-0 min-w-0 flex-1">
        <Screen place={place} onReplaced={onReplaced} />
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
    case "settings":
      return <SettingsScreen path={place.rest} onReplaced={onReplaced} />;
    default:
      return <StoriesScreen storyId={place.tab === "story" ? place.rest[0] : undefined} />;
  }
}
