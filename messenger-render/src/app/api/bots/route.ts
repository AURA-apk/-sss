import { randomBytes } from "crypto";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { publish } from "@/lib/bus";
import { requireUser, hashPassword } from "@/lib/auth";
import { fail, ok, readBody } from "@/lib/http";
import { clientIp, rateLimit } from "@/lib/ratelimit";
import { originRejected, sameOriginOk } from "@/lib/security";
import { toPublicUser } from "@/lib/queries";

export const dynamic = "force-dynamic";

/**
 * Управление ботами.
 *
 * Бот — это обычный пользователь с is_bot=true. Его можно добавить в
 * диалог как человека: поиск по логину → «Написать».
 *  - встроенный @assistant отвечает на /help, /time, /echo, /id, /sticker;
 *  - ваш бот получает POST на webhook_url с JSON
 *    { conversationId, message, bot } и отвечает { "reply": "текст" }.
 */
export async function GET() {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }

  const rows = await db
    .select()
    .from(users)
    .where(eq(users.isBot, true))
    .limit(50);

  return ok({
    bots: rows.map((b) => ({
      ...toPublicUser(b),
      description: b.botDescription,
      webhook: b.botWebhook,
      isOwner: b.botToken !== null,
      mine: b.botToken !== null,
    })),
    hint: "Добавьте бота в диалог по логину, как обычного пользователя.",
  });
}

type Body = { username?: string; webhook?: string; description?: string };

/** Создать собственного бота с webhook. */
export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }
  if (!sameOriginOk(req)) return originRejected();

  const rl = rateLimit(`bot-create:${clientIp(req)}:${user.id}`, 10, 3600_000);
  if (!rl.ok) return fail("Слишком много ботов в час", 429);

  const body = await readBody<Body>(req);
  const username = (body?.username ?? "").trim().toLowerCase();
  const webhook = (body?.webhook ?? "").trim();
  const description = (body?.description ?? "").trim().slice(0, 200);

  if (!/^[a-z0-9_]{3,20}$/.test(username))
    return fail("Логин бота: 3–20 символов, латиница и цифры");
  if (!/^https?:\/\/.+/i.test(webhook))
    return fail("Нужен http(s)-адрес webhook");

  const exists = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.username, username))
    .limit(1);
  if (exists.length) return fail("Логин уже занят", 409);

  const token = randomBytes(24).toString("hex");
  const [bot] = await db
    .insert(users)
    .values({
      email: `${username}@bot.local`,
      username,
      displayName: description ? description.slice(0, 40) : `@${username}`,
      passwordHash: await hashPassword(randomBytes(24).toString("hex")),
      color: "#A695E7",
      isBot: true,
      botWebhook: webhook,
      botToken: token,
      botDescription: description || "webhook",
    })
    .returning();

  publish({
    type: "conversation:updated",
    recipients: [user.id],
    payload: { conversationId: "bots" },
  });

  return ok(
    {
      bot: {
        username: bot.username,
        displayName: bot.displayName,
        webhook: bot.botWebhook,
        // токен показывается один раз — им подписывают ответы вашего сервиса
        token: token,
      },
      hint: `Добавьте @${bot.username} в диалог, чтобы бот начал отвечать.`,
    },
    201
  );
}

/** Удалить своего бота. */
export async function DELETE(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }
  if (!sameOriginOk(req)) return originRejected();

  const { searchParams } = new URL(req.url);
  const username = searchParams.get("username") ?? "";
  if (!username) return fail("Нет username");

  const [bot] = await db
    .select()
    .from(users)
    .where(and(eq(users.username, username), eq(users.isBot, true)))
    .limit(1);
  if (!bot) return fail("Бот не найден", 404);
  if (!bot.botToken) return fail("Это не ваш бот", 403);

  await db.delete(users).where(eq(users.id, bot.id));
  return ok({ ok: true });
}
