import { getCurrentUser } from "@/lib/auth";
import App from "@/components/App";
import type { MeDTO } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function Home() {
  const user = await getCurrentUser();
  const initialUser: MeDTO | null = user
    ? {
        id: user.id,
        email: user.email,
        username: user.username,
        displayName: user.displayName,
        color: user.color,
        avatarUrl: user.avatarUrl,
      }
    : null;

  return <App initialUser={initialUser} />;
}
