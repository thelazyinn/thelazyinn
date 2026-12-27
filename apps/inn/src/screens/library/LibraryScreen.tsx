import { useEffect } from "react";
import { swap } from "../../lib/nav";
import { CharactersSection } from "./CharactersSection";
import { type Route, SECTIONS } from "./Frame";
import { DropZone, ImporterContext, useImporter } from "./Importer";
import { LorebooksSection } from "./LorebooksSection";
import { PersonasSection } from "./PersonasSection";
import { PresetsSection } from "./PresetsSection";

/** `#/library/<shelf>/<id>/<sub>`: a shelf, one thing on it (`new` to make one), and its editor. */
export function LibraryScreen({ path }: { path: string[] }) {
  const [shelf, id, sub] = path;
  const importer = useImporter();
  const known = SECTIONS.some(({ id: name }) => name === shelf);
  useEffect(() => {
    // Saved texts used to be a shelf.
    if (shelf === "texts") swap("settings", "writing", "texts", ...(id ? [id] : []));
    else if (shelf && !known) swap("library");
  }, [shelf, known, id]);
  const route: Route = { id, sub };

  const body = () => {
    switch (shelf) {
      case "personas":
        return <PersonasSection {...route} />;
      case "presets":
        return <PresetsSection {...route} />;
      case "lorebooks":
        return <LorebooksSection {...route} />;
      default:
        return <CharactersSection {...route} />;
    }
  };

  return (
    <ImporterContext value={importer}>
      <DropZone onFiles={importer.importFiles}>{body()}</DropZone>
      {importer.dialogs}
    </ImporterContext>
  );
}
