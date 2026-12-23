/**
 * Мини-шина клиентских событий: один EventSource в Messenger'е
 * рассылает кадры всем слушателям (сейчас — слой звонков).
 */
import type { RealtimeEvent } from "@/lib/types";

type Handler = (event: RealtimeEvent) => void;

const store = globalThis as unknown as { __clientBus?: Set<Handler> };
const handlers: Set<Handler> =
  store.__clientBus ?? (store.__clientBus = new Set<Handler>());

export function publishClientEvent(event: RealtimeEvent): void {
  for (const h of Array.from(handlers)) {
    try {
      h(event);
    } catch {
      /* один слушатель не должен ронять остальных */
    }
  }
}

export function subscribeClientEvents(handler: Handler): () => void {
  handlers.add(handler);
  return () => {
    handlers.delete(handler);
  };
}
