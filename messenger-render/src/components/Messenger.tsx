"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import Sidebar from "@/components/Sidebar";
import ChatWindow from "@/components/ChatWindow";
import Composer from "@/components/Composer";
import SettingsPanel from "@/components/SettingsPanel";
import CallLayer from "@/components/CallLayer";
import GroupModal from "@/components/GroupModal";
import { Logo } from "@/components/Logo";
import { useTheme } from "@/components/ThemeToggle";
import { api, type MeDTO } from "@/lib/client";
import { publishClientEvent } from "@/lib/client-bus";
import {
  decryptText,
  deriveConversationKey,
  encryptText,
  ensureKeyPair,
  loadKeys,
} from "@/lib/e2e";
import {
  bumpAttempt,
  dequeue,
  enqueue,
  getQueue,
  loadFeedCache,
  newClientId,
  saveFeedCache,
  type PendingMessage,
} from "@/lib/offline";
import { notifyLocal, registerServiceWorker } from "@/lib/notify";
import type {
  CallDTO,
  CallKind,
  ConversationDTO,
  MessageDTO,
  PublicUser,
  RealtimeEvent,
} from "@/lib/types";

type TypingMap = Record<string, { userId: string; ts: number }>;
type ReplyTarget = { id: string; name: string; body: string } | null;
type EditTarget = { id: string; body: string } | null;
type ActiveMeta = {
  type: "direct" | "group" | "channel";
  title: string | null;
  e2eEnabled: boolean;
  members: PublicUser[];
};

export default function Messenger({
  me,
  onMeChange,
  onLogout,
}: {
  me: MeDTO;
  onMeChange: (u: MeDTO) => void;
  onLogout: () => void;
}) {
  const { dark, toggle } = useTheme();

  const [conversations, setConversations] = useState<ConversationDTO[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [meta, setMeta] = useState<ActiveMeta | null>(null);
  const [messages, setMessages] = useState<MessageDTO[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [decrypted, setDecrypted] = useState<Record<string, string>>({});
  const [theirLastRead, setTheirLastRead] = useState<string>(
    new Date(0).toISOString()
  );
  const [calls, setCalls] = useState<CallDTO[]>([]);
  const [feedNonce, setFeedNonce] = useState(0);
  const [online, setOnline] = useState<Set<string>>(new Set());
  const [typing, setTyping] = useState<TypingMap>({});
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<PublicUser[]>([]);
  const [messageResults, setMessageResults] = useState<MessageDTO[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<ReplyTarget>(null);
  const [editing, setEditing] = useState<EditTarget>(null);
  const [callRequest, setCallRequest] = useState<{
    conversationId: string;
    kind: CallKind;
    n: number;
  } | null>(null);
  const [isOffline, setIsOffline] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);

  const activeRef = useRef<string | null>(null);
  const meRef = useRef(me.id);
  const typingTimers = useRef<Record<string, number>>({});
  const noticeTimer = useRef<number | undefined>(undefined);
  const convRef = useRef<ConversationDTO[]>([]);
  const e2eKeyRef = useRef<CryptoKey | null>(null);

  activeRef.current = activeId;
  meRef.current = me.id;
  convRef.current = conversations;

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), 4200);
  }, []);

  const loadConversations = useCallback(async () => {
    try {
      const d = await api<{ conversations: ConversationDTO[] }>(
        "/api/conversations"
      );
      setConversations(d.conversations);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Ошибка загрузки");
    } finally {
      setListLoading(false);
    }
  }, [showNotice]);

  const markRead = useCallback((cid: string) => {
    api(`/api/conversations/${cid}/read`, { method: "POST" }).catch(() => {});
    setConversations((prev) =>
      prev.map((c) => (c.id === cid ? { ...c, unread: 0 } : c))
    );
  }, []);

  /* ——— realtime ——— */
  useEffect(() => {
    const es = new EventSource("/api/events");

    const handle = (ev: RealtimeEvent) => {
      publishClientEvent(ev);

      switch (ev.type) {
        case "hello":
          setOnline(new Set<string>(ev.payload.online ?? []));
          break;
        case "presence": {
          const { userId, online: isOn } = ev.payload as {
            userId: string;
            online: boolean;
          };
          setOnline((prev) => {
            const next = new Set(prev);
            if (isOn) next.add(userId);
            else next.delete(userId);
            return next;
          });
          break;
        }
        case "message:created":
        case "message:updated": {
          const { message, conversationId } = ev.payload as {
            message: MessageDTO;
            conversationId: string;
          };

          if (conversationId === activeRef.current) {
            setMessages((prev) => {
              const byClient = message.clientId
                ? prev.findIndex(
                    (m) => m.clientId === message.clientId && m.id !== message.id
                  )
                : -1;
              if (byClient >= 0) {
                const copy = [...prev];
                copy[byClient] = message;
                return copy;
              }
              return prev.some((m) => m.id === message.id)
                ? prev.map((m) => (m.id === message.id ? message : m))
                : [...prev, message];
            });
            if (
              ev.type === "message:created" &&
              message.senderId !== meRef.current
            ) {
              markRead(conversationId);
            }
          }

          if (ev.type === "message:created" && message.senderId !== meRef.current) {
            notifyIfWanted(conversationId, message);
          }

          setTyping((prev) => {
            if (!prev[conversationId]) return prev;
            const next = { ...prev };
            delete next[conversationId];
            return next;
          });
          void loadConversations();
          break;
        }
        case "message:deleted": {
          const { message } = ev.payload as { message: MessageDTO };
          setMessages((prev) =>
            prev.map((m) => (m.id === message.id ? message : m))
          );
          void loadConversations();
          break;
        }
        case "typing": {
          const { conversationId, userId, isTyping } = ev.payload as {
            conversationId: string;
            userId: string;
            isTyping: boolean;
          };
          if (userId === meRef.current) break;
          if (!isTyping) {
            setTyping((prev) => {
              const next = { ...prev };
              delete next[conversationId];
              return next;
            });
            break;
          }
          setTyping((prev) => ({
            ...prev,
            [conversationId]: { userId, ts: Date.now() },
          }));
          window.clearTimeout(typingTimers.current[conversationId]);
          typingTimers.current[conversationId] = window.setTimeout(() => {
            setTyping((prev) => {
              const next = { ...prev };
              delete next[conversationId];
              return next;
            });
          }, 4000);
          break;
        }
        case "read": {
          // прочитано на другом устройстве — пересчитываем счётчики
          void loadConversations();
          const { conversationId, userId, at } = ev.payload as {
            conversationId: string;
            userId: string;
            at?: string;
          };
          if (
            userId !== meRef.current &&
            conversationId === activeRef.current &&
            at
          ) {
            setTheirLastRead(at);
          }
          break;
        }
        case "conversation:updated":
          void loadConversations();
          break;
      }
    };

    es.onmessage = (e) => {
      try {
        handle(JSON.parse(e.data) as RealtimeEvent);
      } catch {
        /* битый кадр */
      }
    };

    return () => {
      es.close();
      Object.values(typingTimers.current).forEach((t) => window.clearTimeout(t));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadConversations, markRead]);

  /* ——— системные уведомления ——— */
  const notifyIfWanted = useCallback(
    (conversationId: string, message: MessageDTO) => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        if (conversationId === activeRef.current) return;
      }
      const conv = convRef.current.find((c) => c.id === conversationId);
      const title = conv
        ? conv.title ?? conv.peer?.displayName ?? "Сообщение"
        : "Сообщение";
      const body = `${message.senderName}: ${message.body || "📎 вложение"}`;
      notifyLocal(title, {
        body,
        tag: conversationId,
        data: { url: "/" },
      });
    },
    []
  );

  useEffect(() => {
    registerServiceWorker();
  }, []);

  /* ——— офлайн: очередь и восстановление связи ——— */
  const flushQueue = useCallback(async () => {
    const q = await getQueue();
    if (!q.length) return;
    let sent = 0;
    for (const item of [...q]) {
      try {
        await api(`/api/conversations/${item.conversationId}/messages`, {
          method: "POST",
          json: {
            body: item.body,
            imageUrl: item.imageUrl,
            enc: item.enc,
            replyToId: item.replyToId,
            clientId: item.clientId,
          },
        });
        await dequeue(item.clientId);
        sent++;
      } catch {
        const attempts = await bumpAttempt(item.clientId);
        if (attempts > 5) await dequeue(item.clientId);
        break;
      }
    }
    setPendingCount((await getQueue()).length);
    if (sent) {
      showNotice(`Отправлено из очереди: ${sent}`);
      if (activeRef.current) void loadFeed(activeRef.current, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showNotice]);

  useEffect(() => {
    void getQueue().then((q) => setPendingCount(q.length));
    const on = () => {
      setIsOffline(false);
      void flushQueue();
    };
    const off = () => setIsOffline(true);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    setIsOffline(typeof navigator !== "undefined" && !navigator.onLine);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, [flushQueue]);

  /* ——— лента и метаданные диалога ——— */
  const loadFeed = useCallback(
    async (cid: string, silent = false) => {
      if (!silent) setMessagesLoading(true);
      try {
        const d = await api<{
          messages: MessageDTO[];
          calls: CallDTO[];
          theirLastRead: string;
          type: "direct" | "group" | "channel";
          e2eEnabled: boolean;
          title: string | null;
        }>(`/api/conversations/${cid}/messages`);
        setMessages(d.messages);
        setCalls(d.calls ?? []);
        setTheirLastRead(d.theirLastRead);
        void saveFeedCache(cid, d).catch(() => {});
        if (!silent) markRead(cid);
      } catch (err) {
        if (!silent) {
          const cached = await loadFeedCache<{
            messages: MessageDTO[];
            calls: CallDTO[];
          }>(cid);
          if (cached) {
            setMessages(cached.messages ?? []);
            setCalls(cached.calls ?? []);
            showNotice("Нет сети — показан кэш");
          } else if (err instanceof Error) {
            showNotice(err.message);
          }
        }
      } finally {
        if (!silent) setMessagesLoading(false);
      }
    },
    [markRead, showNotice]
  );

  // участники + тип + ключи E2EE
  const loadMeta = useCallback(
    async (cid: string) => {
      try {
        const d = await api<{
          conversation: {
            type: "direct" | "group" | "channel";
            title: string | null;
            e2eEnabled: boolean;
          };
          members: PublicUser[];
        }>(`/api/conversations/${cid}`);
        setMeta({
          type: d.conversation.type,
          title: d.conversation.title,
          e2eEnabled: d.conversation.e2eEnabled,
          members: d.members,
        });

        e2eKeyRef.current = null;
        if (d.conversation.e2eEnabled) await setupE2E(cid, d.members);
      } catch {
        setMeta(null);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const setupE2E = useCallback(async (cid: string, members: PublicUser[]) => {
    try {
      const mine = await ensureKeyPair();
      const other = members.find((m) => m.id !== meRef.current);
      if (!other) return;
      const d = await api<{
        keys: { userId: string; publicKey: string | null }[];
      }>(`/api/e2e?conversationId=${cid}`);
      const theirKey = d.keys.find((k) => k.userId === other.id)?.publicKey;
      if (!theirKey) return;
      e2eKeyRef.current = await deriveConversationKey(
        cid,
        mine.priv,
        theirKey
      );
    } catch {
      e2eKeyRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!activeId) {
      setMessages([]);
      setCalls([]);
      setMeta(null);
      setDecrypted({});
      setReplyTo(null);
      setEditing(null);
      return;
    }
    setMessages([]);
    setDecrypted({});
    setReplyTo(null);
    setEditing(null);
    void loadMeta(activeId);
    void loadFeed(activeId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  useEffect(() => {
    if (!activeId || feedNonce === 0) return;
    void loadFeed(activeId, true);
  }, [feedNonce, activeId, loadFeed]);

  /* ——— расшифровка E2EE для отображения ——— */
  const shown = useMemo(() => {
    if (!messages.some((m) => m.enc)) return messages;
    return messages.map((m) =>
      m.enc && decrypted[m.id] !== undefined ? { ...m, body: decrypted[m.id] } : m
    );
  }, [messages, decrypted]);

  useEffect(() => {
    if (!meta?.e2eEnabled || !e2eKeyRef.current) return;
    const key = e2eKeyRef.current;
    let alive = true;
    void (async () => {
      for (const m of messages) {
        if (!m.enc || m.deleted || decrypted[m.id] !== undefined) continue;
        const text = await decryptText(key, m.enc);
        if (!alive) return;
        if (text !== null) {
          setDecrypted((prev) => ({ ...prev, [m.id]: text }));
        } else {
          setDecrypted((prev) => ({ ...prev, [m.id]: "🔒 не удалось расшифровать" }));
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [messages, meta?.e2eEnabled, decrypted]);

  /* ——— поиск людей и сообщений ——— */
  useEffect(() => {
    const q = search.trim();
    if (!q) {
      setResults([]);
      setMessageResults([]);
      return;
    }
    const t = window.setTimeout(() => {
      api<{ users: PublicUser[] }>(
        `/api/users/search?q=${encodeURIComponent(q)}`
      )
        .then((d) => setResults(d.users))
        .catch(() => setResults([]));
      api<{ items: MessageDTO[] }>(
        `/api/search?q=${encodeURIComponent(q)}`
      )
        .then((d) => setMessageResults(d.items))
        .catch(() => setMessageResults([]));
    }, 250);
    return () => window.clearTimeout(t);
  }, [search]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setLightbox(null);
      setSettingsOpen(false);
      setGroupOpen(false);
      setReplyTo(null);
      setEditing(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const activeConv = conversations.find((c) => c.id === activeId) ?? null;
  const isGroup = (meta?.type ?? activeConv?.type ?? "direct") !== "direct";
  const peer: PublicUser | null = activeConv?.peer ?? null;
  const title =
    meta?.title ??
    activeConv?.title ??
    peer?.displayName ??
    (activeConv?.members || []).map((m) => m.displayName).join(", ") ??
    "Диалог";
  const members = meta?.members ?? activeConv?.members ?? [];

  const peerTyping = !!(
    activeId &&
    typing[activeId] &&
    typing[activeId].userId !== me.id &&
    !isGroup
  );

  async function startChat(username: string) {
    try {
      const d = await api<{ conversationId: string }>("/api/conversations", {
        method: "POST",
        json: { username },
      });
      setSearch("");
      setResults([]);
      setMessageResults([]);
      setActiveId(d.conversationId);
      await loadConversations();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Не удалось открыть чат");
    }
  }

  async function handleSend(body: string, imageUrl: string | null) {
    if (!activeId) return;

    /* правка */
    if (editing) {
      try {
        const d = await api<{ message: MessageDTO }>(
          `/api/messages/${editing.id}`,
          { method: "PATCH", json: { body } }
        );
        setMessages((prev) =>
          prev.map((m) => (m.id === editing.id ? d.message : m))
        );
        setEditing(null);
      } catch (err) {
        showNotice(err instanceof Error ? err.message : "Не удалось изменить");
      }
      return;
    }

    const clientId = newClientId();
    const replyToId = replyTo?.id ?? null;
    setReplyTo(null);

    let enc: string | null = null;
    let outBody = body;
    if (meta?.e2eEnabled && e2eKeyRef.current && body) {
      try {
        enc = await encryptText(e2eKeyRef.current, body);
        outBody = "";
      } catch {
        enc = null;
      }
    }

    /* оптимистичное сообщение */
    const optimistic: MessageDTO = {
      id: `local-${clientId}`,
      conversationId: activeId,
      senderId: me.id,
      senderName: me.displayName,
      senderColor: me.color,
      body: outBody,
      imageUrl,
      enc,
      replyToId,
      replyTo: null,
      editedAt: null,
      clientId,
      deleted: false,
      createdAt: new Date().toISOString(),
      reactions: [],
    };
    setMessages((prev) => [...prev, optimistic]);

    try {
      const d = await api<{ message: MessageDTO }>(
        `/api/conversations/${activeId}/messages`,
        {
          method: "POST",
          json: { body: outBody, imageUrl, enc, replyToId, clientId },
        }
      );
      setMessages((prev) => {
        const byClient = prev.findIndex(
          (m) => m.clientId === clientId && m.id !== d.message.id
        );
        if (byClient >= 0) {
          const copy = [...prev];
          copy[byClient] = d.message;
          return copy.filter((m) => m.id !== optimistic.id);
        }
        return prev.some((m) => m.id === d.message.id)
          ? prev.filter((m) => m.id !== optimistic.id)
          : [...prev.filter((m) => m.id !== optimistic.id), d.message];
      });
      void loadConversations();
    } catch (err) {
      const offline =
        typeof navigator !== "undefined" && !navigator.onLine;
      if (offline) {
        await enqueue({
          clientId,
          conversationId: activeId,
          body: outBody,
          imageUrl,
          enc,
          replyToId,
          createdAt: optimistic.createdAt,
          attempts: 0,
        });
        setPendingCount((await getQueue()).length);
        showNotice("Нет сети — сообщение в очереди");
      } else {
        setMessages((prev) => prev.filter((m) => m.id !== optimistic.id));
        showNotice(err instanceof Error ? err.message : "Не удалось отправить");
      }
    }
  }

  async function deleteMessage(id: string) {
    const snapshot = messages;
    setMessages((prev) =>
      prev.map((m) =>
        m.id === id ? { ...m, deleted: true, body: "", imageUrl: null } : m
      )
    );
    try {
      await api(`/api/messages/${id}`, { method: "DELETE" });
      void loadConversations();
    } catch (err) {
      setMessages(snapshot);
      showNotice(err instanceof Error ? err.message : "Не удалось удалить");
    }
  }

  async function reactTo(message: MessageDTO, emoji: string) {
    if (!activeId) return;
    try {
      const d = await api<{ message: MessageDTO }>(
        `/api/conversations/${activeId}/reactions`,
        { method: "POST", json: { emoji, messageId: message.id } }
      );
      setMessages((prev) =>
        prev.map((m) => (m.id === message.id ? d.message : m))
      );
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Реакция не сработала");
    }
  }

  function sendTyping(isTyping: boolean) {
    if (!activeId) return;
    api(`/api/conversations/${activeId}/typing`, {
      method: "POST",
      json: { isTyping },
    }).catch(() => {});
  }

  async function toggleE2E() {
    if (!activeId) return;
    try {
      const next = !(meta?.e2eEnabled ?? false);
      if (next) {
        await ensureKeyPair();
        const d = await api<{ publicKey: string | null }>("/api/e2e", {
          method: "POST",
          json: { publicKey: loadKeys()?.pub ?? "" },
        });
        void d;
      }
      await api(`/api/conversations/${activeId}`, {
        method: "PATCH",
        json: { e2eEnabled: next },
      });
      setMeta((m) => (m ? { ...m, e2eEnabled: next } : m));
      e2eKeyRef.current = null;
      if (next && meta) await setupE2E(activeId, meta.members);
      showNotice(
        next
          ? "Сквозное шифрование включено. Расшифровывают только участники."
          : "Сквозное шифрование выключено"
      );
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Не удалось переключить");
    }
  }

  async function saveProfile(patch: Partial<MeDTO>) {
    const d = await api<{ user: MeDTO }>("/api/me", {
      method: "PATCH",
      json: patch,
    });
    onMeChange(d.user);
  }

  async function logout() {
    try {
      await api("/api/auth/logout", { method: "POST" });
    } finally {
      onLogout();
    }
  }

  return (
    <div className="flex h-dvh overflow-hidden bg-bg">
      <div
        className={`${
          activeId ? "hidden md:flex" : "flex"
        } h-full min-h-0 w-full md:w-auto`}
      >
        <Sidebar
          me={me}
          conversations={conversations}
          activeId={activeId}
          onSelect={setActiveId}
          search={search}
          onSearchChange={setSearch}
          results={results}
          messageResults={messageResults}
          onStartChat={(u) => void startChat(u)}
          onOpenGroup={() => setGroupOpen(true)}
          online={online}
          typing={typing}
          loading={listLoading}
          onOpenSettings={() => setSettingsOpen(true)}
          dark={dark}
          onToggleTheme={toggle}
        />
      </div>

      <div
        className={`${
          activeId ? "flex" : "hidden md:flex"
        } h-full min-h-0 min-w-0 flex-1 flex-col`}
      >
        {activeId && (peer || isGroup) ? (
          <>
            <div className="min-h-0 flex-1">
              <ChatWindow
                me={me}
                peer={peer}
                title={title}
                isGroup={isGroup}
                members={members}
                messages={shown}
                calls={calls}
                theirLastRead={theirLastRead}
                peerTyping={peerTyping}
                loading={messagesLoading}
                e2eEnabled={!!meta?.e2eEnabled}
                onBack={() => setActiveId(null)}
                onSend={handleSend}
                onTyping={sendTyping}
                onDelete={(id) => void deleteMessage(id)}
                onEdit={(m, body) =>
                  setEditing({ id: m.id, body: m.deleted ? "" : body })
                }
                onReply={(m) =>
                  setReplyTo({
                    id: m.id,
                    name: m.senderName,
                    body: m.body || "📎 вложение",
                  })
                }
                onReact={(m, e) => void reactTo(m, e)}
                onOpenImage={setLightbox}
                onMenu={() => setSettingsOpen(true)}
                onToggleE2e={() => void toggleE2E()}
                onStartCall={(kind) =>
                  setCallRequest((prev) => ({
                    conversationId: activeId,
                    kind,
                    n: (prev?.n ?? 0) + 1,
                  }))
                }
              />
            </div>

            {(isOffline || pendingCount > 0) && (
              <div className="flex items-center justify-center gap-2 bg-raise px-4 py-1.5 text-[13px] text-ink2">
                {isOffline
                  ? "Нет соединения — сообщения уйдут при подключении"
                  : `В очереди: ${pendingCount}`}
              </div>
            )}

            <Composer
              onSend={handleSend}
              onTyping={sendTyping}
              placeholder={
                meta?.e2eEnabled
                  ? "Зашифрованное сообщение…"
                  : `Написать ${title}…`
              }
              replyTo={replyTo}
              onCancelReply={() => setReplyTo(null)}
              editing={editing}
              onCancelEdit={() => setEditing(null)}
            />
          </>
        ) : (
          <div className="chat-wall flex flex-1 flex-col items-center justify-center px-6 text-center">
            <span className="flex h-[76px] w-[76px] items-center justify-center rounded-full bg-accent text-white shadow-lg">
              <Logo size={40} />
            </span>
            <span className="mt-5 inline-block rounded-full bg-black/35 px-5 py-2.5 text-[16px] font-medium text-white backdrop-blur-sm">
              Выберите чат, чтобы начать общение
            </span>
            <span className="mt-2 inline-block max-w-[400px] rounded-full bg-black/35 px-4 py-2 text-[14px] text-white/90 backdrop-blur-sm">
              Найдите человека по логину или создайте группу кнопкой «+».
            </span>
          </div>
        )}
      </div>

      {groupOpen && (
        <GroupModal
          onClose={() => setGroupOpen(false)}
          onCreated={(id) => {
            setGroupOpen(false);
            setActiveId(id);
            void loadConversations();
          }}
        />
      )}

      <CallLayer
        me={me}
        conversations={conversations}
        request={callRequest}
        onRequestHandled={() => setCallRequest(null)}
        onFeedRefresh={() => setFeedNonce((n) => n + 1)}
      />

      {settingsOpen && (
        <SettingsPanel
          me={me}
          dark={dark}
          onToggleTheme={toggle}
          onSave={saveProfile}
          onClose={() => setSettingsOpen(false)}
          onLogout={() => void logout()}
        />
      )}

      {lightbox && (
        <div
          className="fixed inset-0 z-50 flex cursor-zoom-out items-center justify-center bg-black/90 p-4"
          onClick={() => setLightbox(null)}
          role="dialog"
          aria-modal="true"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={lightbox}
            alt=""
            className="max-h-[90vh] max-w-[92vw] object-contain"
          />
          <button
            type="button"
            onClick={() => setLightbox(null)}
            aria-label="Закрыть"
            className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
          >
            <X size={20} />
          </button>
        </div>
      )}

      {notice && (
        <div className="pointer-events-none fixed bottom-6 left-1/2 z-50 max-w-[92vw] -translate-x-1/2 rounded-full bg-danger px-4 py-2.5 text-center text-[14px] font-medium text-white shadow-xl">
          {notice}
        </div>
      )}
    </div>
  );
}
