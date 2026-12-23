import { eq } from "drizzle-orm";
import { db } from "@/db";
import { conversationMembers } from "@/db/schema";
import { publish } from "@/lib/bus";
import { requireUser } from "@/lib/auth";
import { fail, ok, readBody } from "@/lib/http";
import { assertMember } from "@/lib/queries";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Индикатор «печатает…»: рассылается собеседнику в реальном времени. */
export async function POST(req: Request, { params }: Params) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }

  const { id } = await params;
  if (!(await assertMember(id, user.id))) return fail("Доступ запрещён", 403);

  const body = await readBody<{ isTyping?: boolean }>(req);
  const isTyping = body?.isTyping !== false;

  const members = await db
    .select()
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, id));

  publish({
    type: "typing",
    recipients: members.map((m) => m.userId),
    payload: { conversationId: id, userId: user.id, isTyping },
  });

  return ok({ ok: true });
}
