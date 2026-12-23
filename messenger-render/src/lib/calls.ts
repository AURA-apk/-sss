import { calls } from "@/db/schema";
import type { CallDTO } from "@/lib/types";

/** Нормализация строки журнала звонков в DTO. */
export function toCallDTO(row: typeof calls.$inferSelect): CallDTO {
  return {
    id: row.id,
    conversationId: row.conversationId,
    callerId: row.callerId,
    kind: row.kind === "video" ? "video" : "audio",
    status: row.status,
    startedAt: row.startedAt.toISOString(),
    answeredAt: row.answeredAt?.toISOString() ?? null,
    endedAt: row.endedAt?.toISOString() ?? null,
    durationSec: row.durationSec,
  };
}
