import { and, asc, desc, eq, ilike, inArray, ne, or, sql } from "drizzle-orm";
import { db, pool } from "@/db";
import {
  conversationMembers,
  conversations,
  messageReactions,
  messages,
  users,
  type User,
} from "@/db/schema";
import { isOnline, getLastSeen } from "@/lib/bus";
import type {
  ConversationDTO,
  ConversationType,
  LastMessage,
  MessageDTO,
  PublicUser,
  ReactionGroup,
  ReplyPreview,
} from "@/lib/types";

export function toPublicUser(user: User): PublicUser {
  const live = getLastSeen(user.id);
  const ts = live ?? user.lastSeenAt?.getTime() ?? null;
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    color: user.color,
    avatarUrl: user.avatarUrl,
    online: isOnline(user.id),
    lastSeenAt: ts ? new Date(ts).toISOString() : null,
    isBot: user.isBot,
  };
}

type MessageRow = typeof messages.$inferSelect;

/** Собирает DTO сообщений: автор, ответ, реакции — одним батчем. */
export async function hydrateMessages(rows: MessageRow[]): Promise<MessageDTO[]> {
  if (!rows.length) return [];

  const ids = rows.map((r) => r.id);
  const senderIds = Array.from(new Set(rows.map((r) => r.senderId)));
  const replyIds = Array.from(
    new Set(rows.map((r) => r.replyToId).filter((v): v is string => !!v))
  );

  // сначала цитаты — чтобы в выборку авторов попали и их отправители
  const replyTargets = replyIds.length
    ? await db.select().from(messages).where(inArray(messages.id, replyIds))
    : ([] as MessageRow[]);

  const allSenderIds = Array.from(
    new Set([...senderIds, ...replyTargets.map((r) => r.senderId)])
  );

  const [senders, reactions] = await Promise.all([
    allSenderIds.length
      ? db.select().from(users).where(inArray(users.id, allSenderIds))
      : Promise.resolve([] as User[]),
    db
      .select()
      .from(messageReactions)
      .where(inArray(messageReactions.messageId, ids)),
  ]);

  const senderMap = new Map(senders.map((u) => [u.id, u]));
  const replyMap = new Map(replyTargets.map((m) => [m.id, m]));

  const byMessage = new Map<string, { emoji: string; userId: string }[]>();
  for (const r of reactions) {
    const list = byMessage.get(r.messageId) ?? [];
    list.push({ emoji: r.emoji, userId: r.userId });
    byMessage.set(r.messageId, list);
  }

  const out = rows.map((row) => {
    const sender = senderMap.get(row.senderId);
    const replyRow = row.replyToId ? replyMap.get(row.replyToId) : undefined;
    const replySender = replyRow ? senderMap.get(replyRow.senderId) : undefined;

    const groups = new Map<string, ReactionGroup>();
    for (const r of byMessage.get(row.id) ?? []) {
      const g = groups.get(r.emoji) ?? { emoji: r.emoji, userIds: [], mine: false };
      g.userIds.push(r.userId);
      groups.set(r.emoji, g);
    }

    const replyTo: ReplyPreview | null = replyRow
      ? {
          id: replyRow.id,
          senderId: replyRow.senderId,
          senderName:
            replySender?.displayName ?? senderMap.get(replyRow.senderId)?.displayName ?? "Удалённое",
          body: replyRow.deleted ? "" : replyRow.body,
          imageUrl: replyRow.deleted ? null : replyRow.imageUrl,
          deleted: replyRow.deleted,
        }
      : null;

    return {
      id: row.id,
      conversationId: row.conversationId,
      senderId: row.senderId,
      senderName: sender?.displayName ?? "Неизвестный",
      senderColor: sender?.color ?? "#8B93A3",
      body: row.body,
      imageUrl: row.imageUrl,
      enc: row.enc,
      replyToId: row.replyToId,
      replyTo,
      editedAt: row.editedAt?.toISOString() ?? null,
      clientId: row.clientId,
      deleted: row.deleted,
      createdAt: row.createdAt.toISOString(),
      reactions: Array.from(groups.values()),
    };
  });

  return out;
}

/** Сообщения диалога (последние limit, в хронологическом порядке). */
export async function listMessages(
  conversationId: string,
  limit = 100
): Promise<MessageDTO[]> {
  const rows = await db
    .select()
    .from(messages)
    .where(eq(messages.conversationId, conversationId))
    .orderBy(desc(messages.createdAt))
    .limit(limit);
  return hydrateMessages(rows.reverse());
}

/** Превью цитаты для списка диалогов. */
async function lastMessagesByConversation(
  ids: string[]
): Promise<Map<string, LastMessage>> {
  const map = new Map<string, LastMessage>();
  if (!ids.length) return map;
  const { rows } = await pool.query<{
    conversation_id: string;
    id: string;
    sender_id: string;
    body: string;
    image_url: string | null;
    deleted: boolean;
    created_at: Date;
  }>(
    `select distinct on (conversation_id)
       conversation_id, id, sender_id, body, image_url, deleted, created_at
     from messages
     where conversation_id = any($1::uuid[])
     order by conversation_id, created_at desc`,
    [ids]
  );
  for (const r of rows) {
    map.set(r.conversation_id, {
      id: r.id,
      body: r.body,
      imageUrl: r.image_url,
      deleted: r.deleted,
      senderId: r.sender_id,
      createdAt: new Date(r.created_at).toISOString(),
    });
  }
  return map;
}

async function unreadByConversation(
  userId: string,
  ids: string[]
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (!ids.length) return map;
  const { rows } = await pool.query<{
    conversation_id: string;
    count: string;
  }>(
    `select m.conversation_id, count(*)::text as count
     from messages m
     join conversation_members cm
       on cm.conversation_id = m.conversation_id and cm.user_id = $1
     where m.conversation_id = any($2::uuid[])
       and m.sender_id <> $1
       and m.created_at > cm.last_read_at
       and m.deleted = false
       and cm.muted = false
     group by m.conversation_id`,
    [userId, ids]
  );
  for (const r of rows) map.set(r.conversation_id, Number(r.count));
  return map;
}

/** id всех диалогов пользователя. */
export async function conversationIdsOf(userId: string): Promise<string[]> {
  const rows = await db
    .select({ conversationId: conversationMembers.conversationId })
    .from(conversationMembers)
    .where(eq(conversationMembers.userId, userId));
  return rows.map((r) => r.conversationId);
}

export async function assertMember(
  conversationId: string,
  userId: string
): Promise<boolean> {
  const rows = await db
    .select()
    .from(conversationMembers)
    .where(
      and(
        eq(conversationMembers.conversationId, conversationId),
        eq(conversationMembers.userId, userId)
      )
    )
    .limit(1);
  return rows.length > 0;
}

export async function myMembership(
  conversationId: string,
  userId: string
): Promise<typeof conversationMembers.$inferSelect | null> {
  const rows = await db
    .select()
    .from(conversationMembers)
    .where(
      and(
        eq(conversationMembers.conversationId, conversationId),
        eq(conversationMembers.userId, userId)
      )
    )
    .limit(1);
  return rows[0] ?? null;
}

/** Полный список диалогов: прямые, группы, каналы. */
export async function listConversations(
  userId: string
): Promise<ConversationDTO[]> {
  const memberships = await db
    .select()
    .from(conversationMembers)
    .where(eq(conversationMembers.userId, userId));

  if (!memberships.length) return [];
  const ids = memberships.map((m) => m.conversationId);

  const [convRows, allMembers, lastMap, unreadMap] = await Promise.all([
    db.select().from(conversations).where(inArray(conversations.id, ids)),
    db
      .select()
      .from(conversationMembers)
      .where(inArray(conversationMembers.conversationId, ids)),
    lastMessagesByConversation(ids),
    unreadByConversation(userId, ids),
  ]);

  const memberIds = Array.from(new Set(allMembers.map((m) => m.userId)));
  const userRows = memberIds.length
    ? await db.select().from(users).where(inArray(users.id, memberIds))
    : [];
  const userMap = new Map(userRows.map((u) => [u.id, u]));

  const mineMap = new Map(memberships.map((m) => [m.conversationId, m]));
  const convMap = new Map(convRows.map((c) => [c.id, c]));

  const result: ConversationDTO[] = [];

  for (const conv of convRows) {
    const members = allMembers.filter((m) => m.conversationId === conv.id);
    const others = members.filter((m) => m.userId !== userId);
    const mine = mineMap.get(conv.id)!;

    const memberUsers: PublicUser[] = [];
    for (const m of others) {
      const u = userMap.get(m.userId);
      if (u) memberUsers.push(toPublicUser(u));
    }
    memberUsers.sort((a, b) => Number(b.online) - Number(a.online));

    const last = lastMap.get(conv.id) ?? null;

    result.push({
      id: conv.id,
      type: (conv.type as ConversationType) ?? "direct",
      title: conv.title,
      avatarUrl: conv.avatarUrl,
      peer: conv.type === "direct" ? (memberUsers[0] ?? null) : null,
      members: memberUsers.slice(0, 4),
      memberCount: members.length,
      lastMessage: last,
      unread: unreadMap.get(conv.id) ?? 0,
      updatedAt: last?.createdAt ?? conv.lastMessageAt.toISOString(),
      muted: mine.muted,
      e2eEnabled: conv.e2eEnabled,
      myRole: mine.role,
    });
  }

  result.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  return result;
}

/** Найти прямой диалог или создать. */
export async function ensureDirectConversation(
  a: string,
  b: string
): Promise<string> {
  if (a === b) throw new Error("Нельзя создать диалог с самим собой");

  const mine = await conversationIdsOf(a);
  if (mine.length) {
    const members = await db
      .select()
      .from(conversationMembers)
      .where(inArray(conversationMembers.conversationId, mine));
    for (const row of members) {
      if (row.userId !== b) continue;
      const group = members.filter(
        (m) => m.conversationId === row.conversationId
      );
      if (group.length === 2) return row.conversationId;
    }
  }

  const [created] = await db
    .insert(conversations)
    .values({ type: "direct", createdBy: a })
    .returning();

  await db.insert(conversationMembers).values([
    { conversationId: created.id, userId: a, role: "owner" },
    { conversationId: created.id, userId: b, role: "member" },
  ]);

  return created.id;
}

export async function getPeer(
  conversationId: string,
  userId: string
): Promise<PublicUser | null> {
  const rows = await db
    .select()
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conversationId));
  const other = rows.find((r) => r.userId !== userId);
  if (!other) return null;
  const [peer] = await db
    .select()
    .from(users)
    .where(eq(users.id, other.userId))
    .limit(1);
  return peer ? toPublicUser(peer) : null;
}

export async function markRead(
  conversationId: string,
  userId: string
): Promise<Date> {
  const at = new Date();
  await db
    .update(conversationMembers)
    .set({ lastReadAt: at })
    .where(
      and(
        eq(conversationMembers.conversationId, conversationId),
        eq(conversationMembers.userId, userId)
      )
    );
  return at;
}

/** Поиск людей (включая ботов). */
export async function searchUsers(
  query: string,
  excludeId: string,
  limit = 20
): Promise<PublicUser[]> {
  const q = query.trim();
  if (!q) return [];
  const pattern = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
  const rows = await db
    .select()
    .from(users)
    .where(
      and(
        ne(users.id, excludeId),
        or(
          ilike(users.username, pattern),
          ilike(users.displayName, pattern),
          ilike(users.email, pattern)
        )
      )
    )
    .orderBy(asc(users.username))
    .limit(limit);
  return rows.map(toPublicUser);
}

/** Полнотекстовый поиск по сообщениям (русская конфигурация, GIN-индекс). */
export async function searchMessages(
  userId: string,
  query: string,
  limit = 40
): Promise<{ items: MessageDTO[]; total: number }> {
  const q = query.trim();
  if (q.length < 2) return { items: [], total: 0 };

  const { rows: hits } = await pool.query<{
    id: string;
    conversation_id: string;
    rank: number;
  }>(
    `select m.id, m.conversation_id,
            ts_rank(m.search_tsv, websearch_to_tsquery('russian', $2)) as rank
     from messages m
     join conversation_members cm
       on cm.conversation_id = m.conversation_id and cm.user_id = $1
     where m.search_tsv @@ websearch_to_tsquery('russian', $2)
       and m.deleted = false
     order by rank desc, m.created_at desc
     limit $3`,
    [userId, q, limit]
  );

  if (!hits.length) {
    // fallback: подстрочный поиск, если FTS не нашёл (короткие слова)
    const pattern = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
    const { rows: like } = await pool.query<{ id: string; conversation_id: string }>(
      `select m.id, m.conversation_id
       from messages m
       join conversation_members cm
         on cm.conversation_id = m.conversation_id and cm.user_id = $1
       where m.deleted = false and m.body ilike $2
       order by m.created_at desc
       limit $3`,
      [userId, pattern, limit]
    );
    if (!like.length) return { items: [], total: 0 };
    const items = await hydrateMessages(
      (
        await db
          .select()
          .from(messages)
          .where(inArray(messages.id, like.map((r) => r.id)))
      ).sort(
        (a, b) =>
          like.findIndex((x) => x.id === a.id) -
          like.findIndex((x) => x.id === b.id)
      )
    );
    return { items, total: items.length };
  }

  const rows = await db
    .select()
    .from(messages)
    .where(inArray(messages.id, hits.map((r) => r.id)));
  const ordered = hits
    .map((h) => rows.find((r) => r.id === h.id))
    .filter((r): r is MessageRow => !!r);
  const items = await hydrateMessages(ordered);
  return { items, total: items.length };
}

export { sql };
