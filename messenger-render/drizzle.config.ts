import "dotenv/config";
import { defineConfig } from "drizzle-kit";

/**
 * Конфиг Drizzle Kit.
 *
 * Раньше URL был захардкожен на localhost — из-за этого `drizzle-kit push`
 * на Render падал при сборке. Теперь адрес берётся из окружения:
 *  - локально  → .env (DATABASE_URL)
 *  - на Render → переменная DATABASE_URL из подключённой БД
 */
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: {
    url:
      process.env.DATABASE_URL ??
      "postgresql://postgres:postgres@127.0.0.1:5432/app_db",
    // Render Postgres требует TLS на внешних соединениях;
    // на внутреннем хосте флаг игнорируется
    ssl:
      process.env.DATABASE_URL?.includes("sslmode=require") ||
      process.env.PGSSL === "require"
        ? "require"
        : undefined,
  },
});
