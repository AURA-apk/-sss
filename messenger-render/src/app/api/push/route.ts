import { eq } from "drizzle-orm";
import { db } from "@/db";
import { pushSubscriptions, users } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { fail, ok, readBody } from "@/lib/http";
import { originRejected, sameOriginOk } from "@/lib/security";
import * as webpush from "web-push";

export const dynamic = "force-dynamic";

const VAPID_SUBJECT = process.env.VAPID_SUBJECT || "mailto:admin@example.com";

function pushReady(): boolean {
  return !!(
    process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY
  );
}

function ensureVapid() {
  if (!pushReady()) return false;
  webpush.setVapidDetails(
    VAPID_SUBJECT,
    process.env.VAPID_PUBLIC_KEY!,
    process.env.VAPID_PRIVATE_KEY!
  );
  return true;
}

/** Ключ VAPID для клиента + статус push. */
export async function GET() {
  try {
    await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }
  return ok({
    enabled: pushReady(),
    publicKey: process.env.VAPID_PUBLIC_KEY ?? null,
  });
}

type Sub = {
  endpoint?: string;
  keys?: { p256dh?: string; auth?: string };
  enabled?: boolean;
  preview?: boolean;
};

/** Сохранить подписку или переключить настройки уведомлений. */
export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }
  if (!sameOriginOk(req)) return originRejected();

  const body = await readBody<Sub>(req);
  if (!body) return fail("Некорректный запрос");

  // настройки уведомлений без подписки
  if (body.enabled !== undefined || body.preview !== undefined) {
    const patch: Partial<typeof users.$inferInsert> = {};
    if (typeof body.enabled === "boolean") patch.pushEnabled = body.enabled;
    if (typeof body.preview === "boolean") patch.pushPreview = body.preview;
    await db.update(users).set(patch).where(eq(users.id, user.id));
  }

  if (body.endpoint && body.keys?.p256dh && body.keys?.auth) {
    if (!pushReady())
      return fail("Push не настроен: задайте VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY", 501);
    await db
      .insert(pushSubscriptions)
      .values({
        endpoint: body.endpoint,
        userId: user.id,
        p256dh: body.keys.p256dh,
        auth: body.keys.auth,
      })
      .onConflictDoUpdate({
        target: pushSubscriptions.endpoint,
        set: { userId: user.id, p256dh: body.keys.p256dh, auth: body.keys.auth },
      });
  }

  return ok({ ok: true, pushEnabled: pushReady() });
}

/** Удалить подписку (выход с устройства). */
export async function DELETE(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }
  const body = await readBody<{ endpoint?: string }>(req);
  if (!body?.endpoint) return fail("Нет endpoint");
  await db
    .delete(pushSubscriptions)
    .where(eq(pushSubscriptions.endpoint, body.endpoint));
  void user;
  return ok({ ok: true });
}

/** Рассылка push (вызывается из шины при новом сообщении). */
export async function sendPushToUser(
  userId: string,
  payload: { title: string; body: string; tag?: string; url?: string }
): Promise<number> {
  if (!pushReady()) return 0;

  const [user, subs] = await Promise.all([
    db.select().from(users).where(eq(users.id, userId)).limit(1),
    db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, userId)),
  ]);
  if (!user[0]?.pushEnabled || !subs.length) return 0;

  const body = user[0].pushPreview ? payload.body : "Новое сообщение";
  ensureVapid();

  let sent = 0;
  for (const s of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify({ ...payload, body }),
        { TTL: 60 * 60, urgency: "high" }
      );
      sent++;
    } catch (err) {
      const status = (err as { statusCode?: number })?.statusCode;
      if (status === 404 || status === 410) {
        await db
          .delete(pushSubscriptions)
          .where(eq(pushSubscriptions.endpoint, s.endpoint));
      }
    }
  }
  return sent;
}
