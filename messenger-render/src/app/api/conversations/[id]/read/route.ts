import { eq } from "drizzle-orm";
import { db } from "@/db";
import { conversationMembers } from "@/db/schema";
import { publish } from "@/lib/bus";
import { requireUser } from "@/lib/auth";
import { fail, ok } from "@/lib/http";
import { assertMember, markRead } from "@/lib/queries";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: Request, { params }: Params) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }

  const { id } = await params;
  if (!(await assertMember(id, user.id))) return fail("Доступ запрещён", 403);

  const at = await markRead(id, user.id);
  const members = await db
    .select()
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, id));

  publish({
    type: "read",
    recipients: members.map((m) => m.userId),
    payload: { conversationId: id, userId: user.id, at: at.toISOString() },
  });

  return ok({ ok: true, at: at.toISOString() });
}
