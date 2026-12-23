/**
 * Версионированные SQL-миграции.
 *
 * Таблицы описываются в src/db/schema.ts и применяются через
 * `npx drizzle-kit push`, а здесь — то, что Drizzle не выражает:
 * самоссылочный FK, полнотекстовый индекс, генерируемые колонки.
 *
 * Добавление миграции: дописать строку в MIGRATIONS (id обязан быть
 * уникальным и стабильным — применённые идентификаторы пишутся в
 * schema_migrations). Применение идемпотентно и защищено advisory lock,
 * поэтому параллельные инстансы (Render) не конфликтуют.
 */
import { sql } from "drizzle-orm";

export type Migration = { id: string; statements: string[] };

export const MIGRATIONS: Migration[] = [
  {
    id: "0002_message_reply_fk",
    statements: [
      `ALTER TABLE messages DROP CONSTRAINT IF EXISTS messages_reply_to_id_fkey`,
      `ALTER TABLE messages ADD CONSTRAINT messages_reply_to_id_fkey
         FOREIGN KEY (reply_to_id) REFERENCES messages(id) ON DELETE SET NULL`,
    ],
  },
  {
    id: "0003_messages_full_text_search",
    statements: [
      `ALTER TABLE messages ADD COLUMN IF NOT EXISTS search_tsv tsvector
         GENERATED ALWAYS AS (to_tsvector('russian', coalesce(body, ''))) STORED`,
      `CREATE INDEX IF NOT EXISTS messages_search_idx
         ON messages USING GIN (search_tsv)`,
    ],
  },
  {
    id: "0004_conversations_last_message_idx",
    statements: [
      `CREATE INDEX IF NOT EXISTS conversations_last_message_idx
         ON conversations (last_message_at DESC)`,
    ],
  },
  {
    // Встроенный ассистент: отвечает на /help, /time, /echo, /id, /sticker
    id: "0005_seed_assistant_bot",
    statements: [
      `INSERT INTO users (email, username, display_name, password_hash, color,
                          is_bot, bot_description, bot_token)
       VALUES ('assistant@bot.local', 'assistant', 'Ассистент', 'bot-no-login',
               '#A695E7', true, 'builtin', NULL)
       ON CONFLICT (username) DO NOTHING`,
    ],
  },
];

const LOCK_KEY = 77_210_431;

/** Применяет недостающие миграции. Возвращает список применённых id. */
export async function runMigrations(): Promise<string[]> {
  const { pool } = await import("@/db");
  const client = await pool.connect();
  const applied: string[] = [];

  try {
    await client.query("SELECT pg_advisory_lock($1)", [LOCK_KEY]);

    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      id text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);

    const { rows } = await client.query<{ id: string }>(
      "SELECT id FROM schema_migrations"
    );
    const done = new Set(rows.map((r) => r.id));

    for (const m of MIGRATIONS) {
      if (done.has(m.id)) continue;
      for (const stmt of m.statements) {
        await client.query(stmt);
      }
      await client.query(
        "INSERT INTO schema_migrations (id) VALUES ($1) ON CONFLICT DO NOTHING",
        [m.id]
      );
      applied.push(m.id);
    }
  } finally {
    try {
      await client.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]);
    } finally {
      client.release();
    }
  }

  if (applied.length) {
    console.log(`[migrations] применено: ${applied.join(", ")}`);
  }
  return applied;
}

/** Однократный запуск на процесс (для инструментации Next.js). */
export async function ensureMigrationsOnce(): Promise<void> {
  const g = globalThis as unknown as { __migrationsDone?: Promise<void> };
  if (!g.__migrationsDone) {
    g.__migrationsDone = runMigrations()
      .then(() => undefined)
      .catch((err: unknown) => {
        console.error("[migrations] ошибка:", err);
        g.__migrationsDone = undefined;
        throw err;
      });
  }
  return g.__migrationsDone;
}

export { sql };
