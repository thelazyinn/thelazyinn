export type Trigger = {
  kind: "/" | "#" | "@";
  /** What the user typed after the trigger character. */
  query: string;
  /** The trigger character's place, and the end of what was typed after it. */
  start: number;
  end: number;
};

/** Whether the caret sits in a `/command`, a `#saved text` or an `@name`. */
export function findTrigger(
  text: string,
  caret: number,
  options: { hasGroup: boolean },
): Trigger | null {
  const before = text.slice(0, caret);
  const command = /^\/(\S*)$/.exec(before);
  if (command) return { kind: "/", query: command[1] ?? "", start: 0, end: caret };
  const saved = /(^|\s)#([^\s#]*)$/.exec(before);
  if (saved) {
    const query = saved[2] ?? "";
    return { kind: "#", query, start: caret - query.length - 1, end: caret };
  }
  const name = options.hasGroup ? /(^|\s)@([^\s@]*)$/.exec(before) : null;
  if (name) {
    const query = name[2] ?? "";
    return { kind: "@", query, start: caret - query.length - 1, end: caret };
  }
  return null;
}

/** Swaps the trigger and what was typed after it for `replacement`. */
export function applyTrigger(
  text: string,
  trigger: Trigger,
  replacement: string,
): { text: string; caret: number } {
  return {
    text: text.slice(0, trigger.start) + replacement + text.slice(trigger.end),
    caret: trigger.start + replacement.length,
  };
}

/** Items whose label starts with the query come first, then those that contain it. */
export function matchQuery<T>(items: readonly T[], query: string, label: (item: T) => string): T[] {
  const wanted = query.toLowerCase();
  if (!wanted) return [...items];
  const starts: T[] = [];
  const contains: T[] = [];
  for (const item of items) {
    const name = label(item).toLowerCase();
    if (name.startsWith(wanted)) starts.push(item);
    else if (name.includes(wanted)) contains.push(item);
  }
  return [...starts, ...contains];
}

/** `/name rest of the line`, for a command that is known. */
export function parseCommand(
  text: string,
  known: readonly string[],
): { name: string; argument: string } | null {
  const found = /^\/(\w+)(?:[ \t]+([\s\S]*))?$/.exec(text.trim());
  const name = found?.[1]?.toLowerCase();
  if (!name || !known.includes(name)) return null;
  return { name, argument: (found?.[2] ?? "").trim() };
}
