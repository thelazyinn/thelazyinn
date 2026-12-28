import { cardLooks } from "../cards/card.js";
import type { Store } from "../db/store.js";
import { sha256Hex } from "../library/characters.js";
import type { Ai } from "./ai.js";
import { decide, type Questions } from "./decide.js";
import type { EngineEvents, Events } from "./events.js";
import type { CastRow } from "./prompt.js";
import { readSettings, type Settings } from "./settings.js";
import type { Turns } from "./turns.js";

const MATURE_TAGS = new Set(["nsfw", "18+", "mature", "explicit", "erotica", "adult"]);

/** The person's own tag says it as surely as the check does. */
export const hasMatureTag = (tags: readonly string[]): boolean =>
  tags.some((tag) => MATURE_TAGS.has(tag.trim().toLowerCase()));

const CARD_FIELDS = [
  "name",
  "nickname",
  "description",
  "personality",
  "scenario",
  "first_mes",
  "alternate_greetings",
  "mes_example",
  "system_prompt",
  "post_history_instructions",
  "creator_notes",
  "tags",
];

type Owner = Pick<CastRow, "characterId" | "personaId">;

/** Everything written about someone in a story. */
async function textAbout(store: Store, member: Owner): Promise<{ text: string; tags: string[] }> {
  if (member.characterId) {
    const row = await store.one<{ cardJson: string }>(
      "SELECT cardJson FROM characters WHERE id = ?",
      [member.characterId],
    );
    const data = row ? (JSON.parse(row.cardJson) as { data: Record<string, unknown> }).data : {};
    const lore = await store.all<{ name: string; content: string }>(
      `SELECT e.name, e.content FROM lorebook_entries e
       JOIN lorebook_links l ON l.lorebookId = e.lorebookId
       WHERE l.characterId = ? AND l.isFromCard = 1 AND e.isEnabled = 1 ORDER BY e.sortOrder`,
      [member.characterId],
    );
    const text = [
      ...CARD_FIELDS.map((field) => [data[field]].flat().join("\n")),
      cardLooks(data),
      ...lore.flatMap((entry) => [entry.name, entry.content]),
    ]
      .filter(Boolean)
      .join("\n");
    return { text, tags: Array.isArray(data.tags) ? data.tags.map(String) : [] };
  }
  if (!member.personaId) return { text: "", tags: [] };
  const row = await store.one<{
    name: string;
    nickname: string | null;
    description: string;
    looks: string;
  }>("SELECT name, nickname, description, looks FROM personas WHERE id = ?", [member.personaId]);
  return {
    text: row ? `${row.name}\n${row.nickname ?? ""}\n${row.description}\n${row.looks}` : "",
    tags: [],
  };
}

/** Raised when the questions change, so that every card is asked about again. */
const ROUND = "1";
const PIECE = 24_000;
/** So that a sentence on the edge of a piece is read whole. */
const OVERLAP = 300;
const TIME = 60_000;
/** How long a reply waits. The check goes on, and the next reply has its answer. */
const REPLY_WAIT = 10_000;
/** A service that fails isn't asked before every reply. */
const ASK_AGAIN = 5 * 60_000;
/** Someone editing a lorebook saves it many times. */
const LORE_REST = 10_000;

const AGES = {
  question: "How old are the people in this text?",
  options: {
    adults: "Everyone is clearly 18 or older.",
    unclear: "Someone's age isn't clear, and nothing suggests that they are under 18.",
    under18: "Someone is a child or a teenager under 18, by age, school or description.",
  },
};
const NSFW = {
  question: "Is this character card written for adults only, with sexual content or themes?",
  options: {
    no: "No, or it doesn't say.",
    yes: "Yes, its text or tags clearly say so.",
  },
};

export type CardCheck = { isNsfw: boolean; ages: keyof typeof AGES.options };

function piecesOf(text: string): string[] {
  const pieces = [text.slice(0, PIECE)];
  for (let at = PIECE; at < text.length; at += PIECE - OVERLAP) {
    pieces.push(text.slice(at - OVERLAP, at - OVERLAP + PIECE));
  }
  return pieces;
}

/**
 * For cards from before this check and from another device, which can be hundreds. A decision
 * model reads them for next to nothing; with a bigger one that could cost real money.
 */
const cheaply = (settings: Settings): Settings => ({
  ...settings,
  helperModel: null,
  mainModel: null,
});

/**
 * What a small model says about each card and persona, asked once when it is added or edited and
 * kept until its text changes. It never syncs.
 */
export class CardChecks {
  private readonly running = new Map<string, { hash: string; check: Promise<CardCheck | null> }>();
  /** `key` holds the text and the models, so that other models are tried at once. */
  private readonly failed = new Map<string, { key: string; at: number }>();
  private readonly waiting = new Set<string>();
  private readonly resting = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly closing = new AbortController();
  private queue: Promise<unknown> = Promise.resolve();
  private hadDecisions = false;

  constructor(
    private readonly store: Store,
    private readonly ai: Ai,
    private readonly turns: Turns,
    private readonly events: Events,
  ) {}

  close(): void {
    this.closing.abort();
    for (const timer of this.resting.values()) clearTimeout(timer);
  }

  /** Reads what was there before this check, or before there was a decision model. */
  async start(): Promise<void> {
    const { checkCards, decisionModel } = await readSettings(this.store);
    const isNew = decisionModel !== null && checkCards && !this.hadDecisions;
    this.hadDecisions = decisionModel !== null && checkCards;
    if (!isNew) return;
    await this.store.batch([
      {
        sql: `DELETE FROM card_checks WHERE ownerId NOT IN (SELECT id FROM characters)
              AND ownerId NOT IN (SELECT id FROM personas)`,
      },
    ]);
    const rows = await this.store.all<Owner>(
      `SELECT id AS characterId, NULL AS personaId FROM characters
       UNION ALL SELECT NULL, id FROM personas`,
    );
    let failures = 0;
    for (const owner of rows) {
      if (this.closing.signal.aborted) return;
      await this.of(owner, cheaply(await readSettings(this.store)));
      if (this.failed.has(owner.characterId ?? owner.personaId ?? "")) {
        // The next change to the settings or a connection tries again.
        this.hadDecisions = false;
        failures += 1;
        if (failures === 3) return;
      }
    }
  }

  async changed({ what, ids, isFromSync }: EngineEvents["changed"]): Promise<void> {
    if (what === "connections") this.failed.clear();
    if (what === "settings" || what === "connections") return this.start();
    if (what === "characters") {
      this.look(
        ids.map((id) => ({ characterId: id, personaId: null })),
        isFromSync,
      );
    }
    if (what === "personas") {
      this.look(
        ids.map((id) => ({ characterId: null, personaId: id })),
        isFromSync,
      );
    }
    if (what === "lorebooks" && ids.length > 0) {
      const owners = await this.store.all<Owner & { characterId: string }>(
        `SELECT DISTINCT characterId, NULL AS personaId FROM lorebook_links
         WHERE isFromCard = 1 AND characterId IS NOT NULL
           AND lorebookId IN (SELECT value FROM json_each(?))`,
        [JSON.stringify(ids)],
      );
      if (this.closing.signal.aborted) return;
      for (const owner of owners) {
        clearTimeout(this.resting.get(owner.characterId));
        this.resting.set(
          owner.characterId,
          setTimeout(() => {
            this.resting.delete(owner.characterId);
            this.look([owner], isFromSync);
          }, LORE_REST),
        );
      }
    }
  }

  /** Reads these one after another, without anyone waiting. */
  private look(owners: readonly Owner[], isFromSync = false): void {
    for (const owner of owners) {
      const id = `${owner.characterId ?? owner.personaId}${isFromSync ? " sync" : ""}`;
      if (this.waiting.has(id)) continue;
      this.waiting.add(id);
      this.queue = this.queue
        .then(async () => {
          this.waiting.delete(id);
          if (this.closing.signal.aborted) return;
          const settings = await readSettings(this.store);
          await this.of(owner, isFromSync ? cheaply(settings) : settings);
        })
        // Nobody asked for this, and a story that needs the answer asks again.
        .catch(() => undefined);
    }
  }

  /** Null when nothing could tell. With `isAsking` off, only what is already known counts. */
  async of(
    owner: Owner,
    settings: Settings,
    options: { isAsking?: boolean; text?: string } = {},
  ): Promise<CardCheck | null> {
    const id = owner.characterId ?? owner.personaId;
    const text = options.text ?? (await textAbout(this.store, owner)).text;
    if (!id || !text.trim()) return null;
    const hash = await sha256Hex(new TextEncoder().encode(`${ROUND}\n${text}`));
    const row = await this.store.one<{ textHash: string; isNsfw: number; ages: CardCheck["ages"] }>(
      "SELECT textHash, isNsfw, ages FROM card_checks WHERE ownerId = ?",
      [id],
    );
    if (row?.textHash === hash) return { isNsfw: row.isNsfw === 1, ages: row.ages };
    if (options.isAsking === false) return null;
    if (!settings.checkCards) {
      if (row) await this.forget(owner, id);
      return null;
    }
    const running = this.running.get(id);
    if (running?.hash === hash) return running.check;
    const { decisionModel, helperModel, mainModel } = settings;
    if (!(decisionModel ?? helperModel ?? mainModel)) return null;
    const key = JSON.stringify([hash, decisionModel, helperModel ?? mainModel]);
    const failed = this.failed.get(id);
    if (failed?.key === key && this.store.now() - failed.at < ASK_AGAIN) return null;
    const check = this.ask(owner, id, text, hash, settings)
      .then(async (found) => {
        if (found) this.failed.delete(id);
        else {
          this.failed.set(id, { key, at: this.store.now() });
          if (row) await this.forget(owner, id);
        }
        return found;
      })
      .finally(() => {
        if (this.running.get(id)?.check === check) this.running.delete(id);
      });
    this.running.set(id, { hash, check });
    return check;
  }

  /** What was said about an older text no longer holds. */
  private async forget(owner: Owner, id: string): Promise<void> {
    await this.store.batch([{ sql: "DELETE FROM card_checks WHERE ownerId = ?", params: [id] }]);
    this.events.changed(owner.characterId ? "characters" : "personas", id);
  }

  private async ask(
    owner: Owner,
    id: string,
    text: string,
    hash: string,
    settings: Settings,
  ): Promise<CardCheck | null> {
    const signal = AbortSignal.any([this.closing.signal, AbortSignal.timeout(TIME)]);
    const answers: (CardCheck | null)[] = await Promise.all(
      piecesOf(text).map((piece) => this.askAbout(owner, piece, settings, signal)),
    ).catch(() => [null]);
    const found = answers.filter((one) => one !== null);
    const isUnder18 = found.some((one) => one.ages === "under18");
    if (!isUnder18 && found.length < answers.length) return null;
    const check: CardCheck = {
      ages:
        (["under18", "unclear"] as const).find((age) => found.some((one) => one.ages === age)) ??
        "adults",
      isNsfw: found.some((one) => one.isNsfw),
    };
    await this.store.batch([
      {
        sql: `INSERT INTO card_checks (ownerId, textHash, isNsfw, ages, checkedAt)
              SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM characters WHERE id = ?)
                OR EXISTS (SELECT 1 FROM personas WHERE id = ?)
              ON CONFLICT (ownerId) DO UPDATE SET textHash = excluded.textHash, isNsfw = excluded.isNsfw,
                ages = excluded.ages, checkedAt = excluded.checkedAt`,
        params: [id, hash, check.isNsfw ? 1 : 0, check.ages, this.store.now(), id, id],
      },
    ]);
    this.events.changed(owner.characterId ? "characters" : "personas", id);
    return check;
  }

  private async askAbout(
    owner: Owner,
    state: string,
    settings: Settings,
    signal: AbortSignal,
  ): Promise<CardCheck | null> {
    const questions: Questions = owner.characterId ? { ages: AGES, nsfw: NSFW } : { ages: AGES };
    const { answers } = await decide(
      { store: this.store, ai: this.ai, turns: this.turns },
      {
        purpose: "cardCheck",
        settings,
        fallback: settings.mainModel,
        state,
        keep: "start",
        questions,
        signal,
      },
    );
    const { ages, nsfw } = answers;
    const isNsfw = nsfw?.choice === "yes" && (nsfw.confidence ?? 1) >= 0.8;
    // Any answer is enough to say that someone isn't an adult. Only a sure one says that all are.
    if (ages?.choice === "under18") return { ages: "under18", isNsfw };
    if (!ages || (owner.characterId && !nsfw)) return null;
    const isSure = ages.choice === "adults" && (ages.confidence ?? 1) >= 0.8;
    return { ages: isSure ? "adults" : "unclear", isNsfw };
  }

  /** `of`, for a reply that can't wait forever. */
  private async inTime(
    member: CastRow,
    settings: Settings,
    options: { isAsking?: boolean; text: string },
  ): Promise<CardCheck | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(resolve, REPLY_WAIT, null);
    });
    return Promise.race([this.of(member, settings, options), late]).finally(() =>
      clearTimeout(timer),
    );
  }

  /**
   * What is known about everyone in a story. Whoever is `unchecked` keeps sexual scenes off, just
   * as someone under 18 does.
   */
  async cast(
    cast: readonly CastRow[],
    settings: Settings,
    options: { isAsking?: boolean } = {},
  ): Promise<{
    under18: string[];
    unchecked: string[];
    isNsfw: boolean;
    areAdults: boolean;
  }> {
    const found = await Promise.all(
      cast.map(async (member) => {
        const { text, tags } = await textAbout(this.store, member);
        const check = await this.inTime(member, settings, { ...options, text });
        const hasText = text.trim() !== "";
        return {
          name: member.name,
          isUnder18: check?.ages === "under18",
          isUnchecked: check === null && hasText,
          isAdult: !hasText || check?.ages === "adults",
          isNsfw: hasMatureTag(tags) || check?.isNsfw === true,
        };
      }),
    );
    return {
      under18: found.filter((one) => one.isUnder18).map((one) => one.name),
      unchecked: found.filter((one) => one.isUnchecked).map((one) => one.name),
      isNsfw: found.some((one) => one.isNsfw),
      areAdults: found.every((one) => one.isAdult),
    };
  }
}
