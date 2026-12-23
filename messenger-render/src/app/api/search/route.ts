import { requireUser } from "@/lib/auth";
import { fail, ok } from "@/lib/http";
import { searchMessages } from "@/lib/queries";

export const dynamic = "force-dynamic";

/** Полнотекстовый поиск по сообщениям всех диалогов пользователя. */
export async function GET(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }

  const { searchParams } = new URL(req.url);
  const q = searchParams.get("q") ?? "";
  const limit = Math.min(Number(searchParams.get("limit")) || 40, 100);

  const result = await searchMessages(user.id, q, limit);
  return ok(result);
}
