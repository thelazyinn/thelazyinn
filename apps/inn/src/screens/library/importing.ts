import type { ConversionNote, LibraryKind, SharedFile } from "@thelazyinn/core";

export type ImportItem = {
  kind: LibraryKind;
  id: string;
  name: string;
  /** What changed or was lost when it was made for another app. */
  notes?: ConversionNote[];
};
export type Choice = "keepBoth" | "replace" | "skip";
export type Outcome = { file: string; item?: ImportItem; isSkipped?: boolean; message?: string };

export const isAlreadyImported = (error: unknown): error is { details?: { name?: string } } =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  error.code === "ALREADY_IMPORTED";

/**
 * Imports files one after the other. A file that was imported before asks what to do; one that
 * fails is reported and the rest carry on.
 */
export async function importAll(
  files: readonly SharedFile[],
  io: {
    run: (file: SharedFile, choice?: "keepBoth" | "replace") => Promise<ImportItem>;
    decide: (file: SharedFile, name: string) => Promise<Choice>;
    explain: (error: unknown) => string;
  },
): Promise<Outcome[]> {
  const outcomes: Outcome[] = [];
  for (const file of files) {
    try {
      outcomes.push({ file: file.name, item: await io.run(file) });
    } catch (error) {
      if (!isAlreadyImported(error)) {
        outcomes.push({ file: file.name, message: io.explain(error) });
        continue;
      }
      const choice = await io.decide(file, error.details?.name ?? file.name);
      if (choice === "skip") {
        outcomes.push({ file: file.name, isSkipped: true });
        continue;
      }
      try {
        outcomes.push({ file: file.name, item: await io.run(file, choice) });
      } catch (second) {
        outcomes.push({ file: file.name, message: io.explain(second) });
      }
    }
  }
  return outcomes;
}

const SECTION: Record<LibraryKind, string> = {
  characters: "characters",
  personas: "personas",
  presets: "presets",
  lorebooks: "lorebooks",
  themes: "themes",
};

/** Where to go to see an imported thing. Themes live in Settings. */
export const placeOf = (item: ImportItem): string[] =>
  item.kind === "themes" ? ["settings"] : ["library", SECTION[item.kind], item.id];

const NAMES: Record<LibraryKind, string> = {
  characters: "character",
  personas: "persona",
  presets: "preset",
  lorebooks: "lorebook",
  themes: "theme",
};
export const kindName = (kind: LibraryKind): string => NAMES[kind];
