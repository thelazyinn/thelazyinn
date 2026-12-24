type Scene = { after: string | null; sounds: readonly { id: string }[] };

/**
 * Keeps a new background back until its reply was heard. It is chosen as soon as the reply is
 * written, and would otherwise tell where the story goes while the voice is still on its way. The messages in
 * `known` were there before, so their background has nothing to wait for.
 */
export function createHeldScene(known: readonly string[] = []) {
  let now: readonly string[] | undefined;
  let waiting: { after: string; ids: readonly string[] }[] = [];
  let isHolding = false;
  const heard = new Set(known);
  const listeners = new Set<() => void>();

  const play = (ids: readonly string[]) => {
    now = ids;
    for (const listener of listeners) listener();
  };

  return {
    /** An answer begins. One that is cut off never ends, so its background goes on waiting. */
    begin() {
      isHolding = true;
    },
    /** The voice has finished a reply. */
    heard(messageId: string) {
      heard.add(messageId);
      const at = waiting.findIndex(({ after }) => after === messageId);
      const scene = waiting[at];
      if (!scene) return;
      waiting = waiting.slice(at + 1);
      play(scene.ids);
    },
    /** Everything was heard. */
    end() {
      isHolding = false;
      const last = waiting.at(-1);
      waiting = [];
      if (last) play(last.ids);
    },
    arrive({ after, sounds }: Scene) {
      const ids = sounds.map(({ id }) => id);
      if (isHolding && after !== null && !heard.has(after)) {
        waiting = [...waiting.filter((one) => one.after !== after), { after, ids }];
        return;
      }
      waiting = [];
      play(ids);
    },
    /** Undefined until the first one is known. */
    now: () => now,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
export type HeldScene = ReturnType<typeof createHeldScene>;
