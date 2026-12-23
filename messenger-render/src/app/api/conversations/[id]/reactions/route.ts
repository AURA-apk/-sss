import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { conversationMembers, messageReactions, messages } from "@/db/schema";
import { publish } from "@/lib/bus";
import { requireUser } from "@/lib/auth";
import { fail, ok, readBody } from "@/lib/http";
import { assertMember, hydrateMessages } from "@/lib/queries";
import { originRejected, sameOriginOk } from "@/lib/security";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const ALLOWED = [
  "👍","👎","❤️","🔥","😂","😮","😢","🙏","👏","✅",
  "😍","🤔","😎","🎉","🚀","⚡️","👋","🤝","💯","🥳",
];

/** Поставить / снять реакцию. */
export async function POST(req: Request, { params }: Params) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }
  if (!sameOriginOk(req)) return originRejected();

  const { id } = await params; // id диалога
  const body = await readBody<{ emoji?: string; messageId?: string }>(req);
  const emoji = body?.emoji ?? "";
  const messageId = body?.messageId ?? "";
  if (!ALLOWED.includes(emoji)) return fail("Недопустимый эмодзи");
  if (!messageId) return fail("Нет messageId");
  if (!(await assertMember(id, user.id))) return fail("Доступ запрещён", 403);

  const [msg] = await db
    .select()
    .from(messages)
    .where(eq(messages.id, messageId))
    .limit(1);
  if (!msg) return fail("Сообщение не найдено", 404);
  if (msg.conversationId !== id)
    return fail("Сообщение из другого диалога", 400);

  const key = and(
    eq(messageReactions.messageId, messageId),
    eq(messageReactions.userId, user.id),
    eq(messageReactions.emoji, emoji)
  );
  const existing = await db
    .select()
    .from(messageReactions)
    .where(key)
    .limit(1);

  if (existing.length) {
    await db.delete(messageReactions).where(key);
  } else {
    await db
      .insert(messageReactions)
      .values({ messageId, userId: user.id, emoji });
  }

  const [updated] = await db
    .select()
    .from(messages)
    .where(eq(messages.id, messageId))
    .limit(1);
  const [dto] = await hydrateMessages([updated]);
  if (!dto) return fail("Ошибка обработки", 500);

  const members = await db
    .select()
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, msg.conversationId));

  publish({
    type: "message:updated",
    recipients: members.map((m) => m.userId),
    payload: { message: dto, conversationId: msg.conversationId },
  });

  return ok({ message: dto, added: !existing.length });
}
