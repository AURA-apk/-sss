import type { MeDTO, ConversationDTO, MessageDTO, PublicUser } from "@/lib/types";

/**
 * Обёртка над fetch.
 *
 * Правила, из-за которых появилась эта обёртка:
 *  • если передан `json` — метод по умолчанию POST (иначе fetch делает
 *    GET с body и бросает «Request with GET/HEAD method cannot have body»);
 *  • GET/HEAD никогда не получают body;
 *  • Content-Type ставится только для JSON-тела.
 */
export async function api<T>(
  path: string,
  init?: RequestInit & { json?: unknown }
): Promise<T> {
  const { json, ...rest } = init ?? {};

  const method = (
    rest.method ?? (json !== undefined ? "POST" : "GET")
  ).toUpperCase();
  const canHaveBody = method !== "GET" && method !== "HEAD";

  const headers = new Headers(rest.headers);
  let body: BodyInit | undefined;

  if (json !== undefined && canHaveBody) {
    if (!headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    body = JSON.stringify(json);
  } else if (canHaveBody && rest.body) {
    body = rest.body;
  }

  // CSRF-маркер: сервер отклоняет state-changing запросы без него
  if (canHaveBody || method !== "GET") {
    if (!headers.has("X-Requested-With")) {
      headers.set("X-Requested-With", "stm");
    }
  }

  const res = await fetch(path, {
    ...rest,
    method,
    headers,
    body,
    cache: "no-store",
  });

  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data?.error ?? `Ошибка запроса (${res.status})`);
  }
  return data;
}

export type { MeDTO, ConversationDTO, MessageDTO, PublicUser };

export function formatTime(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(
    d.getMinutes()
  ).padStart(2, "0")}`;
}

const MONTHS = [
  "января",
  "февраля",
  "марта",
  "апреля",
  "мая",
  "июня",
  "июля",
  "августа",
  "сентября",
  "октября",
  "ноября",
  "декабря",
];

/** Плашка-разделитель дня в ленте: «Сегодня», «Вчера», «14 мая 2026 г.» */
export function dayLabel(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const startOf = (x: Date) =>
    new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((startOf(now) - startOf(d)) / 86_400_000);
  if (diff === 0) return "Сегодня";
  if (diff === 1) return "Вчера";
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()} г.`;
}

export function formatListTime(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const startOf = (x: Date) =>
    new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((startOf(now) - startOf(d)) / 86_400_000);
  if (diff === 0) return formatTime(iso);
  if (diff === 1) return "вчера";
  return `${String(d.getDate()).padStart(2, "0")}.${String(
    d.getMonth() + 1
  ).padStart(2, "0")}`;
}

export function relativeSeen(iso: string | null, online: boolean): string {
  if (online) return "Онлайн";
  if (!iso) return "Не в сети";
  const diff = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (diff < 60) return "только что";
  if (diff < 3600) return `был(а) в сети ${Math.floor(diff / 60)} мин назад`;
  if (diff < 86400) return `был(а) в сети ${Math.floor(diff / 3600)} ч назад`;
  const d = new Date(iso);
  return `был(а) в сети ${d.getDate()}.${
    String(d.getMonth() + 1).padStart(2, "0")
  } в ${formatTime(iso)}`;
}
