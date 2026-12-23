/**
 * Уведомления: системные (Notification API) + Web Push через service worker.
 *
 * Web Push работает только при наличии VAPID-ключей в окружении
 * (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY) и только по HTTPS — на Render
 * обсловлено автоматически.
 */

export function notificationsSupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

export function pushSupported(): boolean {
  return (
    notificationsSupported() &&
    "serviceWorker" in navigator &&
    "PushManager" in window
  );
}

export async function ensurePermission(): Promise<NotificationPermission> {
  if (!notificationsSupported()) return "denied";
  if (Notification.permission === "granted") return "granted";
  if (Notification.permission === "denied") return "denied";
  return Notification.requestPermission();
}

/** Локальное уведомление (работает, пока вкладка открыта). */
export function notifyLocal(
  title: string,
  options?: NotificationOptions & { tag?: string }
): void {
  if (!notificationsSupported()) return;
  if (Notification.permission !== "granted") return;
  try {
    void navigator.serviceWorker?.ready.then((reg) => {
      if (reg) {
        void reg.showNotification(title, options);
      } else {
        new Notification(title, options);
      }
    });
    if (!navigator.serviceWorker) new Notification(title, options);
  } catch {
    /* ignore */
  }
}

async function getVapidKey(): Promise<string | null> {
  try {
    const res = await fetch("/api/push", { cache: "no-store" });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      enabled: boolean;
      publicKey: string | null;
    };
    return data.enabled ? data.publicKey : null;
  } catch {
    return null;
  }
}

/** Подписаться на Web Push. false — push не настроен/отклонён. */
export async function subscribePush(): Promise<boolean> {
  if (!pushSupported()) return false;
  const permission = await ensurePermission();
  if (permission !== "granted") return false;

  const publicKey = await getVapidKey();
  if (!publicKey) return false;

  try {
    const reg = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    const sub =
      (await reg.pushManager.getSubscription()) ??
      (await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      }));

    const res = await fetch("/api/push", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Requested-With": "stm" },
      body: JSON.stringify(sub.toJSON()),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function unsubscribePush(): Promise<void> {
  if (!pushSupported()) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    await fetch("/api/push", {
      method: "DELETE",
      headers: { "Content-Type": "application/json", "X-Requested-With": "stm" },
      body: JSON.stringify({ endpoint: sub.endpoint }),
    });
    await sub.unsubscribe();
  } catch {
    /* ignore */
  }
}

function urlBase64ToUint8Array(
  base64String: string
): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const output = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
  return output;
}

/** Регистрация SW при старте приложения. */
export function registerServiceWorker(): void {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  if (location.hostname === "localhost") return; // dev: SW мешает HMR
  void navigator.serviceWorker.register("/sw.js").catch(() => {});
}
