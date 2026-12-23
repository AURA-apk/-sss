"use client";

import { Moon, Search, Settings, Sun, Users, X } from "lucide-react";
import { Avatar } from "@/components/Avatar";
import { formatListTime } from "@/lib/client";
import type {
  ConversationDTO,
  MeDTO,
  MessageDTO,
  PublicUser,
} from "@/lib/types";

function preview(c: ConversationDTO, meId: string): string {
  const m = c.lastMessage;
  if (!m) return c.type === "direct" ? "Нет сообщений" : "Группа создана";
  if (m.deleted) return "Сообщение удалено";
  if (m.imageUrl && !m.body) return "📷 Фото";
  const prefix = m.senderId === meId ? "Вы: " : "";
  return prefix + m.body;
}

export default function Sidebar({
  me,
  conversations,
  activeId,
  onSelect,
  search,
  onSearchChange,
  results,
  messageResults,
  onStartChat,
  onOpenGroup,
  online,
  typing,
  loading,
  onOpenSettings,
  dark,
  onToggleTheme,
  className = "",
}: {
  me: MeDTO;
  conversations: ConversationDTO[];
  activeId: string | null;
  onSelect: (id: string) => void;
  search: string;
  onSearchChange: (v: string) => void;
  results: PublicUser[];
  messageResults: MessageDTO[];
  onStartChat: (username: string) => void;
  onOpenGroup: () => void;
  online: Set<string>;
  typing: Record<string, { userId: string; ts: number }>;
  loading: boolean;
  onOpenSettings: () => void;
  dark: boolean;
  onToggleTheme: () => void;
  className?: string;
}) {
  const q = search.trim();
  const showResults = q.length > 0;
  const convTitle = (c: ConversationDTO) =>
    c.title ??
    c.peer?.displayName ??
    c.members.map((m) => m.displayName).join(", ") ??
    "Диалог";

  const Row = ({
    children,
    active,
    onClick,
  }: {
    children: React.ReactNode;
    active?: boolean;
    onClick: () => void;
  }) => (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center gap-3 rounded-[12px] px-2 py-1.5 text-left transition-colors ${
        active ? "bg-accentwash" : "hover:bg-raise"
      }`}
    >
      {children}
    </button>
  );

  return (
    <aside
      className={`flex h-full w-full min-w-0 flex-col bg-panel md:w-[380px] lg:w-[420px] ${className}`}
    >
      {/* поиск + действия */}
      <div className="flex shrink-0 items-center gap-1.5 px-2 py-2">
        <div className="relative min-w-0 flex-1">
          <Search
            size={18}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink3"
          />
          <input
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Поиск людей и сообщений"
            className="h-10 w-full rounded-full bg-raise pl-9 pr-9 text-[15px] text-ink placeholder:text-ink3 outline-none focus:bg-raise2"
          />
          {search && (
            <button
              type="button"
              onClick={() => onSearchChange("")}
              aria-label="Очистить поиск"
              className="absolute right-3 top-1/2 -translate-y-1/2 text-ink3 hover:text-ink"
            >
              <X size={16} />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenGroup}
          aria-label="Новая группа"
          title="Новая группа"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink2 transition-colors hover:bg-raise hover:text-accent"
        >
          <Users size={19} />
        </button>
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label="Сменить тему"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink2 transition-colors hover:bg-raise hover:text-ink"
        >
          {dark ? <Sun size={19} /> : <Moon size={19} />}
        </button>
        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Настройки"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink2 transition-colors hover:bg-raise hover:text-ink"
        >
          <Settings size={19} />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-2">
        {showResults ? (
          <>
            {results.length > 0 && (
              <p className="px-3 pb-1 pt-2 text-[13px] font-medium text-accent">
                Люди
              </p>
            )}
            {results.map((u) => (
              <Row key={u.id} onClick={() => onStartChat(u.username)}>
                <Avatar user={u} size={54} presence online={online.has(u.id)} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[16px] font-medium leading-tight text-ink">
                    {u.displayName}
                  </span>
                  <span className="mt-1 block truncate text-[14.5px] text-ink2">
                    @{u.username}
                    {u.isBot ? " · бот" : ""}
                  </span>
                </span>
              </Row>
            ))}

            {messageResults.length > 0 && (
              <p className="px-3 pb-1 pt-3 text-[13px] font-medium text-accent">
                Сообщения
              </p>
            )}
            {messageResults.map((m) => {
              const conv = conversations.find((c) => c.id === m.conversationId);
              return (
                <Row key={m.id} onClick={() => onSelect(m.conversationId)}>
                  <Avatar
                    user={{
                      displayName: convTitle(conv ?? ({} as ConversationDTO)),
                      color: "#65AADD",
                      avatarUrl: conv?.avatarUrl ?? null,
                    }}
                    size={44}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-medium text-ink">
                      {conv ? convTitle(conv) : "Диалог"}
                    </span>
                    <span className="mt-0.5 block truncate text-[14px] text-ink2">
                      {m.senderName}: {m.body || "📎"}
                    </span>
                  </span>
                  <span className="text-[12px] tnum text-ink3">
                    {formatListTime(m.createdAt)}
                  </span>
                </Row>
              );
            })}

            {!results.length && !messageResults.length && (
              <p className="px-4 py-6 text-center text-[15px] leading-relaxed text-ink2">
                По запросу «{q}» ничего не найдено.
              </p>
            )}
          </>
        ) : loading ? (
          <div className="flex flex-col gap-1 px-1 pt-1">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="flex items-center gap-3 px-2 py-2">
                <div className="h-[54px] w-[54px] shrink-0 animate-pulse rounded-full bg-raise" />
                <div className="min-w-0 flex-1">
                  <div
                    className="h-4 animate-pulse rounded bg-raise"
                    style={{ width: `${45 + (i % 3) * 15}%` }}
                  />
                  <div
                    className="mt-2 h-3.5 animate-pulse rounded bg-raise"
                    style={{ width: `${65 - (i % 3) * 12}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        ) : conversations.length ? (
          conversations.map((c) => {
            const isTyping = !!typing[c.id] && typing[c.id].userId !== me.id;
            const isGroup = c.type !== "direct";
            const peerOnline = !!c.peer && online.has(c.peer.id);
            const title = convTitle(c);

            return (
              <Row key={c.id} active={c.id === activeId} onClick={() => onSelect(c.id)}>
                {isGroup ? (
                  <span className="flex h-[54px] w-[54px] shrink-0 items-center justify-center rounded-full bg-accent text-white">
                    <Users size={24} />
                  </span>
                ) : (
                  <Avatar
                    user={
                      c.peer ?? {
                        displayName: title,
                        color: "#65AADD",
                        avatarUrl: c.avatarUrl,
                      }
                    }
                    size={54}
                    presence={!isGroup}
                    online={peerOnline}
                  />
                )}

                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2">
                    <span className="truncate text-[16px] font-medium leading-tight text-ink">
                      {title}
                    </span>
                    <span className="ml-auto shrink-0 text-[12.5px] tnum text-ink2">
                      {c.lastMessage ? formatListTime(c.lastMessage.createdAt) : ""}
                    </span>
                  </span>
                  <span className="mt-1 flex items-center gap-2">
                    {isTyping ? (
                      <span className="truncate text-[14.5px] text-accent">
                        печатает…
                      </span>
                    ) : (
                      <span
                        className={`truncate text-[14.5px] ${
                          c.unread ? "text-ink" : "text-ink2"
                        }`}
                      >
                        {preview(c, me.id)}
                      </span>
                    )}
                    <span className="ml-auto flex shrink-0 items-center gap-1.5">
                      {c.muted && (
                        <span className="text-[12px] text-ink3" title="Без звука">
                          🔕
                        </span>
                      )}
                      {c.e2eEnabled && (
                        <span className="text-[12px] text-ink3" title="E2EE">
                          🔒
                        </span>
                      )}
                      {c.unread > 0 && (
                        <span className="flex h-[24px] min-w-[24px] items-center justify-center rounded-full bg-badge px-1.5 text-[12.5px] font-medium text-white">
                          {c.unread > 99 ? "99+" : c.unread}
                        </span>
                      )}
                    </span>
                  </span>
                </span>
              </Row>
            );
          })
        ) : (
          <div className="px-6 py-10 text-center">
            <p className="text-[15px] leading-relaxed text-ink2">
              Здесь пока пусто. Найдите собеседника по логину или создайте
              группу — кнопкой «+» сверху.
            </p>
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-3 border-t border-line px-3 py-2.5">
        <Avatar
          user={{
            displayName: me.displayName,
            color: me.color,
            avatarUrl: me.avatarUrl,
          }}
          size={38}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-medium text-ink">
            {me.displayName}
          </span>
          <span className="block truncate text-[13px] text-ink2">
            @{me.username}
          </span>
        </span>
        <button
          type="button"
          onClick={onOpenSettings}
          className="rounded-full bg-accent px-3.5 py-2 text-[13px] font-medium text-white transition-colors hover:bg-accentpress"
        >
          Настройки
        </button>
      </div>
    </aside>
  );
}
