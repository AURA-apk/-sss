import type { PublicUser } from "@/lib/types";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

/** Круглый аватар с инициалами — как в Telegram. */
export function Avatar({
  user,
  size = 54,
  presence = false,
  online = false,
}: {
  user: Pick<PublicUser, "displayName" | "color" | "avatarUrl">;
  size?: number;
  presence?: boolean;
  online?: boolean;
}) {
  const dot = Math.max(10, Math.round(size * 0.24));

  return (
    <span
      className="relative inline-flex shrink-0"
      style={{ width: size, height: size }}
    >
      {user.avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={user.avatarUrl}
          alt={user.displayName}
          width={size}
          height={size}
          className="h-full w-full rounded-full object-cover"
        />
      ) : (
        <span
          className="flex h-full w-full items-center justify-center rounded-full font-medium text-white"
          style={{
            background: `linear-gradient(180deg, ${user.color} 0%, ${user.color} 100%)`,
            fontSize: Math.max(11, Math.round(size * 0.36)),
          }}
        >
          {initials(user.displayName)}
        </span>
      )}

      {presence && (
        <span
          className="absolute rounded-full"
          style={{
            width: dot,
            height: dot,
            right: -1,
            bottom: -1,
            background: online ? "var(--online)" : "var(--badge-mute)",
            boxShadow: "0 0 0 2px var(--panel)",
          }}
        />
      )}
    </span>
  );
}
