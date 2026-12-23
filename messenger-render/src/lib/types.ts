export type PublicUser = {
  id: string;
  username: string;
  displayName: string;
  color: string;
  avatarUrl: string | null;
  online: boolean;
  lastSeenAt: string | null;
  isBot?: boolean;
};

export type LastMessage = {
  id: string;
  body: string;
  imageUrl: string | null;
  deleted: boolean;
  senderId: string;
  createdAt: string;
};

export type ReactionGroup = {
  emoji: string;
  userIds: string[];
  mine: boolean;
};

export type ReplyPreview = {
  id: string;
  senderId: string;
  senderName: string;
  body: string;
  imageUrl: string | null;
  deleted: boolean;
};

export type MessageDTO = {
  id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  senderColor: string;
  body: string;
  imageUrl: string | null;
  /** 'aes-gcm' — body зашифрован на клиенте, ключа у сервера нет */
  enc: string | null;
  replyToId: string | null;
  replyTo: ReplyPreview | null;
  editedAt: string | null;
  clientId: string | null;
  deleted: boolean;
  createdAt: string;
  reactions: ReactionGroup[];
};

export type ConversationType = "direct" | "group" | "channel";

export type ConversationDTO = {
  id: string;
  type: ConversationType;
  title: string | null;
  avatarUrl: string | null;
  peer: PublicUser | null;
  members: PublicUser[];
  memberCount: number;
  lastMessage: LastMessage | null;
  unread: number;
  updatedAt: string;
  muted: boolean;
  e2eEnabled: boolean;
  myRole: string;
};

export type MeDTO = {
  id: string;
  email: string;
  username: string;
  displayName: string;
  color: string;
  avatarUrl: string | null;
  e2ePublicKey?: string | null;
  pushEnabled?: boolean;
  pushPreview?: boolean;
  isBot?: boolean;
};

export type CallKind = "audio" | "video";

export type CallStatus =
  | "ringing"
  | "answered"
  | "declined"
  | "missed"
  | "failed";

export type CallDTO = {
  id: string;
  conversationId: string;
  callerId: string;
  kind: CallKind;
  status: CallStatus | string;
  startedAt: string;
  answeredAt: string | null;
  endedAt: string | null;
  durationSec: number;
};

export type RealtimeEvent = {
  type:
    | "hello"
    | "message:created"
    | "message:updated"
    | "message:deleted"
    | "typing"
    | "presence"
    | "read"
    | "conversation:updated"
    | "call:signal";
  payload: Record<string, any>;
};
