import { eq } from "drizzle-orm";
import { db } from "@/db";
import { conversationMembers } from "@/db/schema";
import { publish } from "@/lib/bus";
import { requireUser } from "@/lib/auth";
import { fail, ok, readBody } from "@/lib/http";
import { assertMember } from "@/lib/queries";
import { clientIp, rateLimit } from "@/lib/ratelimit";
import { originRejected, sameOriginOk } from "@/lib/security";

export const dynamic = "force-dynamic";

const EVENTS = [
  "offer",
  "answer",
  "ice",
  "accept",
  "reject",
  "cancel",
  "end",
  "busy",
  "mute",
  "unmute",
  "camera",
] as const;

type Body = {
  conversationId?: string;
  event?: string;
  data?: Record<string, unknown>;
};

/**
 * Сигнализация WebRTC: SDP/ICE уходят через тот же realtime-канал,
 * что и сообщения. Медиа между участниками идёт напрямую (P2P)
 * и шифруется DTLS-SRTP — сервер видит только сигнальные метаданные.
 */
export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }
  if (!sameOriginOk(req)) return originRejected();

  const rl = rateLimit(`signal:${clientIp(req)}:${user.id}`, 600, 60_000);
  if (!rl.ok) return fail("Слишком много сигнальных запросов", 429);

  const body = await readBody<Body>(req);
  const conversationId = body?.conversationId ?? "";
  const event = (body?.event ?? "") as (typeof EVENTS)[number];
  const data = (body?.data ?? {}) as Record<string, unknown>;

  if (!conversationId) return fail("Нет conversationId");
  if (!EVENTS.includes(event)) return fail("Недопустимое событие");
  if (!(await assertMember(conversationId, user.id)))
    return fail("Доступ запрещён", 403);

  // SDP и кандидаты не должны раздуваться
  const size = JSON.stringify(data).length;
  if (size > 64 * 1024) return fail("Слишком большой пакет сигнализации");

  const members = await db
    .select()
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conversationId));

  publish({
    type: "call:signal",
    recipients: members.map((m) => m.userId),
    payload: {
      event,
      conversationId,
      from: user.id,
      callId: typeof data.callId === "string" ? data.callId : null,
      data,
    },
  });

  return ok({ ok: true });
}
