import { eq } from "drizzle-orm";
import { db } from "@/db";
import { calls, conversationMembers } from "@/db/schema";
import { publish } from "@/lib/bus";
import { requireUser } from "@/lib/auth";
import { fail, ok, readBody } from "@/lib/http";
import { assertMember } from "@/lib/queries";
import { clientIp, rateLimit } from "@/lib/ratelimit";
import { originRejected, sameOriginOk } from "@/lib/security";
import { toCallDTO } from "@/lib/calls";

export const dynamic = "force-dynamic";

type Body = { conversationId?: string; kind?: string };

/** Создать звонок (вызывающая сторона). */
export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }
  if (!sameOriginOk(req)) return originRejected();

  const rl = rateLimit(`call-create:${clientIp(req)}:${user.id}`, 30, 60_000);
  if (!rl.ok) return fail("Слишком много звонков, подождите", 429);

  const body = await readBody<Body>(req);
  const conversationId = body?.conversationId ?? "";
  const kind = body?.kind === "video" ? "video" : "audio";

  if (!conversationId) return fail("Нет conversationId");
  if (!(await assertMember(conversationId, user.id)))
    return fail("Доступ запрещён", 403);

  const [row] = await db
    .insert(calls)
    .values({ conversationId, callerId: user.id, kind, status: "ringing" })
    .returning();

  const members = await db
    .select()
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conversationId));

  publish({
    type: "call:signal",
    recipients: members.map((m) => m.userId),
    payload: { event: "created", conversationId, call: toCallDTO(row) },
  });

  return ok({ call: toCallDTO(row) }, 201);
}
