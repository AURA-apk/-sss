/**
 * Офлайн-очередь и кэш ленты на IndexedDB.
 *
 * Пока сети нет, сообщение уходит в очередь с clientId; как только
 * соединение возвращается, очередь реплейится. Сервер дедуплицирует
 * по уникальному индексу (conversation_id, sender_id, client_id),
 * поэтому повторная отправка не создаёт копий.
 */

const DB_NAME = "stalker";
const STORE = "kv";
const VERSION = 1;

export type PendingMessage = {
  clientId: string;
  conversationId: string;
  body: string;
  imageUrl: string | null;
  enc: string | null;
  replyToId: string | null;
  createdAt: string;
  attempts: number;
};

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB недоступен"));
      return;
    }
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function idbGet<T>(key: string): Promise<T | null> {
  try {
    const db = await openDb();
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    // fallback на localStorage
    try {
      const raw = localStorage.getItem(`stalker.${key}`);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  }
}

async function idbSet(key: string, value: unknown): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    try {
      localStorage.setItem(`stalker.${key}`, JSON.stringify(value));
    } catch {
      /* приватный режим — очередь не сохраняем */
    }
  }
}

async function idbDel(key: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    try {
      localStorage.removeItem(`stalker.${key}`);
    } catch {
      /* ignore */
    }
  }
}

const QUEUE_KEY = "queue";
const FEED_PREFIX = "feed:";

export async function getQueue(): Promise<PendingMessage[]> {
  return (await idbGet<PendingMessage[]>(QUEUE_KEY)) ?? [];
}

export async function enqueue(msg: PendingMessage): Promise<void> {
  const q = await getQueue();
  if (q.some((m) => m.clientId === msg.clientId)) return;
  q.push(msg);
  await idbSet(QUEUE_KEY, q);
}

export async function dequeue(clientId: string): Promise<void> {
  const q = await getQueue();
  await idbSet(
    QUEUE_KEY,
    q.filter((m) => m.clientId !== clientId)
  );
}

export async function bumpAttempt(clientId: string): Promise<number> {
  const q = await getQueue();
  const item = q.find((m) => m.clientId === clientId);
  if (!item) return 0;
  item.attempts += 1;
  await idbSet(QUEUE_KEY, q);
  return item.attempts;
}

/** Кэш последней ленты — открывается мгновенно, даже офлайн. */
export async function saveFeedCache(
  conversationId: string,
  payload: unknown
): Promise<void> {
  await idbSet(FEED_PREFIX + conversationId, payload);
}

export async function loadFeedCache<T>(
  conversationId: string
): Promise<T | null> {
  return (await idbGet<T>(FEED_PREFIX + conversationId)) ?? null;
}

export function newClientId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
