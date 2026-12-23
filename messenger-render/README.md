# СТАЛКЕР — мессенджер реального времени

Веб-мессенджер в духе Telegram Web / WhatsApp Web: список диалогов, живая
переписка, статусы доставки и прочтения, индикатор «печатает…», статус
«Онлайн / был(а) в сети», эмодзи, вложение изображений, удаление своих
сообщений, тёмная и светлая темы, адаптив под мобильные устройства.

Интерфейс собран **в стиле Telegram Web**: круглые аватары, синий акцент
`#3390EC`, исходящие пузыри `#EEFFDE` с хвостиком, обои чата с дудлами,
плашки-разделители дней, тёмная тема `#17212B` / `#2B5278`, шрифт Roboto.
Функционал не зависит от оформления — токены темы лежат в `src/app/globals.css`.

---

## 1. Технологии

| Слой        | Выбор                                             |
| ----------- | ------------------------------------------------- |
| Frontend    | Next.js 16 (App Router), React 19, Tailwind CSS 4 |
| Иконки      | lucide-react                                      |
| Анимации    | framer-motion + CSS-keyframes                     |
| Backend     | Next.js Route Handlers (Node.js runtime)          |
| Realtime    | Server-Sent Events + in-memory событийная шина     |
| Звонки      | WebRTC (P2P, DTLS-SRTP) + сигнализация по SSE      |
| ORM         | Drizzle ORM                                       |
| База данных | PostgreSQL                                        |
| Auth        | Сессионные httpOnly-cookie, bcrypt (10 раундов)   |

**Почему SSE, а не Socket.io.** Приложение запускается обычным `next start`,
без кастомного сервера и без второго порта — поэтому realtime-канал реализован
через `GET /api/events` (EventSource) и серверную шину событий. Схема событий
абстрактна: замена транспорта на Socket.io не затрагивает ни UI, ни БД.
Supabase не используется — чтобы проект запускался локально без внешних
учётных записей и ключей.

---

## 2. Структура базы данных

```
users
├─ id             uuid PK default gen_random_uuid()
├─ email          text UNIQUE NOT NULL
├─ username       text UNIQUE NOT NULL        -- логин для поиска и входа
├─ display_name   text NOT NULL               -- отображаемое имя
├─ password_hash  text NOT NULL               -- bcrypt
├─ color          text NOT NULL               -- цвет аватара-инициалов
├─ avatar_url     text NULL                   -- загруженная картинка
├─ last_seen_at   timestamptz NOT NULL
└─ created_at     timestamptz NOT NULL

sessions
├─ id             text PK                    -- токен в cookie (32 bytes hex)
├─ user_id        uuid FK → users ON DELETE CASCADE
├─ expires_at     timestamptz NOT NULL
└─ created_at     timestamptz NOT NULL

conversations
├─ id             uuid PK default gen_random_uuid()
├─ type           text NOT NULL default 'direct'
└─ created_at     timestamptz NOT NULL

conversation_members                    -- PK (conversation_id, user_id)
├─ conversation_id uuid FK → conversations ON DELETE CASCADE
├─ user_id         uuid FK → users ON DELETE CASCADE
├─ last_read_at    timestamptz NOT NULL  -- точка прочтения = статус ✓✓
└─ created_at      timestamptz NOT NULL

messages
├─ id              uuid PK default gen_random_uuid()
├─ conversation_id uuid FK → conversations ON DELETE CASCADE
├─ sender_id       uuid FK → users ON DELETE CASCADE
├─ body            text NOT NULL default ''
├─ image_url       text NULL
├─ deleted         boolean NOT NULL default false   -- мягкое удаление
├─ created_at      timestamptz NOT NULL
└─ index (conversation_id, created_at)
```

**Логика, построенная на таблицах**

* *Непрочитанные* — `count(messages) WHERE created_at > my.last_read_at AND sender_id <> me`.
* *Статус сообщения* — «прочитано», если `message.created_at <= peer.last_read_at`, иначе «доставлено».
* *Онлайн* — реестр открытых SSE-соединений в памяти процесса; `users.last_seen_at` обновляется по тику канала и хранится для офлайн-статуса после перезапуска.
* *Диалог* — пара участников в `conversation_members`; `ensureDirectConversation` ищет существующий двухместный диалог или создаёт новый.

---

## 3. Структура папок

```
.
├── public/
│   └── images/                 # wallpaper.jpg (обои чата), login-bg.jpg и др.
├── src/
│   ├── app/
│   │   ├── layout.tsx          # шрифты, метаданные, скрипт выбора темы
│   │   ├── page.tsx            # SSR: сессия → AuthScreen | Messenger
│   │   ├── globals.css         # токены палитры, темы, утилиты .caps и т.д.
│   │   └── api/
│   │       ├── auth/{register,login,logout}/route.ts
│   │       ├── me/route.ts                    # GET/PATCH профиля
│   │       ├── users/search/route.ts          # поиск по username
│   │       ├── conversations/route.ts         # GET список, POST новый чат
│   │       ├── conversations/[id]/{messages,read,typing}/route.ts
│   │       ├── messages/[id]/route.ts         # DELETE
│   │       ├── upload/route.ts                # multipart → public/uploads
│   │       ├── uploads/[name]/route.ts        # отдача картинок
│   │       └── events/route.ts                # SSE realtime-канал
│   ├── components/
│   │   ├── App.tsx            # корневой клиент: гейт авторизации
│   │   ├── AuthScreen.tsx     # вход / регистрация
│   │   ├── Messenger.tsx      # оболочка + realtime-состояние
│   │   ├── Sidebar.tsx        # список диалогов и поиск
│   │   ├── ChatWindow.tsx     # лента сообщений
│   │   ├── Composer.tsx       # ввод, эмодзи, вложения
│   │   ├── SettingsPanel.tsx  # профиль и тема
│   │   ├── Avatar.tsx, Logo.tsx, ThemeToggle.tsx
│   ├── lib/
│   │   ├── auth.ts            # bcrypt, сессии, requireUser
│   │   ├── bus.ts             # шина событий + реестр присутствия
│   │   ├── queries.ts         # выборки диалогов/сообщений/поиска
│   │   ├── client.ts          # fetch-обёртка и форматирование времени
│   │   ├── types.ts           # DTO, общие для клиента и сервера
│   │   ├── http.ts, uploads.ts, auth-public.ts
│   └── db/
│       ├── index.ts           # пул pg + drizzle
│       └── schema.ts          # таблицы Drizzle
├── drizzle.config.json
└── .env
```

---

## 4. Запуск за 5 минут

### Шаг 1 — PostgreSQL

Нужна любая доступная БД, например из Docker:

```bash
docker run -d --name stalker-db -p 5432:5432 \
  -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=app_db postgres:16
```

### Шаг 2 — переменные окружения

Создайте файл `.env` в корне проекта:

```env
# строка подключения к PostgreSQL
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/app_db

# «true», если сайт открывается по https (иначе оставьте пустым)
COOKIE_SECURE=false

# ——— звонки (WebRTC) ———
CALL_STUN_URLS=stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302
# собственный TURN обязателен для симметричных NAT и корпоративных сетей:
#CALL_TURN_URL=turn:turn.example.com:3478
#CALL_TURN_USER=***
#CALL_TURN_PASS=***

# ——— безопасность ———
# выкл. проверку Origin (если за нестандартным прокси он не совпадает с Host)
#CROSS_ORIGIN_BLOCK=false
```

| Переменная          | Обязательна | Назначение                                       |
| ------------------- | ----------- | ------------------------------------------------ |
| `DATABASE_URL`      | да          | DSN PostgreSQL, используется Drizzle и `pg`       |
| `COOKIE_SECURE`     | нет         | `true` — `Secure` на cookie + HSTS               |
| `CALL_STUN_URLS`    | нет         | список STUN-серверов через запятую                |
| `CALL_TURN_URL`     | нет         | TURN-сервер для relay-режима звонков              |
| `CALL_TURN_USER`    | с TURN      | логин TURN                                       |
| `CALL_TURN_PASS`    | с TURN      | пароль TURN                                      |
| `CROSS_ORIGIN_BLOCK`| нет         | `false` — отключить проверку Origin (CSRF-слой)   |

Никаких API-ключей и внешних сервисов не требуется.

### Шаг 3 — установка и схема

```bash
npm install
npx drizzle-kit push      # создаёт таблицы из src/db/schema.ts
```

### Шаг 4 — запуск

```bash
npm run dev               # http://localhost:3000
```

Продакшен:

```bash
npm run build
npm run start
```

### Шаг 5 — попробовать

1. Зарегистрируйте два аккаунта (второй — в другом браузере или в режиме инкогнито).
2. В поиске слева введите `@логин` второго аккаунта → «Написать».
3. Отправьте сообщение — оно появится у собеседника мгновенно, слева с
   зелёным индикатором «печатает…», статус перещёлкнется `✓` → `✓✓`.
4. Прикрепите картинку скрепкой, отправьте эмодзи, удалите своё сообщение
   кнопкой при наведении, переключите тему в шапке.

---

## 5. API

| Метод | Путь                            | Назначение                              |
| ----- | ------------------------------- | --------------------------------------- |
| POST  | `/api/auth/register`            | регистрация + установка cookie          |
| POST  | `/api/auth/login`               | вход по email или логину                |
| POST  | `/api/auth/logout`              | выход                                   |
| GET   | `/api/me`                       | текущий профиль                         |
| PATCH | `/api/me`                       | имя, логин, цвет, пароль                |
| GET   | `/api/users/search?q=`          | поиск пользователей                     |
| GET   | `/api/conversations`            | список диалогов (превью, unread, пир)   |
| POST  | `/api/conversations`            | `{username}` → найти/создать диалог     |
| GET   | `/api/conversations/:id/messages`| лента + точки прочтения                 |
| POST  | `/api/conversations/:id/messages`| отправка `{body, imageUrl}`             |
| POST  | `/api/conversations/:id/read`   | отметить прочитанным                    |
| POST  | `/api/conversations/:id/typing` | `{isTyping}` → индикатор набора         |
| DELETE| `/api/messages/:id`             | удалить своё сообщение                  |
| POST  | `/api/upload`                   | multipart `file` → `/api/uploads/…`     |
| GET   | `/api/events`                   | SSE-поток realtime-событий              |
| POST  | `/api/calls`                   | создать звонок → `{call}`               |
| PATCH | `/api/calls/:id`               | статус: `answered/ended/declined/missed` |
| POST  | `/api/calls/signal`            | сигнализация WebRTC (SDP, ICE)          |
| GET   | `/api/calls/config`            | ICE-серверы (STUN/TURN из окружения)    |

События канала: `hello`, `message:created`, `message:deleted`, `typing`,
`presence`, `read`, `conversation:updated`, `call:signal`.

---

## 6. Звонки (аудио и видео)

1. В шапке диалога две иконки — **телефон** и **видеокамера**.
2. Вызывающий берёт медиапоток (`getUserMedia`), создаёт запись в таблице
   `calls` и шлёт SDP-оффер через `/api/calls/signal` → собеседник получает
   его по SSE практически мгновенно.
3. Собеседник видит модалку входящего звонка: «Принять» / «Отклонить».
   Принятие создаёт answer, обмен ICE-кандидатами идёт тем же каналом.
4. Медиа идёт **напрямую между браузерами (P2P)** и шифруется DTLS-SRTP —
   сервер видит только сигнальные метаданные (SDP/кандидаты), не содержимое.
5. Длительность, пропущенные и отклонённые звонки пишутся в `calls` и
   отображаются строкой-плашкой прямо в ленте диалога.
6. UI: панель снизу справа (аудио) или во весь экран с «картинкой в
   картинке» (видео), кнопки микрофона/камеры, таймер, статус соединения.

Ограничение: без TURN пиринг работает при открытом NAT или в одной сети.
Для «максимальной» доступности подставьте свой TURN в `.env`.

---

## 6.1 Деплой на Render

**Полная пошаговая инструкция — в [`DEPLOY.md`](./DEPLOY.md).**
Ниже — краткая выжимка. Готовый blueprint — файл **`render.yaml`** в корне
репозитория.

### Пошагово (5 минут)

1. **Залейте репозиторий** на GitHub/GitLab.
2. Render → **New → Blueprint** → выберите репозиторий → Render поднимет
   из `render.yaml` три ресурса: PostgreSQL, Redis и web-сервис.
3. **Ключи VAPID** (нужны для Web Push):
   ```bash
   npx web-push generate-vapid-keys
   ```
   Подставьте `VAPID_PUBLIC_KEY` и `VAPID_PRIVATE_KEY` в переменные
   сервиса (Blueprint создаёт заглушки `generateValue: true` — замените).
4. Нажмите **Deploy**. Build-команда сама применит схему и соберёт проект:
   ```
   npm install && npx drizzle-kit push && npm run build
   ```
5. Откройте URL сервиса. Проверьте `/api/health` → `{"ok":true}`.

### Что важно

| Вопрос | Решение в проекте |
| --- | --- |
| Порт | Next.js сам читает `PORT` из окружения — отдельная настройка не нужна |
| Health-check | `/api/health` (задано в `render.yaml`) |
| HTTPS | Render даёт его автоматически — без него не работают камера, микрофон и Web Push |
| Файлы (аватары, фото) | persistent disk смонтирован в `/var/data/uploads`, переменная `UPLOAD_DIR` указывает туда; локально по умолчанию `public/uploads` |
| Горизонтальное масштабирование | при `REDIS_URL` шина событий, presence и rate-limit переезжают в Redis → можно поднять `numInstances: 2+` |
| Миграции | Drizzle (`drizzle-kit push`) для таблиц + SQL-миграции из `src/db/migrations.ts`, применяются при старте процесса под advisory lock — параллельные инстансы не конфликтуют |
| Резервные копии | Render делает автоматические бэкапы PostgreSQL (план Starter и выше) |

### Ручной деплой (без blueprint)

```bash
# в настройках сервиса Render
Build Command:  npm install && npx drizzle-kit push && npm run build
Start Command:  npm start
Health Path:    /api/health
```

Переменные окружения сервиса:

```env
DATABASE_URL=...            # из Render PostgreSQL (ставится автоматически)
REDIS_URL=...               # из Render Redis (можно не ставить — будет режим одного инстанса)
UPLOAD_DIR=/var/data/uploads
COOKIE_SECURE=true
VAPID_PUBLIC_KEY=...
VAPID_PRIVATE_KEY=...
VAPID_SUBJECT=mailto:you@example.com
CALL_STUN_URLS=stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302
#CALL_TURN_URL=turn:turn.example.com:3478
#CALL_TURN_USER=...
#CALL_TURN_PASS=...
```

### Локальная проверка перед деплоем

```bash
npx vitest run        # 13 unit-тестов
npm run build         # production-сборка
npm start             # production-сервер
```

---

## 6.2 Закрытие сайта от посторонних (Render)

Три уровня защиты, включённые в проекте:

1. **HTTP Basic Auth на весь сайт** — `src/proxy.ts` (в Next.js 16
   конвенция `middleware.ts` переименована в `proxy.ts`; обрабатывает все
   запросы до страниц и API). Браузер запрашивает логин/пароль до загрузки
   чего-либо.
2. **Код приглашения при регистрации** — поле «Код приглашения» в форме,
   сверяется с `FAMILY_INVITE_CODE` (сравнение за константное время).
3. **robots.txt** — `User-agent: *` + `Disallow: /`.

**Исключения из Basic Auth** (иначе сервис не поднимется):

| Путь | Зачем |
| --- | --- |
| `/api/health` | Render health check не умеет слать `Authorization` — с 401 сервис пометился бы нездоровым и деплой не прошёл |
| `/robots.txt` | роботы должны увидеть запрет на индексацию |
| `/_next/`, `/images/`, `/uploads/` | статические ассеты; без них не загрузится CSS/JS, и страница входа будет некрасивой |

Если `BASIC_AUTH_USER` / `BASIC_AUTH_PASS` **не заданы — сайт закрыт для
всех** (401), а не открыт для всех.

### Переменные окружения для панели Render

Обязательные — добавьте в **Environment** web-сервиса:

| Переменная | Значение | Назначение |
| --- | --- | --- |
| `BASIC_AUTH_USER` | `family` (или свой логин) | логин общего пароля |
| `BASIC_AUTH_PASS` | сгенерируйте: `openssl rand -hex 16` | пароль общего доступа к сайту |
| `FAMILY_INVITE_CODE` | сгенерируйте: `openssl rand -hex 8` | код приглашения для регистрации |

> В `render.yaml` `BASIC_AUTH_PASS` и `FAMILY_INVITE_CODE` помечены
> `generateValue: true` — Render сгенерирует их при первом деплое, значения
> видны и правятся в **Environment** сервиса. `BASIC_AUTH_USER` задан как
> `family` — поменяйте на свой логин.

Остальные (уже прописаны в blueprint):

| Переменная | Назначение |
| --- | --- |
| `DATABASE_URL` | подключение к PostgreSQL Render (ставится автоматически) |
| `REDIS_URL` | шина событий / presence / rate-limit (из Render Redis) |
| `UPLOAD_DIR` | `/var/data/uploads` — persistent disk для картинок |
| `COOKIE_SECURE` | `true` — Secure-cookie + HSTS |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web Push (`npx web-push generate-vapid-keys`) |
| `CALL_STUN_URLS`, `CALL_TURN_URL`, `CALL_TURN_USER`, `CALL_TURN_PASS` | звонки WebRTC |
| `CROSS_ORIGIN_BLOCK` | `false` — отключить проверку Origin (CSRF-слой) |

После изменения переменных Render **перезапустит сервис** (кнопка
"Manual Deploy" → "Clear build cache & deploy" — чтобы значения попали в
сборку).

Локально эти же значения лежат в `.env` (файл в корне).

---

## 7. Безопасность

| Слой               | Мера                                                                 |
| ------------------ | -------------------------------------------------------------------- |
| Пароли             | bcrypt **12 раундов**, политика: ≥8 символов, буквы + цифры, не логин |
| Сессии             | токен 32 байта в httpOnly + SameSite=Lax cookie, TTL 30 дней         |
| Смена пароля       | автоматический **отзыв всех остальных сессий**                        |
| Брутфорс           | скользящее окно: вход 8/15 мин на аккаунт и 40/15 мин на IP, регистрация 10/час |
| CSRF               | SameSite=Lax + проверка `Origin` ↔ `Host`/`X-Forwarded-Host` (403)    |
| Заголовки          | CSP (`frame-ancestors 'none'`, `object-src 'none'`), `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Cross-Origin-Opener-Policy`, HSTS при `COOKIE_SECURE=true` |
| Устройства         | `Permissions-Policy` выдаёт `camera`/`microphone` **только нашему origin** |
| Загрузка файлов    | лимит 60/мин, размер ≤5 МБ, MIME по списку, **проверка магических байт** (совпадение содержимого с типом), имя генерируется сервером, запись `wx` без перезаписи |
| SQL                | все запросы через Drizzle-параметризацию или `pool.query($1…)`        |
| Сигнализация       | только участник диалога, лимит 600/мин, размер пакета ≤64 КБ         |
| Медиа              | P2P + DTLS-SRTP, сервер не участвует в передаче потока               |

События канала: `hello`, `message:created`, `message:deleted`, `typing`,
`presence`, `read`, `conversation:updated`.
