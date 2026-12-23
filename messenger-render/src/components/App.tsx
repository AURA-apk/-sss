"use client";

import { useEffect, useState } from "react";
import { api, type MeDTO } from "@/lib/client";
import AuthScreen from "@/components/AuthScreen";
import Messenger from "@/components/Messenger";
import { Logo } from "@/components/Logo";

export default function App({ initialUser }: { initialUser: MeDTO | null }) {
  const [me, setMe] = useState<MeDTO | null>(initialUser);
  const [booting, setBooting] = useState(false);

  useEffect(() => {
    if (initialUser) return;
    let alive = true;
    setBooting(true);
    api<{ user: MeDTO }>("/api/me")
      .then((d) => alive && setMe(d.user))
      .catch(() => alive && setMe(null))
      .finally(() => alive && setBooting(false));
    return () => {
      alive = false;
    };
  }, [initialUser]);

  if (booting) {
    return (
      <div className="chat-wall flex h-dvh items-center justify-center">
        <span className="flex h-16 w-16 animate-pulse items-center justify-center rounded-full bg-accent text-accentink shadow-lg">
          <Logo size={34} />
        </span>
      </div>
    );
  }

  if (!me) return <AuthScreen onAuth={setMe} />;

  return <Messenger me={me} onMeChange={setMe} onLogout={() => setMe(null)} />;
}
