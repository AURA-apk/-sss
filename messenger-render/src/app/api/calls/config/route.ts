import { requireUser } from "@/lib/auth";
import { fail, ok } from "@/lib/http";
import { clientIp, rateLimit } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";

/**
 * ICE-серверы для WebRTC.
 *
 * .env:
 *   CALL_STUN_URLS=stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302
 *   CALL_TURN_URL=turn:turn.example.com:3478
 *   CALL_TURN_USER=***
 *   CALL_TURN_PASS=***
 *
 * Без TURN медиа идёт напрямую (работает в одной сети и при открытом NAT).
 * Для симметричных NAT/корпоративных сетей обязателен свой TURN —
 * тогда звонки пройдут и через него, с relay-режимом.
 */
export async function GET(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }

  const rl = rateLimit(`ice:${clientIp(req)}:${user.id}`, 120, 60_000);
  if (!rl.ok) return fail("Слишком много запросов", 429);

  const stun = (
    process.env.CALL_STUN_URLS ??
    "stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302"
  )
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((urls) => ({ urls }));

  const turnUrls = process.env.CALL_TURN_URL?.trim();
  const turnUser = process.env.CALL_TURN_USER;
  const turnPass = process.env.CALL_TURN_PASS;

  const turn =
    turnUrls && turnUser && turnPass
      ? [{ urls: turnUrls, username: turnUser, credential: turnPass }]
      : [];

  return ok({
    iceServers: [...stun, ...turn],
    turnConfigured: turn.length > 0,
  });
}
