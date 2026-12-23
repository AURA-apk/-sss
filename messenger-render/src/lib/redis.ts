import Redis from "ioredis";

/**
 * Ленивый Redis-клиент. Если REDIS_URL не задан — приложение работает
 * на в памяти (один инстанс), как раньше.
 *
 * С REDIS_URL включается горизонтальное масштабирование:
 *  - шина событий становится pub/sub между инстансами;
 *  - presence считается распределённо;
 *  - rate-limit общий на все инстансы.
 */
let client: Redis | null = null;
let tried = false;

export function getRedis(): Redis | null {
  if (!process.env.REDIS_URL) return null;
  if (tried) return client;
  tried = true;

  try {
    const c = new Redis(process.env.REDIS_URL, {
      lazyConnect: false,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
    });
    c.on("error", (err) => {
      // не роняем процесс: Redis недоступен → работаем локально
      if (process.env.NODE_ENV !== "test") {
        console.warn("[redis]", err.message);
      }
    });
    client = c;
  } catch (err) {
    console.warn("[redis] не удалось подключиться:", err);
    client = null;
  }
  return client;
}

/** pub/sub-подписчик (у него своё соединение). */
let subscriber: Redis | null = null;

export function getRedisSubscriber(): Redis | null {
  const base = getRedis();
  if (!base) return null;
  if (!subscriber) {
    subscriber = base.duplicate();
    subscriber.on("error", () => {});
  }
  return subscriber;
}

export const BUS_CHANNEL = "stalker:bus";
export const PRESENCE_TTL_SEC = 60;
