# Деплой на Render — пошагово

Семейный мессенджер выкладывается в 3 клика через Blueprint. Вся
инфраструктура описана в **`render.yaml`** в корне репозитория.

---

## 0. Что нужно заранее

- Репозиторий на **GitHub / GitLab / Bitbucket** (приватный — идеально для
  семейного чата).
- Аккаунт [render.com](https://render.com) (рабочее пространство).
- В репозитории не должно быть файлов `.env` (секреты только в панели
  Render). Проверьте `.gitignore`.

---

## 1. Залейте код и запустите Blueprint

1. Запушьте проект:
   ```bash
   git add -A && git commit -m "deploy: render blueprint" && git push
   ```
2. В Render: **Dashboard → New + → Blueprint**.
3. Выберите репозиторий. Render найдёт `render.yaml` и покажет, что
   собирается создать:
   - **stalker-db** — PostgreSQL (`basic-256mb`);
   - **stalker-kv** — Key Value / Redis (`256mb`);
   - **stalker-web** — web-сервис Next.js с диском на 1 ГБ для картинок.
4. Нажмите **Apply** (или **Create Resources**) и подождите первый деплой.

> Билд-команда из blueprint: `npm ci && npx drizzle-kit push --force &&
> npm run build`. Схема БД применяется автоматически.

---

## 2. Подставьте секреты (Environment → stalker-web)

Render сгенерировал `BASIC_AUTH_PASS` и `FAMILY_INVITE_CODE` автоматически.
Замените и добавьте значения:

| Переменная | Что сделать |
| --- | --- |
| `BASIC_AUTH_USER` | поставить свой логин (`family` по умолчанию) |
| `BASIC_AUTH_PASS` | оставить сгенерированный **или** свой: `openssl rand -hex 16` |
| `FAMILY_INVITE_CODE` | оставить сгенерированный **или** свой: `openssl rand -hex 8` — его вы будете выдавать родным |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | **обязательны для Web Push**, иначе push уведомления не работают (см. шаг 3) |
| `VAPID_SUBJECT` | заменить на `mailto:ваш@email.ru` |

Остальное (`DATABASE_URL`, `REDIS_URL`, `UPLOAD_DIR`, `COOKIE_SECURE`,
`CALL_STUN_URLS`) приходит из blueprint автоматически — руками не трогать.

---

## 3. Ключи VAPID для уведомлений

Скопируйте два значения из вывода команды:

```bash
npx web-push generate-vapid-keys
# Public Key:  BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U
# Private Key: UUxI4O8-FbRouAevSmBQ6o18hgE4nSG3qwvJTfKc-ls
```

Вставьте их в `VAPID_PUBLIC_KEY` и `VAPID_PRIVATE_KEY` переменных сервиса
`stalker-web` → **Save** → Render перезапустится.

*Без этих ключей приложение работает, но push-уведомления будут выключены
(`/api/push` ответит `{"enabled":false}`), а локальные уведомления в
открытой вкладке продолжат приходить.*

---

## 4. Проверка деплоя

Откройте адрес сервиса (вида `https://stalker-web-xxxx.onrender.com`).

| Проверка | Ожидание |
| --- | --- |
| Открыть сайт | браузер спрашивает логин и пароль (**Basic Auth** из шага 2) |
| `curl -u … /api/diagnostics` | `ok: true`, `database.missingTables: []`, в `env` нет `false` |
| Ввели неверный пароль | снова окно авторизации |
| Ввели верный | открылся экран входа мессенджера |
| Регистрация без кода приглашения | «Укажите код приглашения» |
| Регистрация с `FAMILY_INVITE_CODE` | аккаунт создан |
| `https://…/api/health` | `{"ok":true}` без пароля (его опрашивает Render) |
| `https://…/robots.txt` | `User-agent: *` / `Disallow: /` |

Дальше: зарегистрируйте два аккаунта, найдите друг друга по логину,
отправьте сообщение — оно должно появиться мгновенно. Позвоните — камера и
микрофон работают, потому что Render отдаёт **HTTPS** (для WebRTC и
уведомлений это обязательно).

---

## 5. Как добавить родных в чат

1. Пришлите им: **ссылку на сайт + `BASIC_AUTH_USER` + `BASIC_AUTH_PASS` +
   `FAMILY_INVITE_CODE`**.
2. Они вводят Basic Auth (браузер запомнит), затем регистрируются с кодом
   приглашения.
3. Больше никаких шагов — поиск по логину внутри мессенджера.

Чтобы перестать пускать новых людей: измените `FAMILY_INVITE_CODE` в панели
Render → **Save** (старые аккаунты продолжат работать).

---

## 6. Что важно знать про Render

| Тема | Как устроено |
| --- | --- |
| **Порт** | Next.js сам читает `PORT` — настраивать не нужно |
| **HTTPS** | выдаётся автоматически, с валидным сертификатом |
| **Health check** | `/api/health`, специально открыт из-под Basic Auth |
| **Картинки** | persistent disk смонтирован в `/var/data/uploads`, переменная `UPLOAD_DIR` на неё указывает — файлы переживают рестарт |
| **Масштабирование** | с диском `numInstances` должен оставаться **1** (ограничение Render). Нужен 2-й инстанс — уберите блок `disk` из `render.yaml` и перенесите загрузки в S3/Cloudinary |
| **Миграции** | `drizzle-kit push` при билде + SQL-миграции (`src/db/migrations.ts`) при старте под advisory lock — схема не расходится, параллельные инстансы безопасны |
| **Бесплатный план** | web-сервис `free` засыпает после 15 мин простоя (первый запрос ~30 с) и даёт 750 ч/мес. Postgres `free` **удаляется через 30 дней** — поэтому в blueprint стоит платный `basic-256mb` |
| **Бэкапы** | Render делает автоматические бэкапы PostgreSQL на платных планах |
| **Логи** | Dashboard → stalker-web → **Logs** (там видны `[migrations] применено: …` и ошибки) |

---

## 7. Обновление версии

```bash
git push
```

Render автоматически билдит и выкатывает новый коммит. Если меняли схему —
`drizzle-kit push` применит изменения при билде, а SQL-миграции — при старте.

Откат: **Events → выбрать предыдущий deploy → Rollback**.

---

## 8. Если что-то не завелось

| Симптом | Причина и решение |
| --- | --- |
| В логах `DATABASE_URL is required` | БД не привязалась: **Environment → Add from Database → stalker-db** |
| Логин-пароль не подходит | они из `BASIC_AUTH_USER` / `BASIC_AUTH_PASS` сервиса, а не от аккаунта мессенджера; после смены — **Manual Deploy → Clear build cache & deploy** |
| `drizzle-kit push` падает в билде | обычно нет `DATABASE_URL`; убедитесь, что БД привязана, и что в репозитории нет старого `drizzle.config.json` |
| Не приходят push-уведомления | не заданы `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` (шаг 3) |
| Камера/микрофон не запрашиваются | нужен https; при открытии по `http://` браузер блокирует доступ |
| Звонки не соединяются между разными сетями | добавьте свой TURN: `CALL_TURN_URL` / `CALL_TURN_USER` / `CALL_TURN_PASS` |
| «Регистрация закрыта» | не задана `FAMILY_INVITE_CODE` |

---

## 9. Ручной деплой (без Blueprint)

Если хотите создать сервисы руками:

```text
New → PostgreSQL      имя: stalker-db, план: basic-256mb
New → Key Value       имя: stalker-kv, план: 256mb, ipAllowList: []
New → Web Service     имя: stalker-web
  Runtime:            Node
  Build Command:      npm ci && npx drizzle-kit push --force && npm run build
  Start Command:      npm start
  Health Check Path:  /api/health
  Disk:               /var/data/uploads, 1 GB
  Environment:        NODE_VERSION=22, DATABASE_URL=(из БД), REDIS_URL=(из KV),
                      UPLOAD_DIR=/var/data/uploads, COOKIE_SECURE=true,
                      BASIC_AUTH_USER, BASIC_AUTH_PASS, FAMILY_INVITE_CODE,
                      VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT,
                      CALL_STUN_URLS=stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302
```

---

## 10. Shell (SSH) платный — как жить без него

На Render Shell и SSH доступны **только на платных планах** (Starter и
выше). На Free их нет — как и persistent disk, one-off jobs и
масштабирования. Причём на платных планах Shell тарифицируется: время
сессии считается по ставке инстанса.

**Проект специально сделан так, чтобы Shell не понадобился вообще.**
Миграции применяются автоматически, ключи генерируются локально, логи
смотрятся в дашборде.

| Задача | Как сделать без Shell |
| --- | --- |
| Посмотреть логи / ошибки | Dashboard → `stalker-web` → **Logs** (живой поток, там видны `[migrations] применено: …` и трейсы) |
| Проверить состояние деплоя и БД | **`GET /api/diagnostics`** — см. ниже |
| Применить миграции вручную | **`POST /api/diagnostics`** с `{"action":"migrate"}` |
| Разовый SQL | Dashboard → `stalker-db` → вкладка с консолью, **или** локально: `psql "$EXTERNAL_DATABASE_URL"` (External Database URL берётся в настройках БД) |
| Сгенерировать ключи VAPID | локально: `npx web-push generate-vapid-keys` |
| Сгенерировать пароль / код приглашения | локально: `openssl rand -hex 16` |
| Рестарт приложения | Dashboard → **Manual Deploy → Restart**, или **Environment → Save** (любое изменение переменных тоже рестартит) |
| Перезалить файлы в `uploads` | Shell не нужен: очистка каталога — разовый SQL/редеплой; картинки считаются по имени, дублей нет |
| Отладка «почему 500» | Logs → искать последний stack trace; плюс `/api/diagnostics` покажет, какие переменные не заданы |

### Диагностика: `/api/diagnostics`

Заменяет ручной осмотр контейнера. Отдаёт статус БД, применённые
миграции, список таблиц, счётчики записей, доступность Redis, запись в
каталог uploads и **какие переменные окружения заданы** (только факт,
без значений — код приглашения не раскрывается).

```bash
# состояние
curl -u "$BASIC_AUTH_USER:$BASIC_AUTH_PASS" \
  https://ваш-сервис.onrender.com/api/diagnostics

# принудительно применить SQL-миграции
curl -u "$BASIC_AUTH_USER:$BASIC_AUTH_PASS" \
  -X POST -H "Content-Type: application/json" \
  -d '{"action":"migrate"}' \
  https://ваш-сервис.onrender.com/api/diagnostics
```

Доступ: Basic Auth (пометка `x-basic-auth: ok` ставится в `src/proxy.ts`)
или активная сессия мессенджера. Эндпоинт **не** входит в открытые пути.

Поля, на которые стоит смотреть:

| Поле | Что означает |
| --- | --- |
| `ok` | `true`, если БД отвечает и все таблицы на месте |
| `database.missingTables` | пусто — схема применена; не пусто — миграция не дошла |
| `database.migrations` | применённые миграции (`0002`…`0005`) |
| `env.*` | `false` — переменная не задана, в `hints` будет подсказка |
| `uploads.writable` | `false` — картинки не сохранятся |
| `redis.configured` | `false` — Redis не подключён, приложение работает в памяти |

⚠️ **Исключение:** если вы забыли задать `BASIC_AUTH_USER` / `BASIC_AUTH_PASS`,
сайт закрыт для всех (401) — и до `/api/diagnostics` тоже не добраться.
Это осознанное fail-closed поведение: сначала задайте эти переменные в
**Environment → Save**, затем пользуйтесь диагностикой.

---

## 11. Сколько стоит: три варианта

| Ресурс | Free | Starter | Ограничения Free |
| --- | --- | --- | --- |
| Web-сервис | ✅ $0 | $7/мес | **засыпает через 15 мин** (пробуждение ~1 мин), 750 ч/мес, **нет диска, нет Shell, нет one-off jobs, нельзя > 1 инстанса**, может рестартнуть в любой момент |
| PostgreSQL | ✅ $0, **удаляется через 30 дней** | $6/мес (`basic-256mb`) | Free: 1 ГБ, без бэкапов, один на workspace |
| Key Value (Redis) | ✅ $0 (in-memory) | $10/мес | Free: данные стираются при рестарте |
| Persistent disk | ❌ | $0.25/ГБ/мес | только на платных |
| Shell / SSH | ❌ | ✅ (оплачивается по времени сессии) | |
| HTTPS, деплой из Git, логи, health-check, rollback, кастомный домен | ✅ | ✅ | |

### Вариант A — рекомендуемый (≈ $13/мес)

Именно он описан в `render.yaml`:

- web `starter` ($7) — никогда не спит, есть диск под картинки;
- Postgres `basic-256mb` ($6) — не удаляется, есть бэкапы;
- Redis **не используется** (нужен только при `numInstances > 1`) — экономия $10/мес;
- диск 1 ГБ ($0.25).

### Вариант B — максимально дешёвый (≈ $6/мес)

То же, но web-сервис на Free:

- Postgres платный (обязательно — иначе данные пропадут);
- web Free: **спит через 15 мин** — семейный чат будет «просыпаться» ~минуту;
- **диска нет** → загруженные картинки и аватары **пропадают при каждом
  редеплое**. Решение: хранить изображения в S3/Cloudinary вместо файлов
  (замените `POST /api/upload`), либо смириться.

```yaml
# отличия от render.yaml
services:
  - type: web
    name: stalker-web
    plan: free
    # блок disk: — убрать
    envVars:
      # UPLOAD_DIR не задавать (по умолчанию public/uploads)
      # ... остальные переменные как в render.yaml
```

### Вариант C — полностью бесплатно ($0)

Если платить не хочется вообще:

- web Free (спит, нет диска, нет Shell);
- БД — **внешний бесплатный Postgres**, который не удаляется: [Neon](https://neon.tech) или [Supabase](https://supabase.com);
- Redis не подключать;
- картинки пропадают при редеплое (см. выше).

Как подключить внешнюю БД:

1. Создайте проект в Neon/Supabase, скопируйте **direct connection string**
   (у Neon — не `-pooler`, а обычный `postgresql://…:5432/db`). Пулер в
   transaction mode ломает длинные SSE-соединения.
2. В Render → `stalker-web` → Environment задайте:
   ```env
   DATABASE_URL=postgresql://user:pass@host:5432/db?sslmode=require
   ```
   `sslmode=require` обязателен — конфиг Drizzle и `pg` подхватят его
   автоматически.
3. Блок `databases:` из `render.yaml` удалите (или пропустите создание БД
   при применении blueprint).

Оговорки варианта C: SSE-соединения через внешний пулер могут рваться
чаще; задержка доставки выше, чем на внутреннем Postgres Render (который
сидит в той же сети).

---

## Локальная проверка перед деплоем

```bash
npx vitest run        # 13 unit-тестов
npx drizzle-kit push  # схема синхронна («No changes detected»)
npm run build         # production-сборка
npm start             # http://localhost:3000
```

Локально переменные берутся из `.env`:

```env
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/app_db
BASIC_AUTH_USER=family
BASIC_AUTH_PASS=change-me-please
FAMILY_INVITE_CODE=family-invite-2026
```
