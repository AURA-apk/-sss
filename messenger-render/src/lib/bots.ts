import { eq, inArray, ne } from "drizzle-orm";
import { db } from "@/db";
import { conversationMembers, messages, users, type User } from "@/db/schema";
import { hydrateMessages } from "@/lib/queries";
import { publish } from "@/lib/bus";
import type { MessageDTO } from "@/lib/types";

/** Боты-участники диалога (кроме отправителя). */
export async function botsInConversation(
  conversationId: string,
  excludeUserId: string
): Promise<User[]> {
  const members = await db
    .select({ userId: conversationMembers.userId })
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conversationId));
  if (!members.length) return [];

  const ids = members.map((m) => m.userId).filter((id) => id !== excludeUserId);
  if (!ids.length) return [];

  const rows = await db
    .select()
    .from(users)
    .where(inArray(users.id, ids));
  return rows.filter((u) => u.isBot);
}

/** Ответ бота от его имени: запись в лента + realtime-событие. */
export async function replyAsBot(
  conversationId: string,
  bot: User,
  text: string
): Promise<MessageDTO | null> {
  const body = text.slice(0, 4000).trim();
  if (!body) return null;

  const [row] = await db
    .insert(messages)
    .values({ conversationId, senderId: bot.id, body })
    .returning();

  await db
    .update(conversations_set())
    .set({ lastMessageAt: new Date() })
    .where(eq(conversations_set().id, conversationId));

  const [dto] = await hydrateMessages([row]);
  if (!dto) return null;

  const members = await db
    .select()
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conversationId));

  publish({
    type: "message:created",
    recipients: members.map((m) => m.userId),
    payload: { message: dto, conversationId },
  });

  return dto;
}

// маленький хелпер, чтобы не тянуть conversations в общий импорт-лист
import { conversations } from "@/db/schema";
function conversations_set() {
  return conversations;
}

/** Встроенный ассистент: отвечает на slash-команды. */
export function assistantReply(
  text: string,
  senderName: string,
  senderId: string
): string | null {
  const t = text.trim();
  if (!t.startsWith("/")) return null;
  const [cmd, ...rest] = t.split(/\s+/);
  const arg = rest.join(" ");

  switch (cmd) {
    case "/help":
      return [
        "Команды ассистента:",
        "/help — этот список",
        "/time — текущее время",
        "/echo <текст> — повторить текст",
        "/id — ваш идентификатор",
        "/sticker — случайный стикер",
      ].join("\n");
    case "/time":
      return `Сейчас: ${new Date().toLocaleString("ru-RU")}`;
    case "/echo":
      return arg || "Эхо молчит — напишите что-нибудь после /echo.";
    case "/id":
      return `${senderName}, ваш id: ${senderId}`;
    case "/sticker": {
      const pack = ["🎲", "🔥", "⚡️", "🎯", "🧩", "🚀", "🎧", "🛸"];
      return pack[Math.floor(Math.random() * pack.length)];
    }
    default:
      return `Неизвестная команда «${cmd}». Наберите /help.`;
  }
}

/** Вызов ботов после входящего сообщения. */
export async function dispatchBots(
  conversationId: string,
  incoming: MessageDTO
): Promise<void> {
  if (incoming.enc) return; // зашифрованное сообщение боты не читают

  const bots = await botsInConversation(conversationId, incoming.senderId);
  if (!bots.length) return;

  for (const bot of bots) {
    try {
      // 1) встроенный ассистент
      if (bot.username === "assistant" || bot.botDescription === "builtin") {
        const reply = assistantReply(
          incoming.body,
          incoming.senderName,
          incoming.senderId
        );
        if (reply) await replyAsBot(conversationId, bot, reply);
        continue;
      }

      // 2) внешний вебхук
      if (!bot.botWebhook) continue;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);

      const res = await fetch(bot.botWebhook, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          conversationId,
          message: incoming,
          bot: { id: bot.id, username: bot.username },
        }),
      });
      clearTimeout(timer);

      if (!res.ok) continue;
      const data = (await res.json().catch(() => null)) as {
        reply?: string;
      } | null;
      if (data?.reply) await replyAsBot(conversationId, bot, data.reply);
    } catch {
      /* недоступный вебхук не должен ломать отправку */
    }
  }
}
