import { access, constants, stat } from "fs/promises";
import path from "path";
import { db, pool } from "@/db";
import { runMigrations } from "@/db/migrations";
import { UPLOAD_DIR } from "@/lib/uploads";
import { getRedis } from "@/lib/redis";
import { requireUser } from "@/lib/auth";
import { fail, ok } from "@/lib/http";
import { readBody } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * Диагностика деплоя — замена Shell (SSH) на Render.
 *
 * На Free-плане Render нет ни SSH, ни shell в дашборде, ни one-off jobs.
 * Этот эндпоинт отвечает на вопросы, ради которых обычно лезут в консоль:
 *   - дошла ли схема до БД и какие миграции применены;
 *   - создались ли таблицы;
 *   - какие переменные окружения заданы (только факт, без значений);
 *   - живы ли Postgres и Redis, отвечает ли uploads-каталог.
 *
 * Доступ: запрос обязан пройти Basic Auth (пометка `x-basic-auth: ok`
 * ставится в src/proxy.ts и не подделывается извне) либо иметь
 * валидную сессию пользователя.
 *
 * POST { "action": "migrate" } — принудительно применить SQL-миграции
 * (идемпотентно, под advisory lock).
 */

const TABLES = [
  "users",
  "sessions",
  "conversations",
  "conversation_members",
  "messages",
  "message_reactions",
  "calls",
  "push_subscriptions",
  "schema_migrations",
];

function envFlag(name: string): boolean {
  const v = process.env[name];
  return typeof v === "string" && v.trim().length > 0;
}

export async function GET(request: Request) {
  const viaBasic = request.headers.get("x-basic-auth") === "ok";
  if (!viaBasic) {
    try {
      await requireUser();
    } catch {
      return fail("Доступ запрещён", 403);
    }
  }

  const started = Date.now();

  /* ——— база данных ——— */
  let dbOk = false;
  let dbLatencyMs: number | null = null;
  let dbError: string | null = null;
  let migrations: { id: string; appliedAt: string }[] = [];
  let tables: string[] = [];
  let counts: Record<string, number> = {};

  try {
    const t = Date.now();
    await db.execute("select 1");
    dbLatencyMs = Date.now() - t;
    dbOk = true;

    const mig = await pool.query<{ id: string; applied_at: string }>(
      "select id, applied_at from schema_migrations order by id"
    );
    migrations = mig.rows.map((r) => ({
      id: r.id,
      appliedAt: new Date(r.applied_at).toISOString(),
    }));

    const tb = await pool.query<{ table_name: string }>(
      `select table_name from information_schema.tables
       where table_schema = 'public' order by table_name`
    );
    tables = tb.rows.map((r) => r.table_name);

    for (const table of ["users", "conversations", "messages"]) {
      const res = await pool.query<{ n: string }>(
        `select count(*)::text as n from ${table}`
      );
      counts[table] = Number(res.rows[0]?.n ?? 0);
    }
  } catch (err) {
    dbError = err instanceof Error ? err.message : "Неизвестная ошибка БД";
  }

  const missingTables = TABLES.filter((t) => !tables.includes(t));

  /* ——— redis (опционально) ——— */
  let redisConfigured = false;
  let redisOk = false;
  let redisLatencyMs: number | null = null;
  try {
    const redis = getRedis();
    redisConfigured = !!redis;
    if (redis) {
      const t = Date.now();
      await redis.ping();
      redisLatencyMs = Date.now() - t;
      redisOk = true;
    }
  } catch {
    redisOk = false;
  }

  /* ——— каталог загрузок ——— */
  let uploadsExists = false;
  let uploadsWritable = false;
  try {
    const s = await stat(UPLOAD_DIR);
    uploadsExists = s.isDirectory();
    if (uploadsExists) {
      await access(UPLOAD_DIR, constants.W_OK);
      uploadsWritable = true;
    }
  } catch {
    uploadsWritable = false;
  }

  return ok({
    ok: dbOk && missingTables.length === 0,
    runtime: {
      node: process.version,
      uptimeSec: Math.round(process.uptime()),
      region: process.env.RENDER_SERVICE_REGION ?? null,
      serviceId: process.env.RENDER_SERVICE_ID ?? null,
      totalMs: Date.now() - started,
    },
    database: {
      ok: dbOk,
      latencyMs: dbLatencyMs,
      error: dbError,
      migrationsApplied: migrations.length,
      migrations,
      tablesPresent: tables.length,
      missingTables,
      counts,
    },
    redis: {
      configured: redisConfigured,
      ok: redisOk,
      latencyMs: redisLatencyMs,
      note: !redisConfigured
        ? "REDIS_URL не задан — один инстанс работает в памяти, это нормально"
        : undefined,
    },
    uploads: {
      dir: UPLOAD_DIR,
      exists: uploadsExists,
      writable: uploadsWritable,
    },
    env: {
      BASIC_AUTH_USER: envFlag("BASIC_AUTH_USER"),
      BASIC_AUTH_PASS: envFlag("BASIC_AUTH_PASS"),
      FAMILY_INVITE_CODE: envFlag("FAMILY_INVITE_CODE"),
      VAPID_PUBLIC_KEY: envFlag("VAPID_PUBLIC_KEY"),
      VAPID_PRIVATE_KEY: envFlag("VAPID_PRIVATE_KEY"),
      CALL_STUN_URLS: envFlag("CALL_STUN_URLS"),
      CALL_TURN_URL: envFlag("CALL_TURN_URL"),
      REDIS_URL: envFlag("REDIS_URL"),
      UPLOAD_DIR: envFlag("UPLOAD_DIR"),
      COOKIE_SECURE: envFlag("COOKIE_SECURE"),
      // значение не отдаём: код приглашения — секрет
      inviteCodeLength: process.env.FAMILY_INVITE_CODE?.length ?? 0,
    },
    hints: [
      ...(missingTables.length
        ? [`Не хватает таблиц: ${missingTables.join(", ")}. Нажмите POST /api/diagnostics {action:"migrate"} или сделайте Manual Deploy.`]
        : []),
      ...(!envFlag("BASIC_AUTH_PASS")
        ? ["BASIC_AUTH_PASS не задан — сайт закрыт для всех (fail-closed)."]
        : []),
      ...(!envFlag("FAMILY_INVITE_CODE")
        ? ["FAMILY_INVITE_CODE не задан — регистрация закрыта."]
        : []),
      ...(!envFlag("VAPID_PUBLIC_KEY") || !envFlag("VAPID_PRIVATE_KEY")
        ? ["VAPID-ключи не заданы — push-уведомления выключены."]
        : []),
      ...(uploadsExists && !uploadsWritable
        ? [`Каталог ${UPLOAD_DIR} только для чтения — проверьте диск.`]
        : []),
    ],
  });
}

/** Разовые действия без Shell: применим SQL-миграции вручную. */
export async function POST(request: Request) {
  const viaBasic = request.headers.get("x-basic-auth") === "ok";
  if (!viaBasic) {
    try {
      await requireUser();
    } catch {
      return fail("Доступ запрещён", 403);
    }
  }

  const body = await readBody<{ action?: string }>(request);
  if (body?.action !== "migrate")
    return fail("Доступно только действие migrate", 400);

  try {
    const applied = await runMigrations();
    return ok({
      ok: true,
      applied,
      note: applied.length
        ? `Применено: ${applied.join(", ")}`
        : "Все миграции уже применены",
    });
  } catch (err) {
    return fail(
      err instanceof Error ? err.message : "Миграция не удалась",
      500
    );
  }
}


