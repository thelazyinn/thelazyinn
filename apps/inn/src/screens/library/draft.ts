import { type Dispatch, type SetStateAction, useEffect, useState } from "react";
import { useEngineEvent } from "../../lib/engine";
import { useFeedback } from "../../ui/overlays";

type Ask = () => Promise<boolean>;
const drafts = new Map<string, { value: unknown; hash: string; ask: Ask }>();
let isAsking = false;

// The desktop app asks this before it closes.
window.lazyinnHasDrafts = () => drafts.size > 0;

// An editor with unsaved changes is put back on screen, with what was typed, until the user says
// they want to leave.
window.addEventListener("hashchange", () => {
  const draft = drafts.values().next().value;
  if (!draft || isAsking || window.location.hash === draft.hash) return;
  const target = window.location.hash;
  window.location.replace(draft.hash);
  isAsking = true;
  draft.ask().then(
    (leave) => {
      isAsking = false;
      if (!leave) return;
      drafts.clear();
      window.location.replace(target);
    },
    () => {
      isAsking = false;
    },
  );
});

/** The name sync gives what each kind of editor changes. */
const ITEM_KINDS: Record<string, string> = {
  characters: "character",
  lorebooks: "lorebook",
  personas: "persona",
  presets: "preset",
  texts: "text",
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The form of an editor. Changes stay in `form` until `finish()`; leaving the screen with changes
 * asks first, and coming back finds them again.
 */
export function useDraft<T>(
  key: string,
  initial: T,
  startWith?: T,
): {
  form: T;
  setForm: Dispatch<SetStateAction<T>>;
  isDirty: boolean;
  finish: () => void;
} {
  const { confirm, toast } = useFeedback();
  const [form, setForm] = useState<T>(
    () => (drafts.get(key)?.value as T | undefined) ?? startWith ?? initial,
  );
  const isDirty = !same(form, initial);

  useEngineEvent("arrived", ({ items }) => {
    const [section = "", id] = key.split("/");
    if (isDirty && items.includes(`${ITEM_KINDS[section]}:${id}`)) {
      toast("Another device changed this while you were editing. Saving replaces that change.", {
        timeout: 0,
      });
    }
  });

  useEffect(() => {
    if (!isDirty) {
      drafts.delete(key);
      return;
    }
    drafts.set(key, {
      value: form,
      hash: window.location.hash,
      ask: () =>
        confirm({
          title: "Leave without saving?",
          text: "Your changes will be lost.",
          yes: "Leave without saving",
          isDanger: true,
        }),
    });
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [form, isDirty, key, confirm]);

  return { form, setForm, isDirty, finish: () => drafts.delete(key) };
}
