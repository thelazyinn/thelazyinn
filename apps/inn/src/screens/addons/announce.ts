/** Tells of a value when it has changed and then held still, so a drag of the window's edge is one change. */
export function makeAnnouncer<T>(read: () => T, tell: (value: T) => void, stillMs = 150) {
  let told = JSON.stringify(read());
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    check() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const value = read();
        const next = JSON.stringify(value);
        if (next === told) return;
        told = next;
        tell(value);
      }, stillMs);
    },
    stop: () => clearTimeout(timer),
  };
}
