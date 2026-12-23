"use client";

import { useEffect, useRef, useState } from "react";
import {
  ImagePlus,
  Loader2,
  Mic,
  Pencil,
  Send,
  Smile,
  X,
} from "lucide-react";

const EMOJI = [
  "😀","😄","😅","😂","🙂","😉","😊","😍","😘","😜",
  "🤔","😎","🥳","😴","😢","😭","😡","🤯","🥶","😳",
  "👍","👎","👌","✌️","🤝","👏","🙏","💪","🔥","✨",
  "❤️","🧡","💛","💚","💙","🤍","💀","🎉","🚀","⚡️",
  "✅","❌","⚠️","💡","📷","🎵","☕","🌙","☀️","🛡️",
];

export type SendPayload = { body: string; imageUrl: string | null };

export default function Composer({
  onSend,
  onTyping,
  disabled = false,
  placeholder = "Написать сообщение…",
  replyTo,
  onCancelReply,
  editing,
  onCancelEdit,
}: {
  onSend: (body: string, imageUrl: string | null) => Promise<void> | void;
  onTyping: (isTyping: boolean) => void;
  disabled?: boolean;
  placeholder?: string;
  replyTo: { id: string; name: string; body: string } | null;
  onCancelReply: () => void;
  editing: { id: string; body: string } | null;
  onCancelEdit: () => void;
}) {
  const [text, setText] = useState("");
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [attached, setAttached] = useState<string | null>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastTypingRef = useRef(0);

  // правка подставляет текст сообщения
  useEffect(() => {
    if (editing) {
      setText(editing.body);
      taRef.current?.focus();
    }
  }, [editing]);

  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "0px";
    ta.style.height = `${Math.min(ta.scrollHeight, 140)}px`;
  }, [text]);

  useEffect(() => {
    if (!emojiOpen) return;
    const close = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!t.closest("[data-emoji-panel]")) setEmojiOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [emojiOpen]);

  function notifyTyping() {
    if (editing) return;
    const now = Date.now();
    if (now - lastTypingRef.current < 2200) return;
    lastTypingRef.current = now;
    onTyping(true);
  }

  async function submit() {
    const body = text.trim();
    if ((!body && !attached) || uploading) return;
    const url = attached;
    setText("");
    setAttached(null);
    setEmojiOpen(false);
    onTyping(false);
    lastTypingRef.current = 0;
    await onSend(body, url);
    taRef.current?.focus();
  }

  async function pickFile(file: File) {
    if (!file.type.startsWith("image/")) return;
    setUploading(true);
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
      setAttached(data.url as string);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Ошибка загрузки");
    } finally {
      setUploading(false);
    }
  }

  const canSend = !!text.trim() || !!attached;

  return (
    <div className="relative shrink-0 bg-panel px-2 py-2 sm:px-3">
      {/* ответ / правка */}
      {(replyTo || editing) && (
        <div className="mb-2 flex items-start gap-3 rounded-[12px] border-l-[3px] bg-raise px-3 py-2"
          style={{ borderColor: editing ? "var(--accent)" : "var(--badge-mute)" }}
        >
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium text-accent">
              {editing ? "Редактирование" : `Ответ · ${replyTo?.name}`}
            </p>
            <p className="mt-0.5 truncate text-[14px] text-ink2">
              {editing ? editing.body : replyTo?.body || "📎 вложение"}
            </p>
          </div>
          <button
            type="button"
            onClick={editing ? onCancelEdit : onCancelReply}
            aria-label="Отменить"
            className="mt-0.5 text-ink3 hover:text-ink"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {emojiOpen && (
        <div
          data-emoji-panel
          className="animate-pop absolute bottom-[calc(100%+8px)] left-3 z-20 w-[min(340px,calc(100vw-24px))] border border-line bg-panel p-3 shadow-xl"
          style={{ borderRadius: 12 }}
        >
          <p className="pb-2 text-[13px] font-medium text-ink2">Эмодзи</p>
          <div className="grid max-h-56 grid-cols-10 gap-1 overflow-y-auto">
            {EMOJI.map((e) => (
              <button
                key={e}
                type="button"
                onClick={() => {
                  setText((t) => t + e);
                  taRef.current?.focus();
                }}
                className="flex h-8 items-center justify-center rounded-[6px] text-[17px] transition-transform hover:scale-110 hover:bg-raise"
              >
                {e}
              </button>
            ))}
          </div>
        </div>
      )}

      {attached && (
        <div className="mb-2 inline-flex items-center gap-3 rounded-[12px] bg-raise px-3 py-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={attached} alt="" className="h-12 w-12 rounded-[8px] object-cover" />
          <span className="text-[14px] text-ink2">Фото прикреплено</span>
          <button
            type="button"
            onClick={() => setAttached(null)}
            aria-label="Убрать вложение"
            className="text-ink3 hover:text-danger"
          >
            <X size={16} />
          </button>
        </div>
      )}

      <div className="flex items-end gap-2">
        <div
          className="flex min-w-0 flex-1 items-end gap-1 bg-raise px-1 py-1"
          style={{ borderRadius: 12 }}
        >
          <button
            type="button"
            disabled={disabled}
            onClick={() => fileRef.current?.click()}
            aria-label="Прикрепить изображение"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink2 transition-colors hover:bg-black/5 disabled:opacity-40 dark:hover:bg-white/10"
          >
            {uploading ? (
              <Loader2 size={20} className="animate-spin" />
            ) : (
              <ImagePlus size={20} />
            )}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) pickFile(f);
              e.target.value = "";
            }}
          />

          <button
            type="button"
            disabled={disabled}
            onClick={() => setEmojiOpen((v) => !v)}
            aria-label="Эмодзи"
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-40 ${
              emojiOpen
                ? "bg-accentwash text-accent"
                : "text-ink2 hover:bg-black/5 dark:hover:bg-white/10"
            }`}
          >
            <Smile size={20} />
          </button>

          <textarea
            ref={taRef}
            rows={1}
            value={text}
            disabled={disabled}
            placeholder={placeholder}
            onChange={(e) => {
              setText(e.target.value);
              notifyTyping();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void submit();
              }
              if (e.key === "Escape" && editing) onCancelEdit();
            }}
            className="max-h-[140px] min-h-9 flex-1 resize-none bg-transparent px-1.5 py-2 text-[15px] leading-[1.3] text-ink placeholder:text-ink3 outline-none"
          />
        </div>

        <button
          type="button"
          onClick={() => void submit()}
          disabled={disabled || uploading || !canSend}
          aria-label={editing ? "Сохранить" : "Отправить"}
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors disabled:cursor-default ${
            canSend
              ? "bg-accent text-white hover:bg-accentpress"
              : "bg-raise text-ink3"
          }`}
        >
          {editing ? (
            <Pencil size={19} />
          ) : canSend ? (
            <Send size={20} />
          ) : (
            <Mic size={20} />
          )}
        </button>
      </div>

      <p className="hidden px-1 pt-1.5 text-[12px] text-ink3 sm:block">
        Enter — отправить, Shift + Enter — перенос строки
      </p>
    </div>
  );
}
