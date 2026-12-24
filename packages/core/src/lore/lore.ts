import type { SqlStatement } from "@thelazyinn/platform";
import type { Store } from "../db/store.js";
import type { Events } from "../engine/events.js";
import type { Library, Lorebook } from "../engine/library.js";
import {
  estimateTokens,
  type Injection,
  LORE,
  loadStory,
  type Story,
  sdkMessages,
} from "../engine/prompt.js";
import { readSettings, type Settings, settingsStatements } from "../engine/settings.js";
import {
  type Pattern,
  type PatternAnswer,
  type PatternJob,
  type PatternRunner,
  patternId,
} from "./patterns.js";
import { type Hit, injectionId, patternOf, scanBooks, toInjections } from "./scan.js";

/** The addon that did this up to version 0.4. */
export const OLD_LORE_ADDON = "thelazyinn.lorebooks";
const LORE_TOKENS = 6_000;
const MAX_CACHED_STORIES = 10;

export type LoreInUse = {
  isOn: boolean;
  isOnHere: boolean;
  books: {
    id: string;
    name: string;
    entries: { name: string; why: string; isLeftOut: boolean }[];
    /** Search patterns that took too long, so they are skipped. */
    slowPatterns: { entry: string; pattern: string }[];
  }[];
};

type Scan = {
  books: readonly Lorebook[];
  hits: Hit[];
  slow: LoreInUse["books"][number]["slowPatterns"][];
};

/** What fits next to the story, the most important first. */
function fitting(hits: readonly Hit[]): ReturnType<typeof toInjections> {
  let left = LORE_TOKENS;
  return toInjections(hits)
    .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))
    .filter(({ content }) => {
      const size = estimateTokens(content);
      if (size > left) return false;
      left -= size;
      return true;
    });
}

/** Finds the lorebook entries that fit the story now, and puts them in the prompt. */
export class Lore {
  private readonly books = new Map<string, Promise<Lorebook[]>>();
  private readonly told = new Set<string>();

  constructor(
    private readonly store: Store,
    private readonly library: Library,
    private readonly events: Events,
    private readonly patterns: PatternRunner | undefined,
  ) {}

  /** Books and links changed, or who is in a story did. */
  forget(): void {
    this.books.clear();
  }

  close(): void {
    this.patterns?.close();
  }

  async isOnHere(chatId: string): Promise<boolean> {
    const off = await this.store.one(
      "SELECT 1 FROM chat_addons WHERE chatId = ? AND addonId = ? AND isEnabled = 0",
      [chatId, OLD_LORE_ADDON],
    );
    return !off;
  }

  /** Kept in the row the addon used, so devices that still have the addon follow it too. */
  async setOnHere(input: { chatId: string; isOn: boolean }): Promise<void> {
    await this.store.batch([
      {
        sql: `INSERT INTO chat_addons (chatId, addonId, isEnabled, settingsJson, updatedAt) VALUES (?, ?, ?, '{}', ?)
              ON CONFLICT (chatId, addonId) DO UPDATE SET isEnabled = excluded.isEnabled, updatedAt = excluded.updatedAt`,
        params: [input.chatId, OLD_LORE_ADDON, input.isOn ? 1 : 0, this.store.now()],
      },
    ]);
    this.events.changed("chats", input.chatId);
  }

  async injections(story: Story, settings: Settings): Promise<Injection[]> {
    const chatId = story.chat.id;
    if (!settings.loreIsOn || !(await this.isOnHere(chatId))) return [];
    const { books, hits, slow } = await this.scan(story, settings);
    books.forEach((book, i) => {
      if (!slow[i]?.length || this.told.has(book.id)) return;
      this.told.add(book.id);
      this.events.emit("notice", {
        chatId,
        code: "LORE_PATTERN_SLOW",
        details: { name: book.name },
      });
    });
    return fitting(hits).map((injection) => ({ addonId: LORE, injection }));
  }

  /** What is in use in a story right now, and why. */
  async inUse(chatId: string): Promise<LoreInUse> {
    const settings = await readSettings(this.store);
    const isOnHere = await this.isOnHere(chatId);
    if (!settings.loreIsOn || !isOnHere) return { isOn: settings.loreIsOn, isOnHere, books: [] };
    const { books, hits, slow } = await this.scan(await loadStory(this.store, chatId), settings);
    const sent = new Set(fitting(hits).map(({ id }) => id));
    return {
      isOn: true,
      isOnHere,
      books: books.map((book, i) => ({
        id: book.id,
        name: book.name,
        entries: hits
          .filter((hit) => hit.book === book)
          .map((hit) => ({
            name: hit.entry.name,
            why: hit.why,
            isLeftOut: !sent.has(injectionId(hit)),
          })),
        slowPatterns: slow[i] ?? [],
      })),
    };
  }

  private booksFor(chatId: string): Promise<Lorebook[]> {
    const known = this.books.get(chatId);
    if (known) return known;
    const loading = this.library.lorebooksFor(chatId);
    this.books.set(chatId, loading);
    loading.catch(() => this.books.delete(chatId));
    const oldest = this.books.keys().next().value;
    if (this.books.size > MAX_CACHED_STORIES && oldest !== undefined) this.books.delete(oldest);
    return loading;
  }

  /**
   * The scan asks about patterns as it meets them. Those not answered yet are run in the worker
   * and the scan starts over, until nothing is open.
   */
  private async scan(story: Story, settings: Settings): Promise<Scan> {
    const books = await this.booksFor(story.chat.id);
    const messages = sdkMessages(story).map((message) => message.text);
    const answers = new Map<string, PatternAnswer>();
    for (;;) {
      const open = new Map<string, PatternJob>();
      const test = (pattern: Pattern, text: string): boolean => {
        const id = `${patternId(pattern)}\n${text}`;
        const answer = answers.get(id);
        if (answer === undefined) open.set(id, { pattern, text });
        return answer === true;
      };
      const hits = scanBooks(
        books,
        messages,
        "",
        { scanDepth: settings.loreDepth, wholeWord: settings.loreWholeWords },
        estimateTokens,
        test,
      );
      if (open.size === 0 || !this.patterns) {
        return { books, hits, slow: books.map((book) => this.slowIn(book)) };
      }
      const jobs = [...open.values()];
      const found = await this.patterns.run(jobs).catch((error: unknown) => {
        console.error("Lorebook patterns can't be run", error);
        this.events.emit("notice", { chatId: story.chat.id, code: "LORE_PATTERNS_FAILED" });
        return jobs.map(() => null);
      });
      [...open.keys()].forEach((id, i) => {
        answers.set(id, found[i] ?? null);
      });
    }
  }

  private slowIn(book: Lorebook): { entry: string; pattern: string }[] {
    return book.entries.flatMap((entry) => {
      if (entry.rules.useRegex !== true || !entry.isEnabled) return [];
      const second = Array.isArray(entry.rules.secondaryKeys) ? entry.rules.secondaryKeys : [];
      return [...entry.keys, ...second.map(String)].flatMap((key) => {
        const pattern = patternOf(key.trim(), entry.rules.caseSensitive === true);
        return pattern && this.patterns?.isSlow(pattern)
          ? [{ entry: entry.name, pattern: key }]
          : [];
      });
    });
  }
}

/**
 * Takes over the choices made in the Lorebooks addon, once. Its per-story switches stay where they
 * are, because `Lore` reads those rows.
 */
export async function takeOverLoreAddon(store: Store): Promise<SqlStatement[]> {
  const done = await store.one("SELECT 1 FROM settings WHERE key = 'loreIsOn'");
  if (done) return [];
  const addon = await store.one<{ isEnabled: number }>(
    "SELECT isEnabled FROM addons WHERE id = ? AND isBundled = 1",
    [OLD_LORE_ADDON],
  );
  if (!addon) return [];
  const row = await store.one<{ valueJson: string }>(
    "SELECT valueJson FROM addon_storage WHERE addonId = ? AND key = '$settings'",
    [OLD_LORE_ADDON],
  );
  const saved = (row ? JSON.parse(row.valueJson) : {}) as Record<string, unknown>;
  return settingsStatements(store, {
    loreIsOn: addon.isEnabled === 1,
    ...(typeof saved.scanDepth === "number" && {
      loreDepth: Math.min(Math.max(Math.floor(saved.scanDepth), 0), 50),
    }),
    ...(typeof saved.wholeWord === "boolean" && { loreWholeWords: saved.wholeWord }),
  });
}
