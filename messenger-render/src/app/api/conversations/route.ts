import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { conversationMembers, conversations, users } from "@/db/schema";
import { publish } from "@/lib/bus";
import { requireUser } from "@/lib/auth";
import { fail, ok, readBody } from "@/lib/http";
import {
  ensureDirectConversation,
  listConversations,
  markRead,
} from "@/lib/queries";
import { clientIp, rateLimit } from "@/lib/ratelimit";
import { originRejected, sameOriginOk } from "@/lib/security";
import { toPublicUser } from "@/lib/queries";

export const dynamic = "force-dynamic";

export async function GET() {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }
  const items = await listConversations(user.id);
  return ok({ conversations: items });
}

type Body = {
  username?: string;
  type?: "direct" | "group" | "channel";
  title?: string;
  memberIds?: string[];
};

/** Создать прямой диалог по логину либо группу по списку участников. */
export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }
  if (!sameOriginOk(req)) return originRejected();

  const rl = rateLimit(`conv-create:${clientIp(req)}:${user.id}`, 30, 60_000);
  if (!rl.ok) return fail("Слишком часто создаёте диалоги", 429);

  const body = await readBody<Body>(req);

  /* ——— группа ——— */
  if (body?.type === "group" || body?.type === "channel") {
    const title = (body.title ?? "").trim();
    const memberIds = Array.from(
      new Set((body.memberIds ?? []).filter((id) => typeof id === "string"))
    );

    if (title.length < 2 || title.length > 60)
      return fail("Название группы: 2–60 символов");
    if (memberIds.length === 0)
      return fail("Добавьте хотя бы одного участника");
    if (memberIds.length > 499) return fail("Максимум 500 участников");
    if (memberIds.includes(user.id)) return fail("Вы уже в группе");

    const found = await db
      .select({ id: users.id })
      .from(users)
      .where(inArray(users.id, memberIds));
    if (found.length !== memberIds.length)
      return fail("Некоторые участники не найдены", 404);

    const [conv] = await db
      .insert(conversations)
      .values({
        type: body.type,
        title,
        createdBy: user.id,
      })
      .returning();

    await db.insert(conversationMembers).values([
      { conversationId: conv.id, userId: user.id, role: "owner" },
      ...memberIds.map((id) => ({
        conversationId: conv.id,
        userId: id,
        role: "member" as const,
      })),
    ]);

    publish({
      type: "conversation:updated",
      recipients: [user.id, ...memberIds],
      payload: { conversationId: conv.id },
    });

    const participants = await db
      .select()
      .from(users)
      .where(inArray(users.id, [user.id, ...memberIds]));

    return ok(
      {
        conversationId: conv.id,
        type: conv.type,
        title: conv.title,
        members: participants.map(toPublicUser),
      },
      201
    );
  }

  /* ——— прямой диалог ——— */
  const username = (body?.username ?? "").trim();
  if (!username) return fail("Укажите логин собеседника");

  const { searchUsers } = await import("@/lib/queries");
  const found = await searchUsers(username, user.id, 10);
  const exact =
    found.find((u) => u.username.toLowerCase() === username.toLowerCase()) ??
    found[0];
  if (!exact) return fail("Пользователь не найден", 404);

  const conversationId = await ensureDirectConversation(user.id, exact.id);
  await markRead(conversationId, user.id);

  publish({
    type: "conversation:updated",
    recipients: [exact.id],
    payload: { conversationId },
  });

  return ok({ conversationId, peer: exact }, 201);
}

/** Отметить диалог прочитанным из списка. */
export async function PATCH(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }
  const body = await readBody<{ conversationId?: string }>(req);
  if (!body?.conversationId) return fail("Нет conversationId");
  await markRead(body.conversationId, user.id);
  const rows = await db
    .select()
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, body.conversationId));
  publish({
    type: "read",
    recipients: rows.map((r) => r.userId),
    payload: { conversationId: body.conversationId, userId: user.id },
  });
  return ok({ ok: true });
}
