/**
 * Сквозное шифрование (E2EE) для диалога.
 *
 * Схема: ECDH (P-256) → HKDF-SHA256 → AES-GCM-256.
 * Приватный ключ живёт только в браузере (localStorage), публичный
 * публикуется на сервере. Сервер видит публичные ключи и шифротекст,
 * но не может вывести общий ключ.
 *
 * Ограничение (честно): распределение публичных ключей идёт через сервер,
 * поэтому без сверки отпечатка ключа в профиле возможен MITM со стороны
 * сервера. Отпечаток показывается в настройках диалога.
 */

const STORAGE_KEY = "stalker.e2e.keys";
const keyCache = new Map<string, CryptoKey>(); // conversationId → AES key

type StoredKeys = { pub: string; priv: string };

function b64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function fromB64(v: string): Uint8Array<ArrayBuffer> {
  const bin = atob(v);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function loadKeys(): StoredKeys | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredKeys;
    return parsed?.pub && parsed?.priv ? parsed : null;
  } catch {
    return null;
  }
}

function saveKeys(keys: StoredKeys): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(keys));
}

/** Создать пару ключей (один раз на аккаунт). */
export async function ensureKeyPair(): Promise<StoredKeys> {
  const existing = loadKeys();
  if (existing) return existing;

  const pair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"]
  );
  const pub = b64(await crypto.subtle.exportKey("spki", pair.publicKey));
  const priv = b64(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const keys = { pub, priv };
  saveKeys(keys);
  return keys;
}

async function importPrivate(b64key: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "pkcs8",
    fromB64(b64key),
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveBits"]
  );
}

async function importPublic(b64key: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "spki",
    fromB64(b64key),
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );
}

/** Общий ключ диалога: мой приватный + публичный собеседника. */
export async function deriveConversationKey(
  conversationId: string,
  myPrivateB64: string,
  peerPublicB64: string
): Promise<CryptoKey> {
  // ключ кэшируем по тройке «диалог + моя пара + ключ собеседника»:
  // иначе смена ключа или участника отдала бы устаревший ключ
  const cacheKey = `${conversationId}|${myPrivateB64}|${peerPublicB64}`;
  const cached = keyCache.get(cacheKey);
  if (cached) return cached;

  const priv = await importPrivate(myPrivateB64);
  const pub = await importPublic(peerPublicB64);
  const bits = await crypto.subtle.deriveBits(
    { name: "ECDH", public: pub },
    priv,
    256
  );
  const key = await crypto.subtle.importKey(
    "raw",
    bits,
    { name: "HKDF", hash: "SHA-256" },
    false,
    // HKDF-ключ допускает только deriveBits/deriveKey
    ["deriveBits", "deriveKey"]
  );
  const derived = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new TextEncoder().encode("stalker-e2e-v1"),
      info: new TextEncoder().encode(conversationId),
    },
    key,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );

  keyCache.set(cacheKey, derived);
  return derived;
}

export function dropConversationKey(conversationId: string): void {
  for (const k of Array.from(keyCache.keys())) {
    if (k.startsWith(`${conversationId}|`)) keyCache.delete(k);
  }
}

/** Формат хранения: base64(iv) . base64(cipher) */
export async function encryptText(key: CryptoKey, text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(text)
  );
  return `${b64(iv.buffer)}.${b64(cipher)}`;
}

export async function decryptText(
  key: CryptoKey,
  payload: string
): Promise<string | null> {
  try {
    const [ivPart, dataPart] = payload.split(".");
    if (!ivPart || !dataPart) return null;
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromB64(ivPart) },
      key,
      fromB64(dataPart)
    );
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

/** Отпечаток публичного ключа — для сверки с собеседником. */
export async function fingerprint(publicKeyB64: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", fromB64(publicKeyB64));
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
  return (hex.match(/.{1,4}/g) ?? []).slice(0, 12).join(" ");
}
