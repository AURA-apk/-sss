import { NextResponse, type NextRequest } from "next/server";

/**
 * Общий пароль на весь сайт (HTTP Basic Auth).
 *
 * В Next.js 16 конвенция `middleware.ts` объявлена устаревшей — файл
 * переименован в `proxy.ts` (см. `npx @next/codemod middleware-to-proxy`).
 * Поведение идентично middleware, но proxy всегда работает на Node-runtime,
 * поэтому `process.env` читается из окружения процесса, а не инлайнится
 * на этапе сборки.
 *
 * Логин/пароль: BASIC_AUTH_USER / BASIC_AUTH_PASS.
 * Переменные не заданы → сайт закрыт для всех (ответ 401).
 */

// В HTTP-заголовках допустим только ASCII, поэтому realm — латиницей:
// кириллица в WWW-Authenticate бросает TypeError и превращает 401 в 500.
const REALM = "Family Messenger";

/**
 * Не закрываем: health-check (Render не шлёт Authorization и пометил бы
 * сервис как нездоровый), robots.txt (иначе роботы не увидят запрет),
 * статические ассеты Next и картинки.
 */
const OPEN_PATHS = [
  "/api/health",
  "/robots.txt",
  "/favicon.ico",
  "/_next/",
  "/images/",
  "/uploads/",
];

function isOpenPath(pathname: string): boolean {
  return OPEN_PATHS.some((p) => pathname === p || pathname.startsWith(p));
}

/** Сравнение за константное время — не утекает по длине совпадения. */
function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

function unauthorized(): NextResponse {
  return new NextResponse("Unauthorized", {
    status: 401,
    headers: {
      "WWW-Authenticate": `Basic realm="${REALM}", charset="UTF-8"`,
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}

export default function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (isOpenPath(pathname)) return NextResponse.next();

  const user = process.env.BASIC_AUTH_USER;
  const pass = process.env.BASIC_AUTH_PASS;

  // не настроено — закрыто для всех, а не открыто для всех
  if (!user || !pass) return unauthorized();

  const header = request.headers.get("authorization");
  if (!header || !/^basic\s+/i.test(header)) return unauthorized();

  let decoded: string;
  try {
    decoded = atob(header.replace(/^basic\s+/i, "").trim());
  } catch {
    return unauthorized();
  }

  const idx = decoded.indexOf(":");
  if (idx < 0) return unauthorized();

  const givenUser = decoded.slice(0, idx);
  const givenPass = decoded.slice(idx + 1);

  if (!constantTimeEqual(givenUser, user)) return unauthorized();
  if (!constantTimeEqual(givenPass, pass)) return unauthorized();

  // Пометка «запрос прошёл Basic Auth». Ставится только здесь, поэтому
  // подделать её извне нельзя: запрос без верных данных до роутов не доходит.
  // На ней построен диагности-эндпоинт (замена платного Shell на Render).
  const headers = new Headers(request.headers);
  headers.set("x-basic-auth", "ok");
  return NextResponse.next({ request: { headers } });
}
