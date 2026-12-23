import { describe, expect, it } from "vitest";
import { dayLabel, formatListTime, formatTime, relativeSeen } from "@/lib/client";

describe("формат времени", () => {
  it("formatTime даёт HH:MM с ведущими нулями", () => {
    expect(formatTime(new Date(2026, 4, 7, 9, 5).toISOString())).toBe("09:05");
    expect(formatTime(new Date(2026, 4, 7, 21, 7).toISOString())).toBe("21:07");
  });

  it("dayLabel различает сегодня / вчера / дату", () => {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
    const yesterday = new Date(today.getTime() - 86_400_000);
    const older = new Date(today.getTime() - 5 * 86_400_000);

    expect(dayLabel(today.toISOString())).toBe("Сегодня");
    expect(dayLabel(yesterday.toISOString())).toBe("Вчера");
    expect(dayLabel(older.toISOString())).toMatch(
      /^\d+ [а-яё]+ \d{4} г\.$/i
    );
  });

  it("formatListTime показывает время, вчера или дату", () => {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 18, 42);
    const yesterday = new Date(today.getTime() - 86_400_000);
    const older = new Date(today.getTime() - 3 * 86_400_000);

    expect(formatListTime(today.toISOString())).toBe("18:42");
    expect(formatListTime(yesterday.toISOString())).toBe("вчера");
    expect(formatListTime(older.toISOString())).toMatch(/^\d{2}\.\d{2}$/);
  });

  it("relativeSeen учитывает онлайн", () => {
    expect(relativeSeen(null, true)).toBe("Онлайн");
    expect(relativeSeen(null, false)).toBe("Не в сети");
    expect(relativeSeen(new Date().toISOString(), false)).toBe("только что");
    expect(
      relativeSeen(new Date(Date.now() - 3 * 3600_000).toISOString(), false)
    ).toContain("3 ч назад");
  });
});
