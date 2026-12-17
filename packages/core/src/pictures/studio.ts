import type { PlatformBridge, SqlStatement } from "@thelazyinn/platform";
import type { Store } from "../db/store.js";
import type { Protocol } from "../engine/ai.js";
import { EngineError } from "../engine/errors.js";
import type { Events } from "../engine/events.js";
import type { Pictures } from "../engine/pictures.js";
import { storeFile } from "../library/characters.js";
import type {
  Painter,
  PictureProviders,
  PictureRequest,
  SceneWriter,
  StoredPicture,
} from "./types.js";

const notReady = (what: string) =>
  new EngineError("NOT_READY", `Making pictures isn't ready yet: the ${what} is not built`);

export const builtinWriter: SceneWriter = {
  id: "builtin",
  name: "Built-in, helper model",
  write: async () => {
    throw notReady("scene writer");
  },
};

const PAINTERS: Partial<Record<Protocol, { name: string; maxReferences: number }>> = {
  "openai-completions": { name: "OpenAI-style images", maxReferences: 4 },
  "google-generative-ai": { name: "Gemini images", maxReferences: 4 },
};

/** The built-in painter for a connection's protocol, or nothing when that kind can't paint. */
export function builtinPainter(protocol: Protocol): Painter | undefined {
  const kind = PAINTERS[protocol];
  if (!kind) return undefined;
  return {
    id: `builtin:${protocol}`,
    ...kind,
    paint: async () => {
      throw notReady("painter");
    },
  };
}

type Row = {
  id: string;
  hash: string;
  chatId: string | null;
  messageId: string | null;
  characterId: string | null;
  personaId: string | null;
  kind: "moment" | "portrait";
  madeBy: "user" | "ai";
  requestJson: string;
  writerId: string;
  painterId: string;
  modelId: string | null;
  width: number | null;
  height: number | null;
  createdAt: number;
};

/** The lists of scene writers and painters, and the pictures that were made with them. */
export class PictureStudio {
  readonly writers: SceneWriter[] = [builtinWriter];
  readonly painters: Painter[] = (Object.keys(PAINTERS) as Protocol[]).flatMap(
    (protocol) => builtinPainter(protocol) ?? [],
  );
  private readonly owners = new Map<string, "app" | "addon">();

  constructor(
    private readonly store: Store,
    private readonly platform: PlatformBridge,
    private readonly events: Events,
    private readonly prepare: Pictures,
  ) {}

  providers(): PictureProviders {
    const owner = (id: string) => this.owners.get(id) ?? "app";
    return {
      writers: this.writers.map(({ id, name }) => ({ id, name, owner: owner(id) })),
      painters: this.painters.map(({ id, name, maxReferences }) => ({
        id,
        name,
        maxReferences,
        owner: owner(id),
      })),
    };
  }

  async list(input: {
    messageIds?: string[];
    characterId?: string;
    personaId?: string;
  }): Promise<StoredPicture[]> {
    const chosen = [input.messageIds, input.characterId, input.personaId].filter(
      (value) => value !== undefined,
    );
    if (chosen.length !== 1) {
      throw new EngineError("INVALID", "Ask for pictures by messages, a character or a persona");
    }
    const columns = "p.*";
    let rows: Row[];
    if (input.messageIds) {
      if (input.messageIds.length === 0) return [];
      rows = await this.store.all<Row>(
        `SELECT ${columns} FROM pictures p JOIN messages m ON m.id = p.messageId
         WHERE m.isDeleted = 0 AND p.messageId IN (SELECT value FROM json_each(?))
         ORDER BY p.createdAt, p.id`,
        [JSON.stringify(input.messageIds)],
      );
    } else {
      rows = await this.store.all<Row>(
        `SELECT ${columns} FROM pictures p
         WHERE ${input.characterId ? "p.characterId" : "p.personaId"} = ? ORDER BY p.createdAt, p.id`,
        [(input.characterId ?? input.personaId) as string],
      );
    }
    return rows.map(({ requestJson, ...row }) => ({
      ...row,
      request: JSON.parse(requestJson) as PictureRequest,
    }));
  }

  async remove(id: string): Promise<void> {
    await this.store.batch([{ sql: "DELETE FROM pictures WHERE id = ?", params: [id] }], {
      erase: true,
    });
    this.events.changed("pictures", id);
  }

  /** Makes a picture the face of a character or persona, redrawn as a 1024 px PNG. */
  async usePortrait(input: {
    id: string;
    characterId?: string;
    personaId?: string;
  }): Promise<{ hash: string }> {
    if ((input.characterId === undefined) === (input.personaId === undefined)) {
      throw new EngineError("INVALID", "Choose a character or a persona");
    }
    const row = await this.store.one<{ hash: string; mimeType: string }>(
      "SELECT p.hash, f.mimeType FROM pictures p JOIN files f ON f.hash = p.hash WHERE p.id = ?",
      [input.id],
    );
    if (!row) throw new EngineError("NOT_FOUND", "The picture doesn't exist");
    const stored = await this.platform.files.get(row.hash);
    if (!stored) throw new EngineError("NOT_FOUND", "The picture is missing");
    const clean = await this.prepare.prepare(new Blob([stored], { type: row.mimeType }), {
      maxSize: 1024,
      type: "image/png",
    });
    const saved = await storeFile(
      this.store,
      this.platform.files,
      new Uint8Array(await clean.arrayBuffer()),
      clean.type,
    );
    const now = this.store.now();
    const statements: SqlStatement[] = [saved.statement];
    if (input.characterId !== undefined) {
      statements.push(
        {
          sql: "UPDATE characters SET avatarHash = ?, updatedAt = ? WHERE id = ?",
          params: [saved.hash, now, input.characterId],
        },
        {
          sql: "UPDATE chat_participants SET avatarHash = ?, updatedAt = ? WHERE characterId = ?",
          params: [saved.hash, now, input.characterId],
        },
      );
    } else {
      statements.push(
        {
          sql: "UPDATE personas SET avatarHash = ?, updatedAt = ? WHERE id = ?",
          params: [saved.hash, now, input.personaId as string],
        },
        {
          sql: "UPDATE chat_participants SET avatarHash = ?, updatedAt = ? WHERE personaId = ? AND leftAt IS NULL",
          params: [saved.hash, now, input.personaId as string],
        },
      );
    }
    const target = input.characterId ?? (input.personaId as string);
    const exists = await this.store.one(
      `SELECT 1 AS x FROM ${input.characterId !== undefined ? "characters" : "personas"} WHERE id = ?`,
      [target],
    );
    if (!exists) throw new EngineError("NOT_FOUND", "The character or persona doesn't exist");
    await this.store.batch(statements);
    this.events.changed(input.characterId !== undefined ? "characters" : "personas", target);
    return { hash: saved.hash };
  }
}
