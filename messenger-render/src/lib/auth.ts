import bcrypt from "bcryptjs";
import { randomBytes } from "crypto";
import { cookies } from "next/headers";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { sessions, users, type User } from "@/db/schema";

export const SESSION_COOKIE = "stalker_sid";
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 дней

export async function hashPassword(password: string): Promise<string> {
  // 12 раундов: ~250 мс на хеш, перебор становится экономически бессмысленным
  return bcrypt.hash(password, 12);
}

/** Отозвать все сессии пользователя, кроме текущей (смена пароля / выход везде). */
export async function revokeOtherSessions(
  userId: string,
  keepToken?: string
): Promise<number> {
  const rows = await db
    .select({ id: sessions.id })
    .from(sessions)
    .where(eq(sessions.userId, userId));
  const doomed = rows.filter((r) => !keepToken || r.id !== keepToken);
  if (doomed.length) {
    await db.delete(sessions).where(
      inArray(
        sessions.id,
        doomed.map((d) => d.id)
      )
    );
  }
  return doomed.length;
}

export async function verifyPassword(
  password: string,
  hash: string
): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export async function createSession(
  userId: string,
  meta?: { ip?: string; userAgent?: string }
): Promise<void> {
  void meta; // поля аудита добавляются при необходимости, схема совместима
  const token = randomBytes(32).toString("hex");
  await db.insert(sessions).values({
    id: token,
    userId,
    expiresAt: new Date(Date.now() + SESSION_TTL_MS),
  });
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
    secure: process.env.COOKIE_SECURE === "true",
  });
}

export async function destroySession(): Promise<void> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) {
    await db.delete(sessions).where(eq(sessions.id, token));
    store.delete(SESSION_COOKIE);
  }
}

/** Текущий авторизованный пользователь или null. */
export async function getCurrentUser(): Promise<User | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const [row] = await db
    .select()
    .from(sessions)
    .where(eq(sessions.id, token))
    .limit(1);

  if (!row) return null;
  if (row.expiresAt.getTime() < Date.now()) {
    await db.delete(sessions).where(eq(sessions.id, token));
    return null;
  }

  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.id, row.userId))
    .limit(1);
  return user ?? null;
}

/** Бросает 401-подобную ошибку, если пользователь не вошёл. */
export async function requireUser(): Promise<User> {
  const user = await getCurrentUser();
  if (!user) throw new AuthError();
  return user;
}

export class AuthError extends Error {
  constructor() {
    super("Не авторизован");
    this.name = "AuthError";
  }
}

export { AVATAR_COLORS } from "@/lib/auth-public";
