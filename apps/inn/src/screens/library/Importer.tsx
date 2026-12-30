import { FileUp } from "lucide-react";
import { createContext, type DragEvent, type ReactNode, useContext, useRef, useState } from "react";
import { ask, platform } from "../../lib/engine";
import { describeError } from "../../lib/errors";
import { go } from "../../lib/nav";
import { Button } from "../../ui/controls";
import { Sheet, useFeedback } from "../../ui/overlays";
import {
  type Choice,
  type ImportItem,
  importAll,
  kindName,
  type Outcome,
  placeOf,
} from "./importing";

const ACCEPT = [".png", ".json", "image/png", "application/json"];

type Same = { name: string; resolve: (choice: Choice) => void };

/** Importing for the whole Library screen: the Import button, dropped files, and what to say after. */
export const ImporterContext = createContext<ReturnType<typeof useImporter> | undefined>(undefined);

export function useImport() {
  const importer = useContext(ImporterContext);
  if (!importer) throw new Error("useImport needs the Library screen");
  return importer;
}

/** `onAdded` takes what was imported. Without it, its page in the library opens. */
export function useImporter(onAdded?: (items: ImportItem[]) => void) {
  const { attempt, toast } = useFeedback();
  const [isBusy, setIsBusy] = useState(false);
  const [same, setSame] = useState<Same>();
  const [report, setReport] = useState<Outcome[]>();
  const running = useRef(false);

  const finish = (items: ImportItem[]) => {
    const [first] = items;
    if (onAdded) onAdded(items);
    else if (first) go(...placeOf(first));
  };

  const importFiles = async (files: { name: string; content: Blob }[]) => {
    if (files.length === 0 || running.current) return;
    running.current = true;
    setIsBusy(true);
    try {
      const outcomes = await importAll(files, {
        run: (file, choice) => ask("library.import", { file, choice }),
        decide: (_file, name) => new Promise((resolve) => setSame({ name, resolve })),
        explain: (error) => {
          const { title, help } = describeError(error);
          return help ? `${title}. ${help}` : title;
        },
      });
      const added = outcomes.flatMap((outcome) => outcome.item ?? []);
      const first = added[0];
      if (outcomes.some((outcome) => outcome.message || outcome.item?.notes?.length))
        setReport(outcomes);
      else if (first) {
        toast(
          added.length === 1
            ? `Added ${kindName(first.kind)} ${first.name}`
            : `Added ${added.length} things`,
        );
        finish(added);
      }
    } finally {
      running.current = false;
      setIsBusy(false);
    }
  };

  const pick = () =>
    attempt(async () => importFiles(await platform.pickFiles({ accept: ACCEPT, multiple: true })));

  const answer = (choice: Choice) => {
    same?.resolve(choice);
    setSame(undefined);
  };
  const reported = report?.flatMap((outcome) => outcome.item ?? []) ?? [];
  const first = reported[0];
  const closeReport = () => {
    setReport(undefined);
    finish(reported);
  };

  const dialogs: ReactNode = (
    <>
      <Sheet
        isOpen={same !== undefined}
        onClose={() => answer("skip")}
        title="Already in your library"
        description={`“${same?.name ?? ""}” was added before. Keep both copies, or replace the one you have with this file?`}
        footer={
          <>
            <Button look="quiet" onClick={() => answer("skip")}>
              Skip
            </Button>
            <Button onClick={() => answer("keepBoth")}>Keep both</Button>
            <Button look="primary" onClick={() => answer("replace")}>
              Replace
            </Button>
          </>
        }
      />
      <Sheet
        isOpen={report !== undefined}
        onClose={closeReport}
        title="Import finished"
        footer={
          <Button look="primary" onClick={closeReport}>
            {!first ? "Close" : onAdded ? "Continue" : `Open ${first.name}`}
          </Button>
        }
      >
        <ul className="flex flex-col gap-3">
          {report?.map((outcome, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: two files can share a name
            <li key={index} className="text-sm">
              <p className="font-medium break-all">{outcome.file}</p>
              {outcome.item && (
                <p className="text-muted">
                  Added {kindName(outcome.item.kind)} {outcome.item.name}.
                </p>
              )}
              {outcome.item?.notes && outcome.item.notes.length > 0 && (
                <ul className="mt-1 flex list-disc flex-col gap-1 pl-5 text-label leading-normal text-muted">
                  {outcome.item.notes.map((note) => (
                    <li key={note.text} className={note.level === "warning" ? "text-text" : ""}>
                      {note.text}
                    </li>
                  ))}
                </ul>
              )}
              {outcome.isSkipped && <p className="text-muted">Skipped.</p>}
              {outcome.message && <p className="text-danger">{outcome.message}</p>}
            </li>
          ))}
        </ul>
      </Sheet>
    </>
  );

  return { isBusy, pick, importFiles, dialogs };
}

/** Wraps the screen so files can be dropped on it. */
export function DropZone({
  onFiles,
  children,
}: {
  onFiles: (files: { name: string; content: Blob }[]) => void;
  children: ReactNode;
}) {
  const [isOver, setIsOver] = useState(false);
  const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");
  return (
    <section
      aria-label="Library"
      className="relative h-full"
      onDragOver={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setIsOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsOver(false);
      }}
      onDrop={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setIsOver(false);
        onFiles(
          Array.from(event.dataTransfer.files, (file) => ({ name: file.name, content: file })),
        );
      }}
    >
      {children}
      {isOver && (
        <div className="pointer-events-none absolute inset-2 z-30 flex flex-col items-center justify-center gap-2 rounded-card border-2 border-dashed border-primary bg-bg/90 text-base font-semibold">
          <FileUp className="size-8 text-primary" aria-hidden />
          Drop to add to your library
        </div>
      )}
    </section>
  );
}
