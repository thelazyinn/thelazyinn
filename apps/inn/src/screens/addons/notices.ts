export class Throttle {
  private readonly last = new Map<string, number>();
  constructor(
    private readonly gap = 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  allows(key: string): boolean {
    const at = this.now();
    const before = this.last.get(key);
    if (before !== undefined && at - before < this.gap) return false;
    this.last.set(key, at);
    return true;
  }
}

/** Friendly words for addon notices. Undefined when the code needs no toast. */
export function noticeText(code: string, name: string, message?: string): string | undefined {
  switch (code) {
    case "ADDON_FAILED":
      return `${name} had a problem. Your story is fine.`;
    case "ADDON_TURNED_OFF":
      return `${name} was turned off after failing three times. You can turn it on again in Settings, Addons.`;
    case "ADDON_SKIPPED":
      return `${name} was left out of this reply${message ? `: ${message}` : "."}`;
    case "ADDON_TEXT_LEFT_OUT":
      return "Some text from addons didn't fit in the AI's memory and was left out. The Prompt Inspector shows which.";
    case "LORE_PATTERN_SLOW":
      return `A search pattern in the lorebook ${name} takes too long, so it was skipped. The story's lorebook settings show which.`;
    case "LORE_PATTERNS_FAILED":
      return "Lorebook search patterns couldn't be run, so entries that use them were left out.";
    default:
      return undefined;
  }
}

const MAX_SIZE = 1024 ** 2;
const MAX_PER_SECOND = 100;

/** Says whether a panel message may pass: at most 1 MB, and 100 in a second. */
export function makeGate(now: () => number = Date.now) {
  let second = { at: 0, count: 0 };
  return (data: unknown): data is string => {
    if (typeof data !== "string" || data.length > MAX_SIZE) return false;
    const at = now();
    if (at - second.at >= 1_000) second = { at, count: 0 };
    second.count += 1;
    return second.count <= MAX_PER_SECOND;
  };
}
