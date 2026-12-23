/**
 * Событийная шина realtime-канала.
 *
 * Два режима:
 *  - REDIS_URL не задан — всё в памяти процесса (один инстанс);
 *  - REDIS_URL задан — локальная доставка + pub/sub между инстансами,
 *    presence считается в Redis с TTL, поэтому онлайн виден со всех серверов.
 *
 * Схема событий не зависит от транспорта — меняется только эта реализация.
 */
import {
  BUS_CHANNEL,
  PRESENCE_TTL_SEC,
  getRedis,
  getRedisSubscriber,
} from "@/lib/redis";

export type BusEvent = {
  type:
    | "message:created"
    | "message:updated"
    | "message:deleted"
    | "typing"
    | "presence"
    | "read"
    | "conversation:updated"
    | "call:signal";
  recipients: string[];
  payload: Record<string, unknown>;
};

type Handler = (event: BusEvent) => void;

const globalStore = globalThis as unknown as {
  __stalkerBus?: Set<Handler>;
  __stalkerOnline?: Map<string, number>;
  __stalkerLastSeen?: Map<string, number>;
  __stalkerOrigin?: string;
  __stalkerRedisReady?: boolean;
};

const handlers: Set<Handler> =
  globalStore.__stalkerBus ?? (globalStore.__stalkerBus = new Set());

const localOnline: Map<string, number> =
  globalStore.__stalkerOnline ?? (globalStore.__stalkerOnline = new Map());

const lastSeen: Map<string, number> =
  globalStore.__stalkerLastSeen ?? (globalStore.__stalkerLastSeen = new Map());

/** id текущего процесса — чтобы не обрабатывать собственные pub/sub кадры */
const origin =
  globalStore.__stalkerOrigin ??
  (globalStore.__stalkerOrigin = `${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`);

/** Онлайн, увиденный через pub/sub от других инстансов. */
const remoteOnline: Set<string> =
  (globalStore as { __stalkerRemoteOnline?: Set<string> }).__stalkerRemoteOnline ??
  ((globalStore as { __stalkerRemoteOnline?: Set<string> }).__stalkerRemoteOnline =
    new Set());

function deliver(event: BusEvent): void {
  if (event.type === "presence") {
    const p = event.payload as { userId: string; online: boolean };
    if (p?.userId) {
      if (p.online) remoteOnline.add(p.userId);
      else remoteOnline.delete(p.userId);
    }
  }

  for (const handler of Array.from(handlers)) {
    try {
      handler(event);
    } catch {
      /* один битый подписчик не должен ронять остальных */
    }
  }
}

function subscribeRedisOnce(): void {
  if (globalStore.__stalkerRedisReady) return;
  const sub = getRedisSubscriber();
  if (!sub) return;
  globalStore.__stalkerRedisReady = true;

  void sub.subscribe(BUS_CHANNEL).catch(() => {
    globalStore.__stalkerRedisReady = false;
  });

  sub.on("message", (channel: string, raw: string) => {
    if (channel !== BUS_CHANNEL) return;
    try {
      const parsed = JSON.parse(raw) as { from: string; event: BusEvent };
      if (parsed.from === origin) return; // свой кадр уже доставлен локально
      deliver(parsed.event);
    } catch {
      /* битый кадр */
    }
  });
}

export function subscribe(handler: Handler): () => void {
  handlers.add(handler);
  subscribeRedisOnce();
  return () => {
    handlers.delete(handler);
  };
}

export function publish(event: BusEvent): void {
  deliver(event);

  const redis = getRedis();
  if (!redis) return;
  subscribeRedisOnce();
  void redis
    .publish(BUS_CHANNEL, JSON.stringify({ from: origin, event }))
    .catch(() => {});
}

/* ——— распределённое присутствие ——— */

function presenceKey(userId: string): string {
  return `stalker:presence:${userId}`;
}

async function redisTouch(userId: string, delta: number): Promise<void> {
  const redis = getRedis();
  if (!redis) return;
  const key = presenceKey(userId);
  try {
    if (delta > 0) {
      const n = await redis.incrby(key, delta);
      await redis.expire(key, PRESENCE_TTL_SEC);
      if (n === delta) {
        publish({
          type: "presence",
          recipients: ["*"],
          payload: { userId, online: true },
        });
      }
    } else {
      const n = await redis.decrby(key, -delta);
      if (n <= 0) {
        await redis.del(key);
        lastSeen.set(userId, Date.now());
        publish({
          type: "presence",
          recipients: ["*"],
          payload: { userId, online: false },
        });
      }
    }
  } catch {
    /* Redis недоступен — локальный счётчик продолжает работать */
  }
}

export function openConnection(userId: string): void {
  const wasOffline = !isOnlineLocal(userId);
  localOnline.set(userId, (localOnline.get(userId) ?? 0) + 1);
  lastSeen.set(userId, Date.now());
  void redisTouch(userId, 1);
  if (wasOffline && !getRedis()) {
    publish({
      type: "presence",
      recipients: ["*"],
      payload: { userId, online: true },
    });
  }
}

export function closeConnection(userId: string): void {
  const next = (localOnline.get(userId) ?? 0) - 1;
  if (next <= 0) {
    localOnline.delete(userId);
    lastSeen.set(userId, Date.now());
    void redisTouch(userId, -1);
    if (!getRedis()) {
      publish({
        type: "presence",
        recipients: ["*"],
        payload: { userId, online: false },
      });
    }
  } else {
    localOnline.set(userId, next);
  }
}

function isOnlineLocal(userId: string): boolean {
  return (localOnline.get(userId) ?? 0) > 0;
}

export function isOnline(userId: string): boolean {
  return isOnlineLocal(userId) || remoteOnline.has(userId);
}

/** Heartbeat: продлевает TTL presence и обновляет last_seen. */
export function touchPresence(userId: string): void {
  if (isOnlineLocal(userId)) lastSeen.set(userId, Date.now());
  const redis = getRedis();
  if (redis && isOnlineLocal(userId)) {
    void redis.expire(presenceKey(userId), PRESENCE_TTL_SEC).catch(() => {});
  }
}

export async function onlineUserIds(): Promise<string[]> {
  const local = Array.from(localOnline.keys());
  const redis = getRedis();
  if (!redis) return local;

  try {
    const keys = await redis.keys("stalker:presence:*");
    const remote = keys
      .map((k) => k.replace("stalker:presence:", ""))
      .filter((id) => !localOnline.has(id));
    const all = Array.from(new Set([...local, ...remote]));

    // авторитетный список — синхронизируем локальный кэш чужих инстансов
    remoteOnline.clear();
    for (const id of remote) remoteOnline.add(id);

    return all;
  } catch {
    return local;
  }
}

export async function isOnlineAsync(userId: string): Promise<boolean> {
  if (isOnlineLocal(userId)) return true;
  const redis = getRedis();
  if (!redis) return false;
  try {
    return (await redis.exists(presenceKey(userId))) === 1;
  } catch {
    return false;
  }
}

export function getLastSeen(userId: string): number | null {
  if (isOnlineLocal(userId)) return null;
  return lastSeen.get(userId) ?? null;
}
