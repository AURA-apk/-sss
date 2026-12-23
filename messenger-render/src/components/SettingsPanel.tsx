"use client";

import { useRef, useState } from "react";
import { motion } from "framer-motion";
import { Camera, Check, Loader2, X } from "lucide-react";
import { Avatar } from "@/components/Avatar";
import { api, type MeDTO } from "@/lib/client";
import { AVATAR_COLORS } from "@/lib/auth-public";

function Switch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={onChange}
      className="relative h-[26px] w-[46px] shrink-0 rounded-full transition-colors"
      style={{ background: checked ? "var(--accent)" : "var(--badge-mute)" }}
    >
      <span
        className="absolute top-[3px] h-5 w-5 rounded-full bg-white transition-all"
        style={{ left: checked ? 23 : 3 }}
      />
    </button>
  );
}

export default function SettingsPanel({
  me,
  dark,
  onToggleTheme,
  onSave,
  onClose,
  onLogout,
}: {
  me: MeDTO;
  dark: boolean;
  onToggleTheme: () => void;
  onSave: (patch: Partial<MeDTO>) => Promise<void>;
  onClose: () => void;
  onLogout: () => void;
}) {
  const [displayName, setDisplayName] = useState(me.displayName);
  const [username, setUsername] = useState(me.username);
  const [color, setColor] = useState(me.color);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(me.avatarUrl);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  async function uploadAvatar(file: File) {
    if (!file.type.startsWith("image/")) return;
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/upload", {
        method: "POST",
        body: form,
        headers: { "X-Requested-With": "stm" },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Ошибка загрузки");
      setAvatarUrl(data.url as string);
      await onSave({ avatarUrl: data.url as string });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка загрузки");
    } finally {
      setUploading(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await onSave({ displayName, username, color });
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2200);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка сохранения");
    } finally {
      setBusy(false);
    }
  }

  const field =
    "h-12 w-full rounded-[10px] bg-raise px-4 text-[15px] text-ink placeholder:text-ink3 outline-none transition-colors focus:ring-2 focus:ring-accent";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "var(--scrim)" }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.16, ease: "easeOut" }}
        className="max-h-[92vh] w-full max-w-[420px] overflow-y-auto bg-panel shadow-2xl"
        style={{ borderRadius: 12 }}
        role="dialog"
        aria-modal="true"
        aria-label="Настройки"
      >
        <div className="sticky top-0 z-10 flex h-14 items-center justify-between border-b border-line bg-panel px-4">
          <span className="text-[17px] font-medium text-accent">Настройки</span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="flex h-9 w-9 items-center justify-center rounded-full text-ink2 hover:bg-raise hover:text-ink"
          >
            <X size={20} />
          </button>
        </div>

        <form onSubmit={submit} className="flex flex-col gap-4 px-4 py-5">
          <div className="flex flex-col items-center">
            <span className="relative">
              <Avatar
                user={{ displayName, color, avatarUrl }}
                size={84}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                aria-label="Загрузить аватар"
                className="absolute -bottom-1 -right-1 flex h-9 w-9 items-center justify-center rounded-full bg-accent text-white shadow-md transition-colors hover:bg-accentpress"
              >
                {uploading ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : (
                  <Camera size={15} />
                )}
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void uploadAvatar(f);
                  e.target.value = "";
                }}
              />
            </span>
            <p className="mt-3 text-[17px] font-medium text-ink">
              {displayName || "—"}
            </p>
            <p className="text-[14px] text-ink2">@{username || "—"}</p>
            {avatarUrl && (
              <button
                type="button"
                onClick={() => {
                  setAvatarUrl(null);
                  void onSave({ avatarUrl: null });
                }}
                className="mt-1 text-[13px] text-accent hover:underline"
              >
                Убрать фото
              </button>
            )}
          </div>

          <label className="block">
            <span className="mb-1.5 block px-1 text-[13px] text-ink2">
              Имя
            </span>
            <input
              className={field}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              maxLength={40}
              required
            />
          </label>

          <label className="block">
            <span className="mb-1.5 block px-1 text-[13px] text-ink2">
              Логин
            </span>
            <input
              className={field}
              value={username}
              onChange={(e) => setUsername(e.target.value.replace(/\s+/g, ""))}
              maxLength={20}
              required
            />
          </label>

          <div>
            <span className="mb-2 block px-1 text-[13px] text-ink2">
              Цвет аватара
            </span>
            <div className="flex flex-wrap gap-2.5 px-1">
              {AVATAR_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Цвет ${c}`}
                  onClick={() => setColor(c)}
                  className="flex h-9 w-9 items-center justify-center rounded-full border-[3px] border-transparent"
                  style={{
                    background: c,
                    borderColor: color === c ? "var(--accent)" : "transparent",
                  }}
                >
                  {color === c && <Check size={16} color="#fff" />}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between rounded-[10px] bg-raise px-4 py-3">
            <span className="text-[15px] text-ink">Тёмная тема</span>
            <Switch checked={dark} onChange={onToggleTheme} />
          </div>

          <p className="px-1 text-[13px] text-ink2">Email: {me.email}</p>

          {error && (
            <p className="rounded-[10px] bg-danger/10 px-3 py-2.5 text-[14px] text-danger">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="h-12 rounded-[10px] bg-accent text-[15px] font-medium text-white transition-colors hover:bg-accentpress disabled:opacity-60"
          >
            {busy ? (
              <Loader2 size={17} className="mx-auto animate-spin" />
            ) : saved ? (
              "Сохранено"
            ) : (
              "Сохранить"
            )}
          </button>

          <button
            type="button"
            onClick={onLogout}
            className="h-12 rounded-[10px] bg-raise text-[15px] font-medium text-danger transition-colors hover:bg-danger hover:text-white"
          >
            Выйти из аккаунта
          </button>
        </form>
      </motion.div>
    </div>
  );
}
