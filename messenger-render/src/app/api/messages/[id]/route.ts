import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { conversationMembers, messages } from "@/db/schema";
import { publish } from "@/lib/bus";
import { requireUser } from "@/lib/auth";
import { fail, ok, readBody } from "@/lib/http";
import { assertMember, hydrateMessages } from "@/lib/queries";
import { originRejected, sameOriginOk } from "@/lib/security";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

async function broadcast(message: typeof messages.$inferSelect) {
  const members = await db
    .select()
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, message.conversationId));
  const [dto] = await hydrateMessages([message]);
  if (!dto) return;
  publish({
    type: "message:updated",
    recipients: members.map((m) => m.userId),
    payload: { message: dto, conversationId: message.conversationId },
  });
}

type Patch = { body?: string; enc?: string | null };

/** Редактирование своего сообщения (текст или перешифровка E2EE). */
export async function PATCH(req: Request, { params }: Params) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }
  if (!sameOriginOk(req)) return originRejected();

  const { id } = await params;
  const body = await readBody<Patch>(req);
  if (!body) return fail("Некорректный запрос");

  const [row] = await db
    .select()
    .from(messages)
    .where(eq(messages.id, id))
    .limit(1);
  if (!row) return fail("Сообщение не найдено", 404);
  if (row.senderId !== user.id) return fail("Можно править своё", 403);
  if (row.deleted) return fail("Сообщение удалено", 400);
  if (!(await assertMember(row.conversationId, user.id)))
    return fail("Доступ запрещён", 403);

  const patch: Partial<typeof messages.$inferInsert> = { editedAt: new Date() };

  if (body.enc !== undefined) {
    patch.enc = body.enc ? String(body.enc).slice(0, 20000) : null;
    patch.body = "";
  } else if (typeof body.body === "string") {
    const text = body.body.slice(0, 4000).trim();
    if (!text) return fail("Пустое сообщение");
    patch.body = text;
    patch.enc = null;
  } else {
    return fail("Нечего менять");
  }

  const [updated] = await db
    .update(messages)
    .set(patch)
    .where(and(eq(messages.id, id), eq(messages.senderId, user.id)))
    .returning();

  await broadcast(updated);
  return ok({ message: (await hydrateMessages([updated]))[0] });
}

/** Удалить можно только своё сообщение — оно помечается как удалённое. */
export async function DELETE(_req: Request, { params }: Params) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }

  const { id } = await params;
  const [row] = await db
    .select()
    .from(messages)
    .where(eq(messages.id, id))
    .limit(1);

  if (!row) return fail("Сообщение не найдено", 404);
  if (row.senderId !== user.id) return fail("Можно удалять только своё", 403);
  if (!(await assertMember(row.conversationId, user.id)))
    return fail("Доступ запрещён", 403);

  const [updated] = await db
    .update(messages)
    .set({ deleted: true, body: "", imageUrl: null, enc: null })
    .where(and(eq(messages.id, id), eq(messages.senderId, user.id)))
    .returning();

  await broadcast(updated);

  const members = await db
    .select()
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, row.conversationId));
  const [dto] = await hydrateMessages([updated]);
  if (dto) {
    publish({
      type: "message:deleted",
      recipients: members.map((m) => m.userId),
      payload: { message: dto, conversationId: row.conversationId },
    });
  }

  return ok({ ok: true });
}
