import { useCallback, useEffect, useRef } from "react";
import { ask } from "../../lib/engine";
import { useFeedback } from "../../ui/overlays";

export type DraftFile = { hash: string; mimeType: string };

/** Stories deleted in this window, so closing one doesn't try to save a draft for it. */
export const goneChats = new Set<string>();

const keyOf = (text: string, files: DraftFile[]) =>
  JSON.stringify([text, files.map((file) => file.hash)]);

/** Saves what is typed a moment after typing stops, and once more when the story closes. */
export function useDraft(
  chatId: string,
  text: string,
  files: DraftFile[],
  options: { saved: { text: string; files: DraftFile[] }; isPaused: boolean },
) {
  const { showError } = useFeedback();
  const key = keyOf(text, files);
  const latest = useRef({ text, files, key, showError, isPaused: options.isPaused });
  latest.current = { text, files, key, showError, isPaused: options.isPaused };
  const stored = useRef(keyOf(options.saved.text, options.saved.files));

  const flush = useCallback(() => {
    const now = latest.current;
    if (now.isPaused || now.key === stored.current || goneChats.has(chatId)) return;
    const before = stored.current;
    stored.current = now.key;
    ask("draft.save", { chatId, text: now.text, files: now.files.map((file) => file.hash) }).catch(
      (error) => {
        stored.current = before;
        if (!goneChats.has(chatId)) now.showError(error);
      },
    );
  }, [chatId]);

  useEffect(() => {
    void key;
    const timer = setTimeout(flush, 700);
    return () => clearTimeout(timer);
  }, [key, flush]);
  useEffect(() => {
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      latest.current.isPaused = false;
      flush();
    };
  }, [flush]);
}
