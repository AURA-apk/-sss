import { requireUser } from "@/lib/auth";
import { fail, ok } from "@/lib/http";
import { searchUsers } from "@/lib/queries";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return fail("Не авторизован", 401);
  }

  const { searchParams } = new URL(req.url);
  const q = searchParams.get("q") ?? "";
  const results = await searchUsers(q, user.id, 20);
  return ok({ users: results });
}
