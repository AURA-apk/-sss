/**
 * Скользящее окно в памяти процесса — защита от перебора паролей,
 * спама регистрациями и лавинных загрузок.
 *
 * Один процесс = один bucket; для multi-instance развёртывания
 * переносится на Redis/Postgres без изменения интерфейса.
 */
const buckets = (
  globalThis as unknown as { __rateBuckets?: Map<string, number[]> }
).__rateBuckets ??
  ((globalThis as unknown as { __rateBuckets?: Map<string, number[]> })
    .__rateBuckets = new Map<string, number[]>());

export function rateLimit(
  key: string,
  limit: number,
  windowMs: number
): { ok: boolean; retryAfterSec: number } {
  const now = Date.now();
  const hits = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);

  if (hits.length >= limit) {
    const oldest = hits[0] ?? now;
    buckets.set(key, hits);
    return {
      ok: false,
      retryAfterSec: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)),
    };
  }

  hits.push(now);
  buckets.set(key, hits);

  // подчистка, чтобы карта не росла бесконечно
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) {
      if (!v.some((t) => now - t < windowMs)) buckets.delete(k);
    }
  }

  return { ok: true, retryAfterSec: 0 };
}

/** Клиентский адрес с учётом доверенного прокси. */
export function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  const real = req.headers.get("x-real-ip");
  if (real) return real.trim();
  return "local";
}
