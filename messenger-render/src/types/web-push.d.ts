declare module "web-push" {
  export interface PushSubscription {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  }
  export interface Options {
    TTL?: number;
    urgency?: "verylow" | "low" | "normal" | "high";
    topic?: string;
    vapidDetails?: { subject: string; publicKey: string; privateKey: string };
  }
  export function setVapidDetails(
    subject: string,
    publicKey: string,
    privateKey: string
  ): void;
  export function generateVapidKeys(): {
    publicKey: string;
    privateKey: string;
  };
  export function sendNotification(
    subscription: PushSubscription,
    payload?: string | Buffer,
    options?: Options
  ): Promise<{ statusCode: number; body: string; headers: Record<string, string> }>;
}
