"use client";

import { useState } from "react";
import { ArrowRight, Loader2 } from "lucide-react";
import { api, type MeDTO } from "@/lib/client";
import { Logo } from "@/components/Logo";
import { ThemeToggle, useTheme } from "@/components/ThemeToggle";
import { AVATAR_COLORS } from "@/lib/auth-public";

type Mode = "login" | "register";

export default function AuthScreen({
  onAuth,
}: {
  onAuth: (user: MeDTO) => void;
}) {
  const { dark, toggle } = useTheme();
  const [mode, setMode] = useState<Mode>("login");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [color, setColor] = useState<string>(AVATAR_COLORS[0]);
  const [inviteCode, setInviteCode] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res =
        mode === "login"
          ? await api<{ user: MeDTO }>("/api/auth/login", {
              method: "POST",
              json: { identifier, password },
            })
          : await api<{ user: MeDTO }>("/api/auth/register", {
              method: "POST",
              json: {
                email,
                username,
                displayName,
                password,
                color,
                inviteCode: inviteCode.trim(),
              },
            });
      onAuth(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Неизвестная ошибка");
    } finally {
      setBusy(false);
    }
  }

  const field =
    "h-[54px] w-full rounded-[10px] bg-raise px-4 text-[16px] text-ink placeholder:text-ink3 outline-none transition-colors focus:bg-raise2 focus:ring-2 focus:ring-accent";

  return (
    <div className="chat-wall relative flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      <div className="absolute right-4 top-4">
        <ThemeToggle dark={dark} onToggle={toggle} />
      </div>

      <div
        className="w-full max-w-[420px] bg-panel px-6 py-8 shadow-2xl sm:px-10"
        style={{ borderRadius: 20 }}
      >
        <div className="flex flex-col items-center text-center">
          <span className="flex h-[72px] w-[72px] items-center justify-center rounded-full bg-accent text-accentink">
            <Logo size={38} />
          </span>
          <h1 className="mt-4 text-[30px] font-bold leading-tight tracking-tight text-ink">
            Telegram Web
          </h1>
          <p className="mt-1 text-[15px] text-ink2">
            Быстрый. Безопасный. Мощный.
          </p>
        </div>

        <div className="mt-6 flex border-b border-line">
          {(
            [
              ["login", "Вход"],
              ["register", "Регистрация"],
            ] as [Mode, string][]
          ).map(([m, label]) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setMode(m);
                setError(null);
              }}
              className={`flex-1 border-b-2 pb-3 text-[15px] font-medium transition-colors ${
                mode === m
                  ? "border-accent text-accent"
                  : "border-transparent text-ink2 hover:text-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <form onSubmit={submit} className="mt-5 flex flex-col gap-3">
          {mode === "login" ? (
            <>
              <input
                className={field}
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                autoComplete="username"
                placeholder="Логин или email"
                required
              />
              <input
                className={field}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                placeholder="Пароль"
                required
              />
            </>
          ) : (
            <>
              <input
                className={field}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Имя пользователя"
                required
              />
              <div className="flex gap-3">
                <input
                  className={field}
                  value={username}
                  onChange={(e) =>
                    setUsername(e.target.value.replace(/\s+/g, ""))
                  }
                  placeholder="Логин"
                  required
                />
                <input
                  className={field}
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Email"
                  required
                />
              </div>
              <div>
                <p className="px-1 pb-2 text-[13px] text-ink2">
                  Цвет аватара
                </p>
                <div className="flex flex-wrap gap-2.5 px-1">
                  {AVATAR_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={`Цвет ${c}`}
                      onClick={() => setColor(c)}
                      className="flex h-9 w-9 items-center justify-center rounded-full border-[3px] border-transparent transition-transform"
                      style={{
                        background: c,
                        borderColor: color === c ? "var(--accent)" : "transparent",
                        transform: color === c ? "scale(1.06)" : "scale(1)",
                      }}
                    />
                  ))}
                </div>
              </div>
              <input
                className={field}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                placeholder="Пароль (минимум 8 символов)"
                required
              />
              <label className="block">
                <span className="mb-1.5 block px-1 text-[13px] text-ink2">
                  Код приглашения
                </span>
                <input
                  className={field}
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value)}
                  placeholder="Например: family-invite-2026"
                  autoComplete="off"
                  required
                />
              </label>
            </>
          )}

          {error && (
            <p className="rounded-[10px] bg-danger/10 px-3 py-2.5 text-[14px] text-danger">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="mt-1 flex h-[54px] items-center justify-center gap-2 rounded-[10px] bg-accent text-[16px] font-medium text-white transition-colors hover:bg-accentpress active:bg-accentpress disabled:opacity-60"
          >
            {busy ? (
              <Loader2 size={18} className="animate-spin" />
            ) : mode === "login" ? (
              <>
                Войти <ArrowRight size={18} />
              </>
            ) : (
              <>
                Создать аккаунт <ArrowRight size={18} />
              </>
            )}
          </button>
        </form>

        <p className="mt-5 text-center text-[14px] leading-relaxed text-ink2">
          {mode === "login" ? (
            <>
              Нет аккаунта?{" "}
              <button
                type="button"
                onClick={() => setMode("register")}
                className="text-accent hover:underline"
              >
                Зарегистрироваться
              </button>
            </>
          ) : (
            <>
              Уже есть аккаунт?{" "}
              <button
                type="button"
                onClick={() => setMode("login")}
                className="text-accent hover:underline"
              >
                Войти
              </button>
            </>
          )}
        </p>
      </div>

      <p className="mt-4 inline-block rounded-full bg-black/35 px-4 py-2 text-[13px] text-white backdrop-blur-sm">
        Защищённый канал связи · realtime
      </p>
    </div>
  );
}
