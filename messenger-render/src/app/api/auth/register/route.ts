import { eq, or } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { AVATAR_COLORS, createSession, hashPassword } from "@/lib/auth";
import { fail, ok, readBody } from "@/lib/http";
import type { MeDTO } from "@/lib/types";
import { clientIp, rateLimit } from "@/lib/ratelimit";
import {
  checkPassword,
  constantTimeEqual,
  originRejected,
  sameOriginOk,
} from "@/lib/security";

export const dynamic = "force-dynamic";

type Body = {
  email?: string;
  username?: string;
  displayName?: string;
  password?: string;
  color?: string;
  inviteCode?: string;
};

export async function POST(req: Request) {
  if (!sameOriginOk(req)) return originRejected();

  const ip = clientIp(req);
  const rl = rateLimit(`register:${ip}`, 10, 60 * 60_000);
  if (!rl.ok)
    return fail(
      `Регистрация временно ограничена. Повторите через ${rl.retryAfterSec} сек.`,
      429
    );

  const body = await readBody<Body>(req);
  if (!body) return fail("Некорректный запрос");

  /* ——— закрытая регистрация: нужен код приглашения ——— */
  const expectedInvite = process.env.FAMILY_INVITE_CODE;
  if (!expectedInvite)
    return fail(
      "Регистрация закрыта: на сервере не задана переменная FAMILY_INVITE_CODE",
      403
    );

  const inviteCode = (body.inviteCode ?? "").trim();
  if (!inviteCode) return fail("Укажите код приглашения", 403);
  if (!constantTimeEqual(inviteCode, expectedInvite))
    return fail("Неверный код приглашения", 403);

  const email = (body.email ?? "").trim().toLowerCase();
  const username = (body.username ?? "").trim();
  const displayName = (body.displayName ?? "").trim();
  const password = body.password ?? "";
  const color = AVATAR_COLORS.includes(body.color as never)
    ? (body.color as string)
    : AVATAR_COLORS[0];

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email))
    return fail("Введите корректный email");
  if (email.length > 254) return fail("Email слишком длинный");
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(username))
    return fail("Логин: 3–20 символов, латиница, цифры и _");
  if (displayName.length < 2 || displayName.length > 40)
    return fail("Имя должно содержать 2–40 символов");

  const policy = checkPassword(password, username);
  if (!policy.ok) return fail(policy.reason ?? "Слабый пароль");

  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(or(eq(users.email, email), eq(users.username, username)))
    .limit(1);
  if (existing.length) return fail("Email или логин уже занят", 409);

  try {
    const [user] = await db
      .insert(users)
      .values({
        email,
        username,
        displayName,
        passwordHash: await hashPassword(password),
        color,
      })
      .returning();

    await createSession(user.id);

    const dto: MeDTO = {
      id: user.id,
      email: user.email,
      username: user.username,
      displayName: user.displayName,
      color: user.color,
      avatarUrl: user.avatarUrl,
    };
    return ok({ user: dto }, 201);
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === "23505") return fail("Email или логин уже занят", 409);
    throw err;
  }
}
