import type { Action, View } from "@thelazyinn/sdk";
import { ArrowLeft } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ask, useEngineEvent, useIsWide } from "../../lib/engine";
import { describeError } from "../../lib/errors";
import { go } from "../../lib/nav";
import { Button, IconButton } from "../../ui/controls";
import { Guide } from "../../ui/Guide";
import { EmptyState, ErrorState, Loading, Page } from "../../ui/layout";
import { AddonDetail } from "./AddonDetail";
import { AddonsGlobalChoosers, AddonsList } from "./AddonsSection";
import { AddonView } from "./AddonView";
import { useAddonList } from "./addonStore";
import { OwnPanel } from "./OwnPanel";

function AddonPageBody({ addonId, pageId }: { addonId: string; pageId: string }) {
  const { list } = useAddonList();
  const addon = list?.find((a) => a.id === addonId);
  const page = addon?.pages.find((p) => p.id === pageId);
  const [state, setState] = useState<{ view?: View | null; error?: unknown }>({});
  const run = useRef(0);

  const load = useCallback(async () => {
    if (!page || page.frame || !page.hasRender) return;
    run.current += 1;
    const mine = run.current;
    try {
      const view = await ask("addons.page", { addonId, pageId });
      if (mine === run.current) setState({ view });
    } catch (error) {
      if (mine === run.current) setState({ error });
    }
  }, [addonId, pageId, page]);

  useEffect(() => {
    setState({});
    void load();
    return () => {
      run.current += 1;
    };
  }, [load]);

  useEngineEvent("addon", (event) => {
    if (event.addonId === addonId && event.kind === "refresh") void load();
  });

  if (!list) return <Loading />;
  if (!addon) {
    return (
      <ErrorState
        error={{ code: "NOT_FOUND", message: "That addon isn't installed." }}
        onRetry={() => go("addons")}
      />
    );
  }
  if (addon.status !== "running") {
    return (
      <EmptyState
        title={`${addon.name} isn't running`}
        text="Turn the addon on to open its page."
        action={<Button onClick={() => go("addons", addon.id)}>Open {addon.name}</Button>}
      />
    );
  }
  if (!page) {
    return (
      <ErrorState
        error={{ code: "NOT_FOUND", message: "This addon has no such page." }}
        onRetry={() => go("addons", addon.id)}
      />
    );
  }
  if (page.frame) {
    return (
      <div className="h-[calc(100dvh-7rem)] touch:h-[calc(100dvh-6.5rem-var(--inn-safe-top)-var(--inn-bar-room,0px))] min-h-[360px] w-full">
        <OwnPanel addonId={addon.id} frameId={page.frame} fill />
      </div>
    );
  }
  if (state.error) {
    const { title, help } = describeError(state.error);
    return (
      <div className="flex flex-col items-start gap-2">
        <p className="text-sm font-medium">{title}</p>
        {help && <p className="text-sm text-muted">{help}</p>}
        <Button onClick={() => void load()}>Try again</Button>
      </div>
    );
  }
  if (state.view === undefined) return <Loading />;
  if (state.view === null) return <p className="text-sm text-muted">Nothing to show right now.</p>;

  return (
    <AddonView
      addonId={addon.id}
      view={state.view}
      onAction={async (action: Action) => {
        await ask("addons.pageAction", { addonId: addon.id, pageId, action });
        await load();
      }}
    />
  );
}

/** Top-level Addons tab: list + details side-by-side on tablet/desktop, stacked pages on phone. */
export function AddonsScreen({ path }: { path: string[] }) {
  const isWide = useIsWide();
  const { list } = useAddonList();
  const [addonId, sub, pageId] = path;
  const isPage = Boolean(addonId && sub === "page" && pageId);
  const addon = addonId ? list?.find((a) => a.id === addonId) : undefined;
  const page = isPage ? addon?.pages.find((p) => p.id === pageId) : undefined;

  if (!isWide) {
    if (isPage && addonId && pageId) {
      return (
        <Page title={page?.title ?? "Page"} onBack={() => go("addons", addonId)}>
          <AddonPageBody addonId={addonId} pageId={pageId} />
        </Page>
      );
    }
    if (addonId) {
      return (
        <Page title={addon?.name ?? "Addon"} onBack={() => go("addons")}>
          <AddonDetail addonId={addonId} />
        </Page>
      );
    }
    return (
      <Page title="Addons" guide="using-addons">
        <AddonsList />
      </Page>
    );
  }

  return (
    <div className="flex h-full min-h-0 bg-bg">
      <aside
        aria-label="Installed addons"
        className="flex h-full w-[20rem] shrink-0 flex-col border-r border-hairline bg-sidebar"
      >
        <header className="inn-drag shrink-0 border-b border-hairline pt-[var(--inn-safe-top)]">
          <div className="flex min-h-13 items-center gap-1 px-4">
            <h1 className="text-xl font-semibold tracking-tight">Addons</h1>
            <Guide page="using-addons" about="Addons" />
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
          <AddonsList selectedId={addonId} showGlobalChoosers={false} />
        </div>
      </aside>
      <section className="flex min-h-0 min-w-0 flex-1 flex-col" aria-label="Addon details">
        {isPage && addonId && pageId ? (
          <>
            <header className="inn-drag shrink-0 border-b border-hairline pt-[var(--inn-safe-top)] pr-[var(--inn-win-controls-right)]">
              <div className="flex min-h-13 items-center gap-2 px-5">
                <IconButton
                  label={`Back to ${addon?.name ?? "addon"}`}
                  size="sm"
                  onClick={() => go("addons", addonId)}
                >
                  <ArrowLeft />
                </IconButton>
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-base font-semibold tracking-tight">
                    {page?.title ?? pageId}
                  </h2>
                  {addon && <p className="truncate text-xs text-muted">{addon.name}</p>}
                </div>
              </div>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5">
              <div className={page?.frame ? "h-full" : "mx-auto w-full max-w-3xl"}>
                <AddonPageBody addonId={addonId} pageId={pageId} />
              </div>
            </div>
          </>
        ) : addonId ? (
          <>
            <div className="inn-drag h-9 shrink-0" aria-hidden />
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              <div className="mx-auto w-full max-w-2xl px-6 pt-2 pb-12">
                <AddonDetail addonId={addonId} />
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="inn-drag h-9 shrink-0" aria-hidden />
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              <div className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-6 pt-2 pb-12">
                <AddonsGlobalChoosers />
                <EmptyState
                  title="Choose an addon"
                  text="Pick an addon from the list to inspect its permissions, settings, and pages."
                />
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
