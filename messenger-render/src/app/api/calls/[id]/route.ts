import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { calls, conversationMembers } from "@/db/schema";
import { publish } from "@/lib/bus";
import { requireUser } from "@/lib/auth";
import { fail, ok, readBody } from "@/lib/http";
import { toCallDTO } from "@/lib/calls";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const ALLOWED = ["answered", "ended", "declined", "missed", "failed"];

/** Переходы статуса звонка: принято / завершено / отклонено / не отвечено. */
export async function PATCH(req: Request, { params }: Params) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }

  const { id } = await params;
  const body = await readBody<{ status?: string }>(req);
  const status = body?.status ?? "";
  if (!ALLOWED.includes(status)) return fail("Недопустимый статус");

  const [existing] = await db
    .select()
    .from(calls)
    .where(eq(calls.id, id))
    .limit(1);
  if (!existing) return fail("Звонок не найден", 404);

  const member = await db
    .select()
    .from(conversationMembers)
    .where(
      and(
        eq(conversationMembers.conversationId, existing.conversationId),
        eq(conversationMembers.userId, user.id)
      )
    )
    .limit(1);
  if (!member.length) return fail("Доступ запрещён", 403);

  const patch: Partial<typeof calls.$inferInsert> = {};

  if (status === "answered") {
    if (existing.status === "answered") return ok({ call: toCallDTO(existing) });
    patch.status = "answered";
    patch.answeredAt = new Date();
  } else {
    const now = new Date();
    patch.status = status;
    patch.endedAt = now;
    if (existing.answeredAt) {
      patch.durationSec = Math.max(
        0,
        Math.round((now.getTime() - existing.answeredAt.getTime()) / 1000)
      );
    } else {
      patch.durationSec = 0;
    }
  }

  const [updated] = await db
    .update(calls)
    .set(patch)
    .where(eq(calls.id, id))
    .returning();

  const members = await db
    .select()
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, existing.conversationId));

  publish({
    type: "call:signal",
    recipients: members.map((m) => m.userId),
    payload: {
      event: status === "answered" ? "answered" : "state",
      conversationId: existing.conversationId,
      call: toCallDTO(updated),
    },
  });

  return ok({ call: toCallDTO(updated) });
}

/** Удалить журнал звонков нельзя — доступ только на чтение через ленту. */
export async function DELETE() {
  return fail("Используйте PATCH для статуса", 405);
}
