import { eq, or } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { createSession, verifyPassword } from "@/lib/auth";
import { fail, ok, readBody } from "@/lib/http";
import type { MeDTO } from "@/lib/types";
import { clientIp, rateLimit } from "@/lib/ratelimit";
import { originRejected, sameOriginOk } from "@/lib/security";

export const dynamic = "force-dynamic";

type Body = { identifier?: string; password?: string };

export async function POST(req: Request) {
  if (!sameOriginOk(req)) return originRejected();

  const ip = clientIp(req);
  const ipLimit = rateLimit(`login-ip:${ip}`, 40, 15 * 60_000);
  if (!ipLimit.ok)
    return fail(
      `Слишком много попыток входа с этого адреса. Подождите ${ipLimit.retryAfterSec} сек.`,
      429
    );

  const body = await readBody<Body>(req);
  if (!body) return fail("Некорректный запрос");

  const identifier = (body.identifier ?? "").trim().toLowerCase();
  const password = body.password ?? "";
  if (!identifier || !password) return fail("Укажите логин/email и пароль");

  // отдельный лимит на сам аккаунт — ломает подбор пароля по логину
  const idLimit = rateLimit(`login-id:${identifier}`, 8, 15 * 60_000);
  if (!idLimit.ok)
    return fail(
      `Аккаунт временно заблокирован из-за попыток входа. Повторите через ${idLimit.retryAfterSec} сек.`,
      429
    );

  const [user] = await db
    .select()
    .from(users)
    .where(
      or(eq(users.email, identifier), eq(users.username, identifier))
    )
    .limit(1);

  // логин чувствителен к регистру — пробуем и как есть
  const fallback = user
    ? null
    : (
        await db
          .select()
          .from(users)
          .where(eq(users.username, (body.identifier ?? "").trim()))
          .limit(1)
      )[0];

  const found = user ?? fallback;
  if (!found) return fail("Неверный логин или пароль", 401);
  if (!(await verifyPassword(password, found.passwordHash)))
    return fail("Неверный логин или пароль", 401);

  await createSession(found.id);

  const dto: MeDTO = {
    id: found.id,
    email: found.email,
    username: found.username,
    displayName: found.displayName,
    color: found.color,
    avatarUrl: found.avatarUrl,
  };
  return ok({ user: dto });
}
