import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { conversationMembers, conversations, users } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { fail, ok, readBody } from "@/lib/http";
import { assertMember } from "@/lib/queries";
import { originRejected, sameOriginOk } from "@/lib/security";

export const dynamic = "force-dynamic";

const KEY_RE = /^[A-Za-z0-9+/=_-]{16,512}$/;

/**
 * E2EE: сервер хранит только публичные ключи (SPKI base64).
 * Общий ключ диалога выводится на клиенте из ECDH — сервер его не видит.
 * Честное ограничение: распределение ключей идёт через сервер, поэтому
 * без сверки отпечатка ключа в профиле возможен MITM со стороны сервера.
 */
export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }
  if (!sameOriginOk(req)) return originRejected();

  const body = await readBody<{ publicKey?: string }>(req);
  const publicKey = (body?.publicKey ?? "").trim();
  if (!KEY_RE.test(publicKey)) return fail("Некорректный публичный ключ");

  await db
    .update(users)
    .set({ e2ePublicKey: publicKey })
    .where(eq(users.id, user.id));

  return ok({ ok: true });
}

/** Публичные ключи участников диалога. */
export async function GET(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }

  const { searchParams } = new URL(req.url);
  const conversationId = searchParams.get("conversationId") ?? "";
  if (!conversationId) return fail("Нет conversationId");
  if (!(await assertMember(conversationId, user.id)))
    return fail("Доступ запрещён", 403);

  const members = await db
    .select()
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conversationId));
  const ids = members.map((m) => m.userId);

  const rows = await db
    .select({
      id: users.id,
      username: users.username,
      e2ePublicKey: users.e2ePublicKey,
    })
    .from(users)
    .where(inArray(users.id, ids));

  const [conv] = await db
    .select({ e2eEnabled: conversations.e2eEnabled })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);

  return ok({
    e2eEnabled: conv?.e2eEnabled ?? false,
    keys: rows.map((r) => ({
      userId: r.id,
      username: r.username,
      publicKey: r.e2ePublicKey,
    })),
  });
}
