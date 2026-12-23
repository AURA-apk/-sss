import { requireUser } from "@/lib/auth";
import { fail } from "@/lib/http";
import {
  closeConnection,
  openConnection,
  onlineUserIds,
  subscribe,
  touchPresence,
  type BusEvent,
} from "@/lib/bus";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const HEARTBEAT_MS = 25_000;

/**
 * Server-Sent Events канал realtime.
 * Клиент держит EventSource открытым, сервер рассылает события через шину.
 */
export async function GET(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }

  const encoder = new TextEncoder();
  let closed = false;
  let finish: () => void = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (payload: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(payload)}\n\n`)
          );
        } catch {
          closed = true;
        }
      };

      const unsubscribe = subscribe((event: BusEvent) => {
        const directed =
          event.recipients.length === 0 ||
          event.recipients.includes("*") ||
          event.recipients.includes(user.id);
        if (directed) write({ type: event.type, payload: event.payload });
      });

      openConnection(user.id);
      write({
        type: "hello",
        payload: { userId: user.id, online: onlineUserIds(), at: Date.now() },
      });

      const heartbeat = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`: ping ${Date.now()}\n\n`));
          touchPresence(user.id);
        } catch {
          closed = true;
        }
      }, HEARTBEAT_MS);

      finish = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        unsubscribe();
        closeConnection(user.id);
        try {
          controller.close();
        } catch {
          /* соединение уже закрыто клиентом */
        }
      };

      req.signal.addEventListener("abort", finish);
    },
    cancel() {
      finish();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
