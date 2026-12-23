import { eq, or } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import {
  AVATAR_COLORS,
  destroySession,
  requireUser,
  hashPassword,
  verifyPassword,
  revokeOtherSessions,
  SESSION_COOKIE,
} from "@/lib/auth";
import { fail, ok, readBody } from "@/lib/http";
import type { MeDTO } from "@/lib/types";
import { cookies } from "next/headers";
import { clientIp, rateLimit } from "@/lib/ratelimit";
import {
  checkPassword,
  originRejected,
  sameOriginOk,
} from "@/lib/security";

export const dynamic = "force-dynamic";

function dto(u: typeof users.$inferSelect): MeDTO {
  return {
    id: u.id,
    email: u.email,
    username: u.username,
    displayName: u.displayName,
    color: u.color,
    avatarUrl: u.avatarUrl,
  };
}

export async function GET() {
  try {
    const user = await requireUser();
    return ok({ user: dto(user) });
  } catch {
    return fail("Не авторизован", 401);
  }
}

type Patch = {
  displayName?: string;
  username?: string;
  color?: string;
  avatarUrl?: string | null;
  password?: string;
  currentPassword?: string;
};

export async function PATCH(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }
  if (!sameOriginOk(req)) return originRejected();

  const rl = rateLimit(`me:${clientIp(req)}:${user.id}`, 60, 60_000);
  if (!rl.ok) return fail("Слишком много запросов, подождите", 429);

  const body = await readBody<Patch>(req);
  if (!body) return fail("Некорректный запрос");

  const updates: Partial<typeof users.$inferInsert> = {};

  if (typeof body.displayName === "string") {
    const name = body.displayName.trim();
    if (name.length < 2 || name.length > 40) return fail("Имя: 2–40 символов");
    updates.displayName = name;
  }

  if (typeof body.username === "string") {
    const username = body.username.trim();
    if (!/^[a-zA-Z0-9_]{3,20}$/.test(username))
      return fail("Логин: 3–20 символов, латиница, цифры и _");
    const clash = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.username, username))
      .limit(1);
    if (clash.length && clash[0].id !== user.id)
      return fail("Логин уже занят", 409);
    updates.username = username;
  }

  if (typeof body.color === "string") {
    if (!AVATAR_COLORS.includes(body.color as never))
      return fail("Неизвестный цвет аватара");
    updates.color = body.color;
  }

  if (body.avatarUrl !== undefined) {
    updates.avatarUrl =
      typeof body.avatarUrl === "string" && body.avatarUrl.startsWith("/")
        ? body.avatarUrl
        : null;
  }

  if (typeof body.password === "string" && body.password.length > 0) {
    const policy = checkPassword(body.password, user.username);
    if (!policy.ok) return fail(policy.reason ?? "Слабый пароль");
    if (!(await verifyPassword(body.currentPassword ?? "", user.passwordHash)))
      return fail("Текущий пароль неверен", 403);
    updates.passwordHash = await hashPassword(body.password);
    // смена пароля закрывает все прочие сессии
    const store = await cookies();
    await revokeOtherSessions(user.id, store.get(SESSION_COOKIE)?.value);
  }

  if (Object.keys(updates).length === 0) return ok({ user: dto(user) });

  try {
    const [updated] = await db
      .update(users)
      .set(updates)
      .where(eq(users.id, user.id))
      .returning();
    return ok({ user: dto(updated) });
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === "23505") return fail("Логин уже занят", 409);
    throw err;
  }
}

export async function DELETE() {
  await destroySession();
  return ok({ ok: true });
}
