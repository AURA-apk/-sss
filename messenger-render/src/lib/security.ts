import { NextResponse } from "next/server";

/**
 * Проверка источника для state-changing запросов (защита от CSRF).
 *
 * SameSite=Lax на сессионной cookie уже режет классические CSRF,
 * здесь — второй слой: Origin обязан совпадать с Host или
 * X-Forwarded-Host (за прокси). Запросы без Origin (curl, серверные
 * вызовы) пропускаются.
 *
 * Отключение: CROSS_ORIGIN_BLOCK=false в .env
 */
export const CSRF_HEADER = "x-requested-with";
export const CSRF_VALUE = "stm";

/** Сравнение строк за константное время (пароли, коды приглашения). */
export function constantTimeEqual(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

function hostnameOf(value: string): string {
  const first = value.split(",")[0].trim();
  if (first.startsWith("[")) return first.split("]")[0] + "]";
  return first.split(":")[0].toLowerCase();
}

/**
 * Порядок проверки:
 *  1. наш клиент всегда шлёт X-Requested-With: stm — кросс-доменный скрипт
 *     не может добавить такой заголовок, не пройдя CORS-preflight, который
 *     мы не отвечаем, поэтому это полноценная CSRF-защита;
 *  2. если заголовка нет, но есть Origin — сверяем hostname с Host /
 *     X-Forwarded-Host (порт и цепочка прокси игнорируются);
 *  3. запросы без Origin (curl, серверные вызовы) пропускаются.
 */
export function sameOriginOk(req: Request): boolean {
  if (process.env.CROSS_ORIGIN_BLOCK === "false") return true;

  if (req.headers.get(CSRF_HEADER) === CSRF_VALUE) return true;

  const origin = req.headers.get("origin");
  if (!origin || origin === "null") return true;

  const xfwd = req.headers.get("x-forwarded-host");
  const host = req.headers.get("host");
  if (!host && !xfwd) return true;

  let originHost: string;
  try {
    originHost = new URL(origin).hostname.toLowerCase();
  } catch {
    return false;
  }

  if (xfwd && xfwd.split(",").some((h) => hostnameOf(h) === originHost))
    return true;
  if (host && hostnameOf(host) === originHost) return true;
  return false;
}

/** 403 для запросов с чужого origin. */
export function originRejected(): NextResponse {
  return NextResponse.json(
    { error: "Запрос отклонён: недопустимый источник" },
    { status: 403 }
  );
}

/** 429 c заголовком Retry-After. */
export function tooMany(retryAfterSec: number): NextResponse {
  return NextResponse.json(
    { error: `Слишком много попыток. Повторите через ${retryAfterSec} сек.` },
    {
      status: 429,
      headers: { "Retry-After": String(retryAfterSec) },
    }
  );
}

export type PasswordVerdict = { ok: boolean; reason?: string };

/** Политика надёжности пароля. */
export function checkPassword(password: string, login?: string): PasswordVerdict {
  if (password.length < 8) return { ok: false, reason: "Пароль минимум 8 символов" };
  if (password.length > 200) return { ok: false, reason: "Пароль слишком длинный" };
  if (!/[a-zA-Zа-яА-Я]/.test(password))
    return { ok: false, reason: "Пароль должен содержать буквы" };
  if (!/[0-9]/.test(password))
    return { ok: false, reason: "Пароль должен содержать цифры" };
  if (/^(.)\1+$/.test(password))
    return { ok: false, reason: "Пароль слишком простой" };
  if (login && password.toLowerCase().includes(login.toLowerCase()))
    return { ok: false, reason: "Пароль не должен совпадать с логином" };
  return { ok: true };
}
