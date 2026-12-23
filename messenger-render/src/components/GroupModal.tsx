"use client";

import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Loader2, Search, Users, X } from "lucide-react";
import { Avatar } from "@/components/Avatar";
import { api } from "@/lib/client";
import type { PublicUser } from "@/lib/types";

/** Модалка создания группы: выбираем участников по логину/имени. */
export default function GroupModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (conversationId: string) => void;
}) {
  const [title, setTitle] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PublicUser[]>([]);
  const [picked, setPicked] = useState<PublicUser[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setResults([]);
      return;
    }
    const t = window.setTimeout(() => {
      api<{ users: PublicUser[] }>(
        `/api/users/search?q=${encodeURIComponent(q)}`
      )
        .then((d) => setResults(d.users))
        .catch(() => setResults([]));
    }, 220);
    return () => window.clearTimeout(t);
  }, [query]);

  const pickedIds = useMemo(() => new Set(picked.map((p) => p.id)), [picked]);

  function toggle(u: PublicUser) {
    setPicked((prev) =>
      prev.some((p) => p.id === u.id)
        ? prev.filter((p) => p.id !== u.id)
        : [...prev, u]
    );
  }

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const d = await api<{ conversationId: string }>("/api/conversations", {
        method: "POST",
        json: {
          type: "group",
          title: title.trim(),
          memberIds: picked.map((p) => p.id),
        },
      });
      onCreated(d.conversationId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось создать группу");
    } finally {
      setBusy(false);
    }
  }

  const canCreate = title.trim().length >= 2 && picked.length > 0 && !busy;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "var(--scrim)" }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Новая группа"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.16, ease: "easeOut" }}
        className="flex max-h-[90vh] w-full max-w-[440px] flex-col overflow-hidden bg-panel shadow-2xl"
        style={{ borderRadius: 12 }}
      >
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-4">
          <span className="flex items-center gap-2 text-[17px] font-medium text-accent">
            <Users size={18} /> Новая группа
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="flex h-9 w-9 items-center justify-center rounded-full text-ink2 hover:bg-raise hover:text-ink"
          >
            <X size={18} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Название группы"
            maxLength={60}
            className="h-12 w-full rounded-[10px] bg-raise px-4 text-[15px] text-ink placeholder:text-ink3 outline-none focus:ring-2 focus:ring-accent"
          />

          {picked.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {picked.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => toggle(p)}
                  className="flex items-center gap-1.5 rounded-full bg-accentwash py-1 pl-1 pr-2.5 text-[13px] text-ink"
                >
                  <Avatar user={p} size={20} />
                  {p.displayName}
                  <X size={13} className="text-ink2" />
                </button>
              ))}
            </div>
          )}

          <div className="relative mt-3">
            <Search
              size={16}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink3"
            />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Добавить участника по логину"
              className="h-11 w-full rounded-full bg-raise pl-9 pr-4 text-[15px] text-ink placeholder:text-ink3 outline-none focus:ring-2 focus:ring-accent"
            />
          </div>

          <div className="mt-2">
            {results.map((u) => (
              <button
                key={u.id}
                type="button"
                onClick={() => toggle(u)}
                className="flex w-full items-center gap-3 rounded-[10px] px-2 py-2 text-left hover:bg-raise"
              >
                <Avatar user={u} size={40} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-medium text-ink">
                    {u.displayName}
                  </span>
                  <span className="block truncate text-[13px] text-ink2">
                    @{u.username}
                  </span>
                </span>
                <span
                  className={`flex h-5 w-5 items-center justify-center rounded-full border ${
                    pickedIds.has(u.id)
                      ? "border-accent bg-accent"
                      : "border-line"
                  }`}
                >
                  {pickedIds.has(u.id) && (
                    <span className="h-2 w-2 rounded-full bg-white" />
                  )}
                </span>
              </button>
            ))}
            {!results.length && query.trim() && (
              <p className="px-2 py-4 text-center text-[14px] text-ink2">
                Никого не нашли
              </p>
            )}
          </div>

          {error && (
            <p className="mt-3 rounded-[10px] bg-danger/10 px-3 py-2.5 text-[14px] text-danger">
              {error}
            </p>
          )}
        </div>

        <div className="shrink-0 border-t border-line px-4 py-3">
          <button
            type="button"
            onClick={() => void create()}
            disabled={!canCreate}
            className="h-12 w-full rounded-[10px] bg-accent text-[15px] font-medium text-white transition-colors hover:bg-accentpress disabled:opacity-50"
          >
            {busy ? (
              <Loader2 size={17} className="mx-auto animate-spin" />
            ) : (
              `Создать группу${picked.length ? ` (${picked.length})` : ""}`
            )}
          </button>
        </div>
      </motion.div>
    </div>
  );
}
