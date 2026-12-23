/**
 * Точка входа сервера: применяет SQL-миграции один раз при старте
 * (и не запускает их во время `next build`).
 */
export async function register() {
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.DISABLE_MIGRATIONS === "true") return;

  try {
    const { ensureMigrationsOnce } = await import("@/db/migrations");
    await ensureMigrationsOnce();
  } catch (err) {
    console.error("[instrumentation] миграции не применились:", err);
  }
}
