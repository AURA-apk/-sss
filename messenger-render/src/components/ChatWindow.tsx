"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  ChevronLeft,
  Lock,
  MoreVertical,
  Pencil,
  Phone,
  Reply,
  Smile,
  Trash2,
  Users,
  Video,
} from "lucide-react";
import { Avatar } from "@/components/Avatar";
import { dayLabel, formatTime, relativeSeen } from "@/lib/client";
import type {
  CallDTO,
  MeDTO,
  MessageDTO,
  PublicUser,
} from "@/lib/types";

const QUICK_REACTIONS = ["👍", "❤️", "🔥", "😂", "😮", "😢", "🙏", "✅"];

type FeedItem =
  | { kind: "message"; at: string; message: MessageDTO }
  | { kind: "call"; at: string; call: CallDTO };

function callLabel(c: CallDTO, myId: string): string {
  const out = c.callerId === myId;
  const type = c.kind === "video" ? "Видеозвонок" : "Звонок";
  const dir = out ? "исходящий" : "входящий";
  const dur = c.durationSec > 0 ? ` · ${fmtSec(c.durationSec)}` : "";
  if (c.status === "missed") return `${type} · не отвечено`;
  if (c.status === "declined")
    return `${type} · ${out ? "отклонён" : "вы отклонили"}`;
  if (c.status === "failed") return `${type} · ошибка соединения`;
  if (c.status === "answered") return `${type} · ${dir}${dur}`;
  return `${type} · ${dir}`;
}

function fmtSec(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function TypingDots() {
  return (
    <span className="animate-typing inline-flex items-center gap-1">
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
    </span>
  );
}

export default function ChatWindow({
  me,
  peer,
  title,
  isGroup,
  members,
  messages,
  calls,
  theirLastRead,
  peerTyping,
  loading,
  e2eEnabled,
  onBack,
  onSend,
  onTyping,
  onDelete,
  onEdit,
  onReply,
  onReact,
  onOpenImage,
  onMenu,
  onStartCall,
  onToggleE2e,
}: {
  me: MeDTO;
  peer: PublicUser | null;
  title: string;
  isGroup: boolean;
  members: PublicUser[];
  messages: MessageDTO[];
  calls: CallDTO[];
  theirLastRead: string;
  peerTyping: boolean;
  loading: boolean;
  e2eEnabled: boolean;
  onBack: () => void;
  onSend: (body: string, imageUrl: string | null) => Promise<void> | void;
  onTyping: (isTyping: boolean) => void;
  onDelete: (id: string) => void;
  onEdit: (m: MessageDTO, body: string) => void;
  onReply: (m: MessageDTO) => void;
  onReact: (m: MessageDTO, emoji: string) => void;
  onOpenImage: (url: string) => void;
  onMenu: () => void;
  onStartCall: (kind: "audio" | "video") => void;
  onToggleE2e: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const [hovered, setHovered] = useState<string | null>(null);
  const [reactFor, setReactFor] = useState<string | null>(null);

  const scrollDown = (smooth = true) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  };

  useLayoutEffect(() => {
    scrollDown(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peer?.id, title]);

  useEffect(() => {
    if (stickRef.current) scrollDown();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages.length, messages[messages.length - 1]?.id]);

  function onScroll() {
    const el = scrollRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
  }

  const readTs = new Date(theirLastRead).getTime();

  const items: FeedItem[] = [
    ...calls.map((c) => ({ kind: "call" as const, at: c.startedAt, call: c })),
    ...messages.map((m) => ({
      kind: "message" as const,
      at: m.createdAt,
      message: m,
    })),
  ].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));

  const avatarUser: PublicUser = peer ?? {
    id: "",
    username: "",
    displayName: title,
    color: "#65AADD",
    avatarUrl: null,
    online: false,
    lastSeenAt: null,
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line bg-panel px-2 sm:px-3">
        <button
          type="button"
          onClick={onBack}
          aria-label="Назад"
          className="-ml-0.5 flex h-10 w-10 items-center justify-center rounded-full text-ink2 hover:bg-raise hover:text-ink md:hidden"
        >
          <ChevronLeft size={24} />
        </button>

        {isGroup ? (
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent text-white">
            <Users size={19} />
          </span>
        ) : (
          <Avatar user={avatarUser} size={40} presence online={!!peer?.online} />
        )}

        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 truncate text-[16px] font-medium leading-tight text-ink">
            {title}
            <button
              type="button"
              onClick={onToggleE2e}
              aria-label={
                e2eEnabled
                  ? "Выключить сквозное шифрование"
                  : "Включить сквозное шифрование"
              }
              title={
                e2eEnabled
                  ? "Сквозное шифрование включено"
                  : "Включить сквозное шифрование"
              }
              className="shrink-0"
            >
              <Lock
                size={13}
                className={e2eEnabled ? "text-accent" : "text-ink3"}
              />
            </button>
          </p>
          <p className="mt-0.5 truncate text-[13.5px] leading-tight">
            {isGroup ? (
              <span className="text-ink2">
                {members.length + 1} участник(ов)
                {members.slice(0, 3).map((m) => ` · ${m.displayName}`)}
              </span>
            ) : peerTyping ? (
              <span className="inline-flex items-center gap-1.5 text-accent">
                печатает
                <TypingDots />
              </span>
            ) : peer ? (
              peer.online ? (
                <span className="text-ink2">в сети</span>
              ) : (
                <span className="text-ink2">
                  {relativeSeen(peer.lastSeenAt, peer.online)}
                </span>
              )
            ) : (
              <span className="text-ink2">—</span>
            )}
          </p>
        </div>

        {!isGroup && (
          <>
            <button
              type="button"
              onClick={() => onStartCall("audio")}
              aria-label="Аудиозвонок"
              className="flex h-10 w-10 items-center justify-center rounded-full text-ink2 transition-colors hover:bg-accentwash hover:text-accent"
            >
              <Phone size={19} />
            </button>
            <button
              type="button"
              onClick={() => onStartCall("video")}
              aria-label="Видеозвонок"
              className="flex h-10 w-10 items-center justify-center rounded-full text-ink2 transition-colors hover:bg-accentwash hover:text-accent"
            >
              <Video size={19} />
            </button>
          </>
        )}
        <button
          type="button"
          onClick={onMenu}
          aria-label="Меню"
          className="flex h-10 w-10 items-center justify-center rounded-full text-ink2 transition-colors hover:bg-raise hover:text-ink"
        >
          <MoreVertical size={20} />
        </button>
      </header>

      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="chat-wall min-h-0 flex-1 overflow-y-auto px-2 py-3 sm:px-4"
      >
        <div className="mx-auto flex w-full max-w-[720px] flex-col">
          {loading && !messages.length ? (
            <div className="flex flex-col items-end gap-2 pt-6">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="h-12 animate-pulse bg-out/70"
                  style={{
                    width: `${62 - i * 12}%`,
                    borderRadius: 12,
                    opacity: 0.7 - i * 0.15,
                  }}
                />
              ))}
            </div>
          ) : !messages.length && !calls.length ? (
            <div className="flex items-center justify-center py-24">
              <span className="rounded-full bg-black/35 px-4 py-2 text-[14px] text-white backdrop-blur-sm">
                {isGroup
                  ? "В группе пока нет сообщений — напишите первым"
                  : "Нет сообщений — напишите первым"}
              </span>
            </div>
          ) : (
            items.map((item) => {
              if (item.kind === "call") {
                const c = item.call;
                const attention =
                  c.status === "missed" || c.status === "declined";
                return (
                  <div key={`call-${c.id}`} className="my-3 flex justify-center">
                    <span className="flex items-center gap-2 rounded-full bg-black/35 px-3.5 py-1.5 text-[13px] text-white backdrop-blur-sm">
                      {c.kind === "video" ? <Video size={14} /> : <Phone size={14} />}
                      <span>{callLabel(c, me.id)}</span>
                      <span className="tnum opacity-75">
                        {formatTime(c.startedAt)}
                      </span>
                      {attention && (
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ background: "var(--danger)" }}
                        />
                      )}
                    </span>
                  </div>
                );
              }

              const m = item.message;
              const mi = messages.indexOf(m);
              const mine = m.senderId === me.id;
              const prev = mi > 0 ? messages[mi - 1] : undefined;
              const next =
                mi >= 0 && mi < messages.length - 1 ? messages[mi + 1] : null;
              const newDay =
                !prev || dayLabel(prev.createdAt) !== dayLabel(m.createdAt);
              const continues =
                !!prev &&
                !newDay &&
                prev.senderId === m.senderId &&
                new Date(m.createdAt).getTime() -
                  new Date(prev.createdAt).getTime() <
                  5 * 60 * 1000;
              const isTail =
                !next ||
                next.senderId !== m.senderId ||
                dayLabel(next.createdAt) !== dayLabel(m.createdAt);

              const timeColor = mine ? "var(--time-out)" : "var(--time-in)";
              const isRead =
                mine && !m.deleted && readTs >= new Date(m.createdAt).getTime();

              return (
                <motion.div
                  key={m.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.18, ease: "easeOut" }}
                  className={newDay ? "pt-0.5" : ""}
                  onMouseEnter={() => setHovered(m.id)}
                  onMouseLeave={() => {
                    setHovered((h) => (h === m.id ? null : h));
                    setReactFor((r) => (r === m.id ? null : r));
                  }}
                >
                  {newDay && (
                    <div className="my-3 flex justify-center">
                      <span className="rounded-full bg-black/35 px-3 py-1 text-[13px] font-medium text-white backdrop-blur-sm">
                        {dayLabel(m.createdAt)}
                      </span>
                    </div>
                  )}

                  <div
                    className={`flex items-end ${
                      mine ? "justify-end" : "justify-start"
                    } ${newDay ? "" : continues ? "mt-0.5" : "mt-2"}`}
                  >
                    {!mine && (
                      <span
                        className={`mr-2 w-[34px] shrink-0 self-end ${
                          continues || !isGroup ? "invisible" : ""
                        }`}
                      >
                        {isGroup && !continues && (
                          <Avatar user={avatarUser} size={34} />
                        )}
                      </span>
                    )}

                    <div className="relative max-w-[82%] sm:max-w-[70%]">
                      {/* автор в группе */}
                      {isGroup && !mine && !continues && (
                        <p
                          className="mb-0.5 ml-1 truncate text-[13px] font-medium"
                          style={{ color: m.senderColor }}
                        >
                          {m.senderName}
                        </p>
                      )}

                      <div
                        className={`msg ${mine ? "msg-out" : "msg-in"} ${
                          isTail ? "tail" : ""
                        } px-2.5 py-1.5`}
                      >
                        {/* цитата */}
                        {m.replyTo && (
                          <div
                            className="mb-1 border-l-[3px] pl-2"
                            style={{
                              borderColor: mine ? "rgba(0,0,0,.35)" : "var(--accent)",
                            }}
                          >
                            <p className="truncate text-[13px] font-medium opacity-80">
                              {m.replyTo.senderName}
                            </p>
                            <p className="truncate text-[13.5px] opacity-70">
                              {m.replyTo.deleted
                                ? "сообщение удалено"
                                : m.replyTo.body || "📎 вложение"}
                            </p>
                          </div>
                        )}

                        {m.imageUrl && (
                          <button
                            type="button"
                            onClick={() => onOpenImage(m.imageUrl!)}
                            className="mb-1 block overflow-hidden rounded-[10px]"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={m.imageUrl}
                              alt=""
                              loading="lazy"
                              className="max-h-[320px] w-full max-w-[340px] object-cover"
                            />
                          </button>
                        )}

                        {m.deleted ? (
                          <p className="text-[15px] italic opacity-60">
                            Сообщение удалено
                          </p>
                        ) : (
                          m.body && (
                            <p className="whitespace-pre-wrap text-[15px] leading-[1.35]">
                              {m.body}
                              <span className="inline-block h-0 w-[58px]" />
                            </p>
                          )
                        )}

                        <span
                          className={`absolute bottom-1 right-2 flex select-none items-center gap-1 text-[11px] leading-none tnum ${
                            m.imageUrl && !m.body && !m.deleted
                              ? "rounded-full bg-black/45 px-1.5 py-1 text-white"
                              : ""
                          }`}
                          style={{
                            color: m.imageUrl && !m.body ? undefined : timeColor,
                          }}
                        >
                          {formatTime(m.createdAt)}
                          {m.editedAt && !m.deleted && (
                            <span className="opacity-70">изм.</span>
                          )}
                          {mine && !m.deleted && (
                            <svg
                              width="16"
                              height="11"
                              viewBox="0 0 16 11"
                              fill="none"
                              aria-label={isRead ? "Прочитано" : "Доставлено"}
                            >
                              <path
                                d="M1 5.6L4.2 9L10.4 1.8"
                                stroke="currentColor"
                                strokeWidth="1.4"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                              {isRead && (
                                <path
                                  d="M6.4 5.6L9.6 9L15.4 1.8"
                                  stroke="currentColor"
                                  strokeWidth="1.4"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                />
                              )}
                            </svg>
                          )}
                        </span>

                        {/* реакции */}
                        {m.reactions.length > 0 && (
                          <div
                            className={`mt-1 flex flex-wrap gap-1 ${
                              mine ? "justify-end" : ""
                            }`}
                          >
                            {m.reactions.map((r) => (
                              <button
                                key={r.emoji}
                                type="button"
                                onClick={() => onReact(m, r.emoji)}
                                className={`flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[12.5px] ${
                                  r.mine
                                    ? "bg-accentwash text-accent"
                                    : "bg-black/10 text-ink2 dark:bg-white/10"
                                }`}
                                title={`${r.userIds.length}`}
                              >
                                <span>{r.emoji}</span>
                                {r.userIds.length > 1 && (
                                  <span className="tnum">{r.userIds.length}</span>
                                )}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* действия при наведении */}
                      {hovered === m.id && !m.deleted && (
                        <div
                          className={`absolute top-0 flex flex-col gap-1 ${
                            mine ? "-left-10" : "-right-10"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setReactFor((r) => (r === m.id ? null : m.id))
                          }
                            aria-label="Реакция"
                            className="flex h-7 w-7 items-center justify-center rounded-full bg-panel text-ink2 shadow-md hover:text-accent"
                          >
                            <Smile size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => onReply(m)}
                            aria-label="Ответить"
                            className="flex h-7 w-7 items-center justify-center rounded-full bg-panel text-ink2 shadow-md hover:text-accent"
                          >
                            <Reply size={14} />
                          </button>
                          {mine && (
                            <>
                              <button
                                type="button"
                                onClick={() => onEdit(m, m.body)}
                                aria-label="Редактировать"
                                className="flex h-7 w-7 items-center justify-center rounded-full bg-panel text-ink2 shadow-md hover:text-accent"
                              >
                                <Pencil size={14} />
                              </button>
                              <button
                                type="button"
                                onClick={() => onDelete(m.id)}
                                aria-label="Удалить"
                                className="flex h-7 w-7 items-center justify-center rounded-full bg-panel text-ink2 shadow-md hover:text-danger"
                              >
                                <Trash2 size={14} />
                              </button>
                            </>
                          )}
                        </div>
                      )}

                      {/* панель реакций */}
                      {reactFor === m.id && (
                        <div
                          className={`absolute top-8 z-20 flex gap-1 rounded-full border border-line bg-panel px-2 py-1.5 shadow-xl ${
                            mine ? "right-0" : "left-0"
                          }`}
                        >
                          {QUICK_REACTIONS.map((e) => (
                            <button
                              key={e}
                              type="button"
                              onClick={() => {
                                onReact(m, e);
                                setReactFor(null);
                              }}
                              className="flex h-7 w-7 items-center justify-center rounded-full text-[16px] transition-transform hover:scale-125"
                            >
                              {e}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </motion.div>
              );
            })
          )}

          {peerTyping && messages.length > 0 && !isGroup && (
            <div className="mt-2 flex items-end">
              <span className="mr-2 w-[34px] shrink-0">
                <Avatar user={avatarUser} size={34} />
              </span>
              <span className="msg msg-in tail flex items-center gap-1 px-4 py-3 text-accent">
                <TypingDots />
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
