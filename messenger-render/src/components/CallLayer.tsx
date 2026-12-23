"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  Loader2,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  ShieldCheck,
  Video,
  VideoOff,
  X,
} from "lucide-react";
import { Avatar } from "@/components/Avatar";
import { api, type MeDTO } from "@/lib/client";
import { subscribeClientEvents } from "@/lib/client-bus";
import type {
  CallDTO,
  CallKind,
  ConversationDTO,
  PublicUser,
  RealtimeEvent,
} from "@/lib/types";

type Phase = "outgoing" | "incoming" | "connecting" | "active";

type CallState = {
  conversationId: string;
  peer: PublicUser | null;
  kind: CallKind;
  role: "caller" | "callee";
  phase: Phase;
  callId: string | null;
  offer: RTCSessionDescriptionInit | null;
  answeredAt: number | null;
  error: string | null;
};

function fmtDuration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const p = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
}

function mediaErrorText(err: unknown): string {
  const name = (err as { name?: string })?.name ?? "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return "Нет доступа к камере/микрофону. Разрешите доступ в браузере.";
  if (name === "NotFoundError") return "Камера или микрофон не найдены.";
  if (name === "NotReadableError")
    return "Устройство занято другим приложением.";
  if (typeof navigator !== "undefined" && !navigator.mediaDevices)
    return "Нужен HTTPS-контекст для доступа к устройствам.";
  return err instanceof Error ? err.message : "Не удалось получить медиапоток";
}

export default function CallLayer({
  me,
  conversations,
  request,
  onRequestHandled,
  onFeedRefresh,
}: {
  me: MeDTO;
  conversations: ConversationDTO[];
  request: { conversationId: string; kind: CallKind; n: number } | null;
  onRequestHandled: () => void;
  onFeedRefresh: () => void;
}) {
  const [call, setCall] = useState<CallState | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [muted, setMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [tick, setTick] = useState(0);
  const [fatal, setFatal] = useState<string | null>(null);

  const callRef = useRef<CallState | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localRef = useRef<MediaStream | null>(null);
  const pendingIce = useRef<RTCIceCandidateInit[]>([]);
  const ringTimer = useRef<number | null>(null);
  const iceServers = useRef<RTCIceServer[] | null>(null);
  const refreshing = useRef(false);
  /** защита от двойного вызова при быстрых двойных тапах */
  const startingRef = useRef(false);

  const audioRef = useRef<HTMLAudioElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const selfRef = useRef<HTMLVideoElement>(null);

  const applyCall = useCallback((next: CallState | null) => {
    callRef.current = next;
    setCall(next);
  }, []);

  const findPeer = useCallback(
    (conversationId: string): PublicUser | null =>
      conversations.find((c) => c.id === conversationId)?.peer ?? null,
    [conversations]
  );

  const refresh = useCallback(() => {
    if (refreshing.current) return;
    refreshing.current = true;
    window.setTimeout(() => {
      refreshing.current = false;
      onFeedRefresh();
    }, 250);
  }, [onFeedRefresh]);

  /* ——— таймер длительности ——— */
  useEffect(() => {
    if (!call) return;
    const id = window.setInterval(() => setTick((t) => t + 1), 1000);
    return () => window.clearInterval(id);
  }, [call?.callId]);

  /* ——— подключение медиапотоков к элементам ———
     Элементы монтируются вместе со сменой фазы, поэтому перепривязываем
     поток и на смену phase, иначе на мобильных видео остаётся чёрным.
     Дополнительно вызываем play(): автоплей с звуком требует жеста. */
  useEffect(() => {
    const isVideo = call?.kind === "video";
    const active = isVideo ? videoRef.current : audioRef.current;
    const idle = isVideo ? audioRef.current : videoRef.current;

    if (idle && idle.srcObject) {
      idle.srcObject = null;
    }
    if (!active) return;

    active.srcObject = remoteStream;
    if (remoteStream) {
      const p = active.play();
      if (p && typeof p.catch === "function") p.catch(() => {});
    }
  }, [remoteStream, call?.kind, call?.phase]);

  useEffect(() => {
    const el = selfRef.current;
    if (!el) return;
    el.srcObject = localStream;
    if (localStream) {
      const p = el.play();
      if (p && typeof p.catch === "function") p.catch(() => {});
    }
  }, [localStream, call?.kind, call?.phase, camOff]);

  const clearRing = () => {
    if (ringTimer.current) {
      window.clearTimeout(ringTimer.current);
      ringTimer.current = null;
    }
  };

  const teardown = useCallback(() => {
    clearRing();
    pendingIce.current = [];
    try {
      pcRef.current?.close();
    } catch {
      /* уже закрыт */
    }
    pcRef.current = null;
    localRef.current?.getTracks().forEach((t) => t.stop());
    localRef.current = null;
    setLocalStream(null);
    setRemoteStream(null);
    setMuted(false);
    setCamOff(false);
    setTick(0);
    setFatal(null);
  }, []);

  const getIceServers = async (): Promise<RTCIceServer[]> => {
    if (iceServers.current) return iceServers.current;
    try {
      const d = await api<{ iceServers: RTCIceServer[] }>("/api/calls/config");
      iceServers.current = d.iceServers;
    } catch {
      iceServers.current = [{ urls: "stun:stun.l.google.com:19302" }];
    }
    return iceServers.current;
  };

  const sendSignal = (
    conversationId: string,
    event: string,
    data: Record<string, unknown>
  ) => {
    api("/api/calls/signal", {
      method: "POST",
      json: { conversationId, event, data },
    }).catch(() => {});
  };

  const patchCall = async (
    status: "answered" | "ended" | "declined" | "missed" | "failed"
  ) => {
    const c = callRef.current;
    if (!c?.callId) return;
    try {
      await api(`/api/calls/${c.callId}`, { method: "PATCH", json: { status } });
    } catch {
      /* статус — best effort */
    }
  };

  const getMedia = async (kind: CallKind): Promise<MediaStream> => {
    if (localRef.current) return localRef.current;
    if (typeof navigator === "undefined" || !navigator.mediaDevices) {
      throw new Error(
        "Нужен HTTPS-контекст для доступа к камере и микрофону."
      );
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video:
        kind === "video"
          ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" }
          : false,
    });
    localRef.current = stream;
    setLocalStream(stream);
    return stream;
  };

  const createPC = async (): Promise<RTCPeerConnection> => {
    const servers = await getIceServers();
    const pc = new RTCPeerConnection({
      iceServers: servers,
      bundlePolicy: "max-bundle",
      rtcpMuxPolicy: "require",
    });

    pc.onicecandidate = (e) => {
      const c = callRef.current;
      if (!c || !e.candidate) return;
      sendSignal(c.conversationId, "ice", {
        callId: c.callId,
        candidate: e.candidate.toJSON(),
      });
    };

    pc.ontrack = (e) => {
      const stream = e.streams[0] ?? new MediaStream([e.track]);
      setRemoteStream((prev) => (prev && prev.id === stream.id ? prev : stream));
    };

    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      if (st === "connected") {
        const c = callRef.current;
        if (c && c.phase !== "active") {
          applyCall({ ...c, phase: "active", answeredAt: Date.now() });
        }
        clearRing();
      } else if (st === "failed") {
        void (async () => {
          await patchCall("failed");
          teardown();
          applyCall(null);
          refresh();
        })();
      }
    };

    pcRef.current = pc;
    return pc;
  };

  const flushCandidates = async () => {
    const pc = pcRef.current;
    if (!pc) return;
    const list = pendingIce.current.splice(0);
    for (const c of list) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {
        /* невалидный кандидат игнорируем */
      }
    }
  };

  /* ——— исходящий звонок ——— */
  const startCall = async (
    conversationId: string,
    kind: CallKind,
    peer: PublicUser | null
  ) => {
    if (callRef.current || startingRef.current) {
      setFatal("Уже идёт другой звонок");
      window.setTimeout(() => setFatal(null), 3000);
      return;
    }
    startingRef.current = true;
    try {
      const media = await getMedia(kind);
      const { call: rec } = await api<{ call: CallDTO }>("/api/calls", {
        method: "POST",
        json: { conversationId, kind },
      });

      const pc = await createPC();
      media.getTracks().forEach((t) => pc.addTrack(t, media));
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      applyCall({
        conversationId,
        peer,
        kind,
        role: "caller",
        phase: "outgoing",
        callId: rec.id,
        offer: null,
        answeredAt: null,
        error: null,
      });

      sendSignal(conversationId, "offer", {
        callId: rec.id,
        kind,
        sdp: offer,
      });
      refresh();

      // абонент не принял за 45 секунд → «не отвечено»
      clearRing();
      ringTimer.current = window.setTimeout(() => {
        const c = callRef.current;
        if (c && c.phase === "outgoing") {
          void patchCall("missed");
          sendSignal(conversationId, "cancel", { callId: rec.id });
          teardown();
          applyCall(null);
          refresh();
        }
      }, 45_000);
    } catch (err) {
      const text = mediaErrorText(err);
      teardown();
      applyCall(null);
      setFatal(text);
      window.setTimeout(() => setFatal(null), 6000);
    } finally {
      startingRef.current = false;
    }
  };

  /* ——— принять / отклонить ——— */
  const accept = async () => {
    const c = callRef.current;
    if (!c?.offer) return;
    try {
      const media = await getMedia(c.kind);
      const pc = await createPC();
      media.getTracks().forEach((t) => pc.addTrack(t, media));

      await pc.setRemoteDescription(new RTCSessionDescription(c.offer));
      await flushCandidates();
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);

      await patchCall("answered");
      applyCall({ ...c, phase: "connecting", offer: null });
      sendSignal(c.conversationId, "accept", { callId: c.callId });
      sendSignal(c.conversationId, "answer", { callId: c.callId, sdp: answer });
      refresh();
    } catch (err) {
      const text = mediaErrorText(err);
      await patchCall("failed");
      teardown();
      applyCall(null);
      setFatal(text);
      window.setTimeout(() => setFatal(null), 6000);
    }
  };

  const hangup = useCallback(async () => {
    const c = callRef.current;
    if (!c) return;

    if (c.role === "callee" && c.phase === "incoming") {
      await patchCall("declined");
      sendSignal(c.conversationId, "reject", { callId: c.callId });
    } else if (c.role === "caller" && c.phase === "outgoing") {
      await patchCall("missed");
      sendSignal(c.conversationId, "cancel", { callId: c.callId });
    } else if (c.phase === "active") {
      await patchCall("ended");
      sendSignal(c.conversationId, "end", { callId: c.callId, reason: "ended" });
    } else {
      await patchCall("failed");
      sendSignal(c.conversationId, "end", {
        callId: c.callId,
        reason: "failed",
      });
    }

    teardown();
    applyCall(null);
    refresh();
  }, [applyCall, refresh, teardown]);

  /* ——— входящие события сигнализации ——— */
  useEffect(() => {
    const off = subscribeClientEvents((ev: RealtimeEvent) => {
      if (ev.type !== "call:signal") return;
      const p = ev.payload as {
        event: string;
        conversationId?: string;
        from?: string;
        call?: CallDTO;
        data?: Record<string, any>;
      };

      if (p.event === "created" || p.event === "answered" || p.event === "state") {
        refresh();
        return;
      }

      // свои же кадры не обрабатываем
      if (p.from && p.from === me.id) return;
      if (!p.conversationId) return;
      const data = p.data ?? {};

      switch (p.event) {
        case "offer": {
          if (callRef.current) {
            sendSignal(p.conversationId, "busy", { callId: data.callId });
            return;
          }
          applyCall({
            conversationId: p.conversationId,
            peer: findPeer(p.conversationId),
            kind: data.kind === "video" ? "video" : "audio",
            role: "callee",
            phase: "incoming",
            callId: (data.callId as string) ?? null,
            offer: (data.sdp as RTCSessionDescriptionInit) ?? null,
            answeredAt: null,
            error: null,
          });
          break;
        }
        case "accept":
        case "answer": {
          const c = callRef.current;
          if (!c || c.role !== "caller") return;
          if (p.event === "accept" && c.phase === "outgoing") {
            applyCall({ ...c, phase: "connecting" });
          }
          if (p.event === "answer" && data.sdp) {
            void (async () => {
              try {
                await pcRef.current?.setRemoteDescription(
                  new RTCSessionDescription(data.sdp)
                );
                await flushCandidates();
                const cur = callRef.current;
                if (cur) applyCall({ ...cur, phase: "connecting" });
              } catch {
                /* битый SDP */
              }
            })();
          }
          break;
        }
        case "ice": {
          const cand = data.candidate as RTCIceCandidateInit | undefined;
          if (!cand) return;
          const pc = pcRef.current;
          if (pc?.remoteDescription) {
            pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
          } else {
            pendingIce.current.push(cand);
          }
          break;
        }
        case "reject":
        case "cancel":
        case "end":
        case "busy": {
          const c = callRef.current;
          if (!c) return;
          if (data.callId && c.callId && data.callId !== c.callId) return;
          teardown();
          applyCall(null);
          refresh();
          break;
        }
      }
    });
    return off;
  }, [applyCall, findPeer, me.id, refresh, teardown]);

  /* ——— исходящий запрос из шапки чата ——— */
  const lastRequest = useRef(0);
  useEffect(() => {
    if (!request || request.n === lastRequest.current) return;
    lastRequest.current = request.n;
    if (callRef.current) {
      setFatal("Уже идёт другой звонок");
      window.setTimeout(() => setFatal(null), 3000);
      onRequestHandled();
      return;
    }
    const conv = conversations.find((c) => c.id === request.conversationId);
    void startCall(request.conversationId, request.kind, conv?.peer ?? null);
    onRequestHandled();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.n]);

  useEffect(() => () => teardown(), [teardown]);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    localRef.current?.getAudioTracks().forEach((t) => (t.enabled = !next));
    const c = callRef.current;
    if (c) sendSignal(c.conversationId, next ? "mute" : "unmute", {});
  };

  const toggleCamera = () => {
    const next = !camOff;
    setCamOff(next);
    localRef.current?.getVideoTracks().forEach((t) => (t.enabled = !next));
    const c = callRef.current;
    if (c) sendSignal(c.conversationId, "camera", { off: next });
  };

  const phase = call?.phase;
  const elapsed = call?.answeredAt
    ? Math.max(0, Math.floor((Date.now() - call.answeredAt) / 1000))
    : 0;
  void tick; // tick держит секундный тик, пока идёт звонок

  const statusText =
    phase === "active"
      ? fmtDuration(elapsed)
      : phase === "outgoing"
        ? "Вызов…"
        : phase === "connecting"
          ? "Соединение…"
          : "";

  return (
    <>
      <audio ref={audioRef} autoPlay playsInline />

      {/* ——— входящий звонок ——— */}
      {call && call.phase === "incoming" && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: "var(--scrim)" }}
          role="dialog"
          aria-modal="true"
          aria-label="Входящий звонок"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
            className="w-full max-w-[360px] bg-panel px-6 py-8 text-center shadow-2xl"
            style={{ borderRadius: 20 }}
          >
            <span className="mx-auto block w-fit animate-pulse">
              <Avatar
                user={
                  call.peer ?? {
                    displayName: "Собеседник",
                    color: "#65AADD",
                    avatarUrl: null,
                  }
                }
                size={96}
              />
            </span>
            <h2 className="mt-4 text-[20px] font-medium text-ink">
              {call.peer?.displayName ?? "Собеседник"}
            </h2>
            <p className="mt-1 text-[15px] text-ink2">
              {call.kind === "video" ? "Входящий видеозвонок" : "Входящий звонок"}
            </p>
            <p className="caps mt-1 text-accent">@{call.peer?.username ?? "—"}</p>

            <div className="mt-7 flex items-center justify-center gap-8">
              <button
                type="button"
                onClick={() => void hangup()}
                aria-label="Отклонить"
                className="flex h-14 w-14 items-center justify-center rounded-full text-white shadow-lg transition-transform hover:scale-105"
                style={{ background: "var(--danger)" }}
              >
                <PhoneOff size={24} />
              </button>
              <button
                type="button"
                onClick={() => void accept()}
                aria-label="Принять"
                className="flex h-14 w-14 items-center justify-center rounded-full text-white shadow-lg transition-transform hover:scale-105"
                style={{ background: "var(--online)" }}
              >
                {call.kind === "video" ? <Video size={24} /> : <Phone size={24} />}
              </button>
            </div>

            <p className="mt-6 inline-flex items-center gap-1.5 text-[12.5px] text-ink2">
              <ShieldCheck size={14} /> Медиа шифруется (DTLS-SRTP)
            </p>
          </motion.div>
        </div>
      )}

      {/* ——— активный звонок: во весь экран ——— */}
      {call && call.phase !== "incoming" && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.16, ease: "easeOut" }}
          className="fixed inset-0 z-50 flex flex-col bg-black"
          role="dialog"
          aria-modal="true"
          aria-label="Звонок"
        >
          {call.kind === "video" ? (
            <div className="relative min-h-0 flex-1 overflow-hidden bg-black">
              {/* object-contain: собеседник виден целиком, без обрезки краёв */}
              <video
                ref={videoRef}
                autoPlay
                playsInline
                className="h-full w-full object-contain"
              />

              {!remoteStream && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-6 text-center">
                  <Avatar
                    user={
                      call.peer ?? {
                        displayName: "?",
                        color: "#65AADD",
                        avatarUrl: null,
                      }
                    }
                    size={112}
                  />
                  <p className="text-[16px] text-white/85">
                    {phase === "active" ? "Ожидание видео…" : statusText}
                  </p>
                </div>
              )}

              {/* собственный экран — сверху справа, чтобы не закрывать лицо */}
              <video
                ref={selfRef}
                autoPlay
                playsInline
                muted
                className="absolute right-3 top-3 h-24 w-16 rounded-[10px] border border-white/25 object-cover shadow-lg sm:h-32 sm:w-24"
                style={{
                  display: camOff ? "none" : "block",
                  top: "calc(12px + env(safe-area-inset-top))",
                  right: "calc(12px + env(safe-area-inset-right))",
                }}
              />
              {camOff && (
                <div
                  className="absolute flex h-14 w-14 items-center justify-center rounded-[10px] bg-white/15 text-white"
                  style={{
                    top: "calc(12px + env(safe-area-inset-top))",
                    right: "calc(12px + env(safe-area-inset-right))",
                  }}
                >
                  <VideoOff size={20} />
                </div>
              )}

              {/* кто на линии + статус */}
              <div
                className="absolute left-3 flex max-w-[calc(100%-120px)] flex-col gap-1.5"
                style={{
                  top: "calc(12px + env(safe-area-inset-top))",
                  left: "calc(12px + env(safe-area-inset-left))",
                }}
              >
                <span className="truncate rounded-full bg-black/55 px-3 py-1.5 text-[15px] font-medium text-white backdrop-blur-sm">
                  {call.peer?.displayName ?? "Собеседник"}
                </span>
                <span className="inline-flex w-fit items-center gap-2 rounded-full bg-black/55 px-3 py-1.5 text-[13px] text-white/90 backdrop-blur-sm tnum">
                  {phase === "active" ? (
                    statusText
                  ) : (
                    <>
                      <Loader2 size={13} className="animate-spin" />
                      {statusText}
                    </>
                  )}
                  <span className="inline-flex items-center gap-1 text-white/60">
                    <ShieldCheck size={12} /> DTLS-SRTP
                  </span>
                </span>
              </div>
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 pb-4 text-center">
              <span className={phase === "active" ? "" : "animate-pulse"}>
                <Avatar
                  user={
                    call.peer ?? {
                      displayName: "?",
                      color: "#65AADD",
                      avatarUrl: null,
                    }
                  }
                  size={132}
                />
              </span>
              <p className="mt-5 text-[24px] font-medium text-white">
                {call.peer?.displayName ?? "Собеседник"}
              </p>
              <p className="mt-2 inline-flex items-center gap-2 text-[16px] text-white/75 tnum">
                {phase === "active" ? (
                  statusText
                ) : (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    {statusText}
                  </>
                )}
              </p>
              <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-[12.5px] text-white/70">
                <ShieldCheck size={13} /> защищённый P2P-канал
              </p>
            </div>
          )}

          {/* панель управления */}
          <div
            className="flex shrink-0 flex-wrap items-center justify-center gap-3 bg-black/85 px-4 pt-3"
            style={{ paddingBottom: "calc(14px + env(safe-area-inset-bottom))" }}
          >
            <button
              type="button"
              onClick={toggleMute}
              aria-label={muted ? "Включить микрофон" : "Выключить микрофон"}
              className={`flex h-12 w-12 items-center justify-center rounded-full text-white transition-colors ${
                muted ? "bg-danger" : "bg-white/15 hover:bg-white/25"
              }`}
            >
              {muted ? <MicOff size={20} /> : <Mic size={20} />}
            </button>

            {call.kind === "video" && (
              <button
                type="button"
                onClick={toggleCamera}
                aria-label={camOff ? "Включить камеру" : "Выключить камеру"}
                className={`flex h-12 w-12 items-center justify-center rounded-full text-white transition-colors ${
                  camOff ? "bg-danger" : "bg-white/15 hover:bg-white/25"
                }`}
              >
                {camOff ? <VideoOff size={20} /> : <Video size={20} />}
              </button>
            )}

            <button
              type="button"
              onClick={() => void hangup()}
              className="flex h-12 items-center justify-center gap-2 rounded-full px-6 text-white transition-transform hover:scale-105"
              style={{ background: "var(--danger)" }}
            >
              <PhoneOff size={20} />
              <span className="text-[15px] font-medium">Завершить</span>
            </button>
          </div>
        </motion.div>
      )}

      {/* ——— ошибки (нет доступа к устройствам и т.п.) ——— */}
      {fatal && !call && (
        <div className="fixed bottom-4 left-1/2 z-50 w-[min(420px,calc(100vw-32px))] -translate-x-1/2 rounded-[14px] bg-danger px-4 py-3 text-[14px] text-white shadow-xl">
          <div className="flex items-start gap-3">
            <span className="flex-1">{fatal}</span>
            <button
              type="button"
              onClick={() => setFatal(null)}
              aria-label="Закрыть"
              className="opacity-80 hover:opacity-100"
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
