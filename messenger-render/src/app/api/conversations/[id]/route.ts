import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { conversationMembers, conversations, users } from "@/db/schema";
import { publish } from "@/lib/bus";
import { requireUser } from "@/lib/auth";
import { fail, ok, readBody } from "@/lib/http";
import { assertMember, listMessages, toPublicUser } from "@/lib/queries";
import { originRejected, sameOriginOk } from "@/lib/security";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Информация о диалоге + участники. */
export async function GET(_req: Request, { params }: Params) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }

  const { id } = await params;
  if (!(await assertMember(id, user.id))) return fail("Доступ запрещён", 403);

  const [conv] = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, id))
    .limit(1);
  if (!conv) return fail("Диалог не найден", 404);

  const members = await db
    .select()
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, id));
  const memberUsers = await db
    .select()
    .from(users)
    .where(inArray(users.id, members.map((m) => m.userId)));

  const roleOf = new Map(members.map((m) => [m.userId, m]));

  return ok({
    conversation: {
      id: conv.id,
      type: conv.type,
      title: conv.title,
      avatarUrl: conv.avatarUrl,
      e2eEnabled: conv.e2eEnabled,
      memberCount: members.length,
    },
    members: memberUsers.map((u) => ({
      ...toPublicUser(u),
      role: roleOf.get(u.id)?.role ?? "member",
      muted: roleOf.get(u.id)?.muted ?? false,
    })),
    messages: (await listMessages(id, 30)).slice(-30),
  });
}

type Patch = {
  title?: string;
  muted?: boolean;
  e2eEnabled?: boolean;
  addMemberIds?: string[];
  leave?: boolean;
};

/** Переименование, тишина, добавление участников, выход, E2EE. */
export async function PATCH(req: Request, { params }: Params) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }
  if (!sameOriginOk(req)) return originRejected();

  const { id } = await params;
  const myRole = await db
    .select()
    .from(conversationMembers)
    .where(
      and(
        eq(conversationMembers.conversationId, id),
        eq(conversationMembers.userId, user.id)
      )
    )
    .limit(1);
  if (!myRole.length) return fail("Доступ запрещён", 403);

  const body = await readBody<Patch>(req);
  if (!body) return fail("Некорректный запрос");

  const members = await db
    .select()
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, id));
  const memberIds = members.map((m) => m.userId);

  const broadcast = () =>
    publish({
      type: "conversation:updated",
      recipients: memberIds,
      payload: { conversationId: id },
    });

  /* выход из диалога */
  if (body.leave) {
    if (myRole[0].role === "owner" && members.length > 1) {
      // передаём ownership, чтобы диалог не осиротел
      const nextOwner = members.find((m) => m.userId !== user.id);
      if (nextOwner) {
        await db
          .update(conversationMembers)
          .set({ role: "owner" })
          .where(
            and(
              eq(conversationMembers.conversationId, id),
              eq(conversationMembers.userId, nextOwner.userId)
            )
          );
      }
    }
    await db
      .delete(conversationMembers)
      .where(
        and(
          eq(conversationMembers.conversationId, id),
          eq(conversationMembers.userId, user.id)
        )
      );
    publish({
      type: "conversation:updated",
      recipients: memberIds.filter((m) => m !== user.id),
      payload: { conversationId: id },
    });
    return ok({ ok: true, left: true });
  }

  /* тишина */
  if (typeof body.muted === "boolean") {
    await db
      .update(conversationMembers)
      .set({ muted: body.muted })
      .where(
        and(
          eq(conversationMembers.conversationId, id),
          eq(conversationMembers.userId, user.id)
        )
      );
    return ok({ ok: true, muted: body.muted });
  }

  /* переименование / E2EE — только для групп, право админа */
  if (body.title !== undefined || body.e2eEnabled !== undefined) {
    const isGroup = await db
      .select({ type: conversations.type })
      .from(conversations)
      .where(eq(conversations.id, id))
      .limit(1);
    const privileged =
      isGroup[0]?.type !== "direct" ? myRole[0].role !== "member" : true;
    if (!privileged) return fail("Нет прав администратора", 403);

    const patch: Partial<typeof conversations.$inferInsert> = {};
    if (body.title !== undefined) {
      const t = body.title.trim();
      if (t.length < 2 || t.length > 60) return fail("Название: 2–60 символов");
      patch.title = t;
    }
    if (typeof body.e2eEnabled === "boolean")
      patch.e2eEnabled = body.e2eEnabled;

    await db.update(conversations).set(patch).where(eq(conversations.id, id));
    broadcast();
    return ok({ ok: true });
  }

  /* добавление участников */
  if (body.addMemberIds?.length) {
    const isDirect = await db
      .select({ type: conversations.type })
      .from(conversations)
      .where(eq(conversations.id, id))
      .limit(1);
    if (isDirect[0]?.type === "direct")
      return fail("В личный диалог участников не добавить", 400);
    if (myRole[0].role === "member")
      return fail("Нет прав администратора", 403);

    const toAdd = body.addMemberIds
      .filter((uid) => !memberIds.includes(uid))
      .slice(0, 100);
    if (!toAdd.length) return ok({ ok: true, added: 0 });

    const exist = await db
      .select({ id: users.id })
      .from(users)
      .where(inArray(users.id, toAdd));
    if (exist.length !== toAdd.length)
      return fail("Некоторые участники не найдены", 404);

    await db.insert(conversationMembers).values(
      toAdd.map((uid) => ({
        conversationId: id,
        userId: uid,
        role: "member" as const,
      }))
    );

    publish({
      type: "conversation:updated",
      recipients: [...memberIds, ...toAdd],
      payload: { conversationId: id },
    });
    return ok({ ok: true, added: toAdd.length });
  }

  return fail("Нечего менять");
}

export async function DELETE() {
  return fail("Используйте PATCH с leave", 405);
}
