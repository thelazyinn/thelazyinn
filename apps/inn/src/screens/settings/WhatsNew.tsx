import { useEffect, useState } from "react";
import { type Release, releases } from "../../../../site/src/data/releases";
import { useSettings } from "../../lib/settings";
import { releasesSince } from "../../lib/whatsNew";
import { Button } from "../../ui/controls";
import { Sheet } from "../../ui/overlays";

const SEEN_KEY = "seenVersion";

function readSeen(): string | null {
  try {
    return localStorage.getItem(SEEN_KEY);
  } catch (error) {
    console.warn("Couldn't read which version was last shown", error);
    return null;
  }
}

function writeSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, __APP_VERSION__);
  } catch (error) {
    console.warn("Couldn't remember which version was shown", error);
  }
}

export function currentRelease(): Release | undefined {
  return releases.find((release) => release.name === __APP_VERSION__);
}

function Notes({ list }: { list: readonly Release[] }) {
  return (
    <div className="flex flex-col gap-6 text-sm">
      {list.map((release) => (
        <article key={release.id} className="flex flex-col gap-3">
          {list.length > 1 && (
            <h3 className="font-mono text-xs text-muted tabular-nums">
              Version {release.name}
              {release.dateLabel ? ` · ${release.dateLabel}` : ""}
            </h3>
          )}
          <p className="text-base leading-snug font-medium">{release.lead}</p>
          <ul className="flex flex-col gap-2.5">
            {release.big.map(([title, text]) => (
              <li key={title}>
                <span className="font-medium">{title}</span>{" "}
                <span className="text-muted">{text}</span>
              </li>
            ))}
          </ul>
          {release.small.length > 0 && (
            <ul className="flex list-disc flex-col gap-1 pl-5 text-[13px] text-muted">
              {release.small.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
          {release.heads && (
            <p className="border-t border-hairline pt-3 text-[13px] text-muted">{release.heads}</p>
          )}
        </article>
      ))}
    </div>
  );
}

function NotesSheet({
  list,
  isOpen,
  onClose,
}: {
  list: readonly Release[];
  isOpen: boolean;
  onClose: () => void;
}) {
  return (
    <Sheet
      isOpen={isOpen}
      onClose={onClose}
      title="What’s new"
      description={`Version ${__APP_VERSION__}`}
      isTall
      footer={
        <Button look="primary" onClick={onClose}>
          Got it
        </Button>
      }
    >
      <Notes list={list} />
    </Sheet>
  );
}

/**
 * Shows what changed once, the first time the app opens after an update. A brand new install only
 * records the version, so nobody is greeted with a list of changes they never lived through.
 */
export function WhatsNewOnUpdate() {
  const isSetUp = useSettings()?.finishedSetup === true;
  const [list, setList] = useState<readonly Release[]>([]);
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    const seen = readSeen();
    if (seen === __APP_VERSION__) return;
    if (!isSetUp && !seen) {
      writeSeen();
      return;
    }
    if (!isSetUp) return;
    const found = releasesSince(seen, __APP_VERSION__);
    if (found.length === 0) {
      writeSeen();
      return;
    }
    setList(found);
    setIsOpen(true);
  }, [isSetUp]);

  if (list.length === 0) return null;
  return (
    <NotesSheet
      list={list}
      isOpen={isOpen}
      onClose={() => {
        writeSeen();
        setIsOpen(false);
      }}
    />
  );
}

/** The button in Settings, App, to read the notes for this version again. */
export function WhatsNewButton() {
  const [isOpen, setIsOpen] = useState(false);
  const current = currentRelease();
  if (!current) return null;
  return (
    <>
      <Button size="sm" onClick={() => setIsOpen(true)}>
        What’s new in {__APP_VERSION__}
      </Button>
      <NotesSheet list={[current]} isOpen={isOpen} onClose={() => setIsOpen(false)} />
    </>
  );
}
