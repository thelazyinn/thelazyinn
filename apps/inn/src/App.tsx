import { useEffect, useState } from "react";
import { describe, Inn, type InnState, type StorySummary } from "./inn";
import { choosePlatform } from "./platform";

const inn = new Inn(choosePlatform());

function Button(props: { onClick: () => void; children: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      disabled={props.disabled}
      onClick={props.onClick}
      className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-100 hover:bg-amber-500/20 disabled:opacity-50"
    >
      {props.children}
    </button>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl border border-amber-500/20 bg-stone-900/70 p-5 text-sm text-stone-200">
      {children}
    </section>
  );
}

export function App() {
  const [state, setState] = useState<InnState>(inn.state);
  const [stories, setStories] = useState<StorySummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const stop = inn.subscribe(setState);
    void inn.open();
    return stop;
  }, []);

  useEffect(() => {
    if (state.kind === "ready") void inn.stories().then(setStories);
  }, [state]);

  async function act(work: () => Promise<string | undefined>) {
    setBusy(true);
    setMessage("");
    try {
      const done = await work();
      if (done) setMessage(done);
      if (inn.state.kind === "ready") setStories(await inn.stories());
    } catch (error) {
      setMessage(describe(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col gap-6 px-6 py-12">
      <header className="space-y-1">
        <h1 className="text-3xl font-semibold tracking-tight text-amber-50">THE LAZY INN</h1>
        <p className="text-xs text-stone-400">
          Foundation check, version {__APP_VERSION__} on {inn.platform.target}
        </p>
      </header>

      {state.kind === "opening" && <p className="text-sm text-stone-300">Opening your inn…</p>}

      {state.kind === "inUse" && (
        <Notice>
          <p>THE LAZY INN is open in another window. It can only be open in one at a time.</p>
          <Button onClick={() => void inn.open(true)}>Use here instead</Button>
        </Notice>
      )}

      {(state.kind === "movedAway" || state.kind === "closed") && (
        <Notice>
          <p>
            {state.kind === "movedAway"
              ? "Your inn moved to another window."
              : "Your inn closed unexpectedly. Nothing that was saved is lost."}
          </p>
          <Button onClick={() => void inn.open(true)}>Use here instead</Button>
        </Notice>
      )}

      {state.kind === "tooNew" && (
        <Notice>
          <p>This inn was saved by a newer version of the app. Update the app to open it.</p>
        </Notice>
      )}

      {state.kind === "failed" && (
        <Notice>
          <p>The inn couldn't open.</p>
          <p className="font-mono text-xs text-stone-400">{state.message}</p>
        </Notice>
      )}

      {state.kind === "ready" && (
        <>
          {!state.persistent && inn.platform.target === "web" && (
            <Notice>
              <p data-testid="storage-warning">
                Your stories are kept in this browser. Clearing site data, or the browser running
                low on space, removes them. Make a backup now and then, or install the app.
              </p>
            </Notice>
          )}
          {state.startup.stoppedReplies > 0 && (
            <p className="text-sm text-stone-300">
              {state.startup.stoppedReplies} reply was cut off when the app closed. Its text is
              kept.
            </p>
          )}

          <section className="space-y-3">
            <h2 className="text-xs font-medium tracking-wider text-amber-300/90 uppercase">
              Stories ({stories.length})
            </h2>
            <ul data-testid="stories" className="space-y-2">
              {stories.map((story) => (
                <li
                  key={story.id}
                  className="flex items-center justify-between rounded-lg border border-stone-700/60 px-3 py-2 text-sm"
                >
                  <span>
                    {story.title}
                    <span className="ml-2 text-xs text-stone-400">{story.messages} messages</span>
                  </span>
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        await inn.deleteStory(story.id);
                        return `Deleted "${story.title}".`;
                      })
                    }
                  >
                    Delete
                  </Button>
                </li>
              ))}
            </ul>
          </section>

          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  await inn.addSampleStory();
                  return undefined;
                })
              }
            >
              Add a test story
            </Button>
            <Button
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  const { manifest, saved } = await inn.backup();
                  if (saved === "cancelled") return "Backup not saved.";
                  return `Backup saved with ${manifest.counts.chats ?? 0} stories.`;
                })
              }
            >
              Make a backup
            </Button>
            <Button
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  const manifest = await inn.restore();
                  if (!manifest) return undefined;
                  return `Restored ${manifest.counts.chats ?? 0} stories. The old inn is kept as a safety copy for a week.`;
                })
              }
            >
              Restore a backup
            </Button>
          </div>
          {message && (
            <p data-testid="message" className="text-sm text-stone-300">
              {message}
            </p>
          )}
        </>
      )}
    </main>
  );
}
