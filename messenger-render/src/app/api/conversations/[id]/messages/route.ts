import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { calls, conversationMembers, conversations, messages } from "@/db/schema";
import { publish } from "@/lib/bus";
import { requireUser } from "@/lib/auth";
import { fail, ok, readBody } from "@/lib/http";
import {
  assertMember,
  hydrateMessages,
  listMessages,
  markRead,
} from "@/lib/queries";
import { toCallDTO } from "@/lib/calls";
import { dispatchBots } from "@/lib/bots";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Params) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }

  const { id } = await params;
  if (!(await assertMember(id, user.id))) return fail("Доступ запрещён", 403);

  const { searchParams } = new URL(req.url);
  const limit = Math.min(Number(searchParams.get("limit")) || 100, 200);

  const [items, peerRows, callRows, conv] = await Promise.all([
    listMessages(id, limit),
    db
      .select()
      .from(conversationMembers)
      .where(eq(conversationMembers.conversationId, id)),
    db
      .select()
      .from(calls)
      .where(eq(calls.conversationId, id))
      .orderBy(asc(calls.startedAt))
      .limit(50),
    db
      .select()
      .from(conversations)
      .where(eq(conversations.id, id))
      .limit(1),
  ]);

  const mine = peerRows.find((p) => p.userId === user.id);
  const theirs = peerRows.find((p) => p.userId !== user.id);

  return ok({
    messages: items,
    calls: callRows.map(toCallDTO),
    participants: peerRows.map((p) => p.userId),
    type: conv[0]?.type ?? "direct",
    e2eEnabled: conv[0]?.e2eEnabled ?? false,
    title: conv[0]?.title ?? null,
    myLastRead: (mine?.lastReadAt ?? new Date(0)).toISOString(),
    theirLastRead: (theirs?.lastReadAt ?? new Date(0)).toISOString(),
  });
}

type Body = {
  body?: string;
  imageUrl?: string | null;
  enc?: string | null;
  replyToId?: string | null;
  clientId?: string | null;
};

export async function POST(req: Request, { params }: Params) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }

  const { id } = await params;
  if (!(await assertMember(id, user.id))) return fail("Доступ запрещён", 403);

  const body = await readBody<Body>(req);
  const text = (body?.body ?? "").slice(0, 4000).trim();
  const imageUrl =
    typeof body?.imageUrl === "string" && body.imageUrl.startsWith("/")
      ? body.imageUrl
      : null;
  const enc =
    typeof body?.enc === "string" && body.enc.length > 0
      ? body.enc.slice(0, 20000)
      : null;
  const replyToId =
    typeof body?.replyToId === "string" && body.replyToId
      ? body.replyToId
      : null;
  const clientId =
    typeof body?.clientId === "string" && body.clientId
      ? body.clientId.slice(0, 64)
      : null;

  if (!text && !imageUrl && !enc) return fail("Сообщение пустое");

  // ответ должен указывать на сообщение того же диалога
  if (replyToId) {
    const [target] = await db
      .select({ id: messages.id, conversationId: messages.conversationId })
      .from(messages)
      .where(eq(messages.id, replyToId))
      .limit(1);
    if (!target || target.conversationId !== id)
      return fail("Нельзя ответить на это сообщение");
  }

  const insert = await db
    .insert(messages)
    .values({
      conversationId: id,
      senderId: user.id,
      body: text,
      imageUrl,
      enc,
      replyToId,
      clientId,
    })
    .onConflictDoNothing()
    .returning();

  // повторная отправка из офлайн-очереди → возвращаем уже сохранённое
  let row = insert[0];
  if (!row && clientId) {
    const [existing] = await db
      .select()
      .from(messages)
      .where(
        eq(messages.clientId, clientId)
      )
      .limit(1);
    row = existing;
  }
  if (!row) return fail("Не удалось сохранить сообщение", 500);

  await db
    .update(conversations)
    .set({ lastMessageAt: row.createdAt })
    .where(eq(conversations.id, id));

  const [dto] = await hydrateMessages([row]);
  if (!dto) return fail("Ошибка обработки", 500);

  const members = await db
    .select()
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, id));

  publish({
    type: "message:created",
    recipients: members.map((m) => m.userId),
    payload: { message: dto, conversationId: id },
  });

  // боты отвечают асинхронно, не блокируя отправку
  void dispatchBots(id, dto);

  return ok({ message: dto }, 201);
}
