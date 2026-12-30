import type { LibraryKind, Persona } from "@thelazyinn/core";
import { Copy, Download, MessageCircle, Pencil, Star, Trash2 } from "lucide-react";
import { ask } from "../../lib/engine";
import { go } from "../../lib/nav";
import { saveSettings, useSettings } from "../../lib/settings";
import { type MenuItem, useFeedback } from "../../ui/overlays";
import { useExport } from "./common";
import { copyName, storiesUsing } from "./logic";

type Kind = Exclude<LibraryKind, "themes">;
type Item = { id: string; name: string };

const NAMES: Record<Kind, { one: string; after: string }> = {
  characters: {
    one: "character",
    after:
      "Stories with them stay readable, but you'll need to choose someone else before the next reply. ",
  },
  personas: { one: "persona", after: "Stories keep the name and picture. " },
  presets: { one: "preset", after: "Stories that use it go back to the standard one. " },
  lorebooks: { one: "lorebook", after: "" },
};

/** Asks, then deletes something from the library. Says whether it is gone. */
export function useRemove() {
  const { attempt, confirm } = useFeedback();
  return async (kind: Kind, { id, name }: Item, extra = ""): Promise<boolean> => {
    const { one, after } = NAMES[kind];
    let stories = 0;
    const isCounted = await attempt(async () => {
      stories = await ask("library.usedBy", { kind, id });
    });
    if (!isCounted) return false;
    const uses = stories > 0 ? `${storiesUsing(stories, one)} ${after}` : "";
    const yes = await confirm({
      title: `Delete ${name}?`,
      text: `${uses}${extra}This can't be undone.`,
      yes: `Delete ${one}`,
      isShared: true,
      isDanger: true,
    });
    if (!yes) return false;
    return attempt(() => {
      if (kind === "characters") return ask("characters.delete", { id });
      if (kind === "personas") return ask("personas.delete", { id });
      if (kind === "presets") return ask("presets.delete", { id });
      return ask("lorebooks.delete", { id });
    });
  };
}

export const pictureOf = async (hash: string | null) =>
  hash ? await ask("files.get", { hash }) : undefined;

/** Copies something in the library and opens the copy. */
export function useCopy() {
  const { attempt } = useFeedback();
  return {
    character: (id: string) =>
      attempt(async () => {
        const { id: _id, avatarHash, ...fields } = await ask("characters.get", { id });
        const made = await ask("characters.save", {
          ...fields,
          copyFromId: id,
          name: copyName(fields.name),
          avatar: await pictureOf(avatarHash),
        });
        go("library", "characters", made.id);
      }),
    preset: (id: string) =>
      attempt(async () => {
        const { rawPreset } = await ask("presets.layered", { presetId: id });
        const made = await ask("presets.save", {
          preset: { ...rawPreset, name: copyName(rawPreset.name) },
        });
        go("library", "presets", made.id);
      }),
    persona: (persona: Persona) =>
      attempt(async () => {
        const made = await ask("personas.save", {
          name: copyName(persona.name),
          nickname: persona.nickname,
          description: persona.description,
          looks: persona.looks,
          avatar: await pictureOf(persona.avatarHash),
        });
        go("library", "personas", made.id);
      }),
  };
}

const deleteItem = (label: string, onSelect: () => void): MenuItem => ({
  label,
  icon: <Trash2 />,
  isDanger: true,
  onSelect,
});

export function useCharacterMenu() {
  const { attempt } = useFeedback();
  const exportItem = useExport();
  const remove = useRemove();
  const copy = useCopy();
  return (card: Item): MenuItem[] => [
    {
      label: "Start a story",
      icon: <MessageCircle />,
      onSelect: () =>
        void attempt(async () =>
          go("story", (await ask("chats.create", { characterIds: [card.id] })).id),
        ),
    },
    {
      label: "Edit",
      icon: <Pencil />,
      onSelect: () => go("library", "characters", card.id, "edit"),
    },
    { label: "Make a copy", icon: <Copy />, onSelect: () => void copy.character(card.id) },
    {
      label: "Export",
      icon: <Download />,
      onSelect: () => void exportItem("characters", card.id, "json"),
    },
    "line",
    deleteItem("Delete character…", () => void remove("characters", card)),
  ];
}

const forNewStories = (isDefault: boolean, set: () => void): MenuItem => ({
  label: "Use for new stories",
  icon: <Star />,
  isChecked: isDefault,
  onSelect: set,
});

export function usePersonaMenu() {
  const { attempt } = useFeedback();
  const settings = useSettings();
  const remove = useRemove();
  const copy = useCopy();
  return (persona: Persona): MenuItem[] => {
    const isDefault = settings?.defaultPersonaId === persona.id;
    return [
      forNewStories(
        isDefault,
        () => void attempt(() => saveSettings({ defaultPersonaId: isDefault ? null : persona.id })),
      ),
      { label: "Make a copy", icon: <Copy />, onSelect: () => void copy.persona(persona) },
      "line",
      deleteItem("Delete persona…", () => void remove("personas", persona)),
    ];
  };
}

export function usePresetMenu() {
  const { attempt } = useFeedback();
  const settings = useSettings();
  const exportItem = useExport();
  const remove = useRemove();
  const copy = useCopy();
  return (preset: Item & { isBuiltIn: boolean }): MenuItem[] => {
    const isDefault = settings?.defaultPresetId === preset.id;
    return [
      forNewStories(
        isDefault,
        () => void attempt(() => saveSettings({ defaultPresetId: isDefault ? null : preset.id })),
      ),
      !preset.isBuiltIn && {
        label: "Edit text",
        icon: <Pencil />,
        onSelect: () => go("library", "presets", preset.id, "text"),
      },
      { label: "Make a copy", icon: <Copy />, onSelect: () => void copy.preset(preset.id) },
      {
        label: "Export",
        icon: <Download />,
        onSelect: () => void exportItem("presets", preset.id),
      },
      "line",
      !preset.isBuiltIn && deleteItem("Delete preset…", () => void remove("presets", preset)),
    ];
  };
}

export function useLorebookMenu() {
  const exportItem = useExport();
  const remove = useRemove();
  return (book: Item & { entries: number }): MenuItem[] => [
    { label: "Edit", icon: <Pencil />, onSelect: () => go("library", "lorebooks", book.id) },
    {
      label: "Export",
      icon: <Download />,
      onSelect: () => void exportItem("lorebooks", book.id),
    },
    "line",
    deleteItem(
      "Delete lorebook…",
      () => void remove("lorebooks", book, `Its ${book.entries} entries go with it. `),
    ),
  ];
}
