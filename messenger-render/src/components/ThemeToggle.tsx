"use client";

import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

export function useTheme() {
  const [dark, setDark] = useState(false);

  useEffect(() => {
    setDark(document.documentElement.classList.contains("dark"));
  }, []);

  const toggle = () => {
    setDark((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle("dark", next);
      try {
        localStorage.setItem("stalker.theme", next ? "dark" : "light");
      } catch {
        /* приватный режим */
      }
      return next;
    });
  };

  return { dark, toggle };
}

export function ThemeToggle({
  dark,
  onToggle,
}: {
  dark: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={dark ? "Включить светлую тему" : "Включить тёмную тему"}
      title={dark ? "Светлая тема" : "Тёмная тема"}
      className="flex h-11 w-11 items-center justify-center rounded-full bg-panel text-ink2 shadow-md transition-colors hover:text-accent"
    >
      {dark ? <Sun size={20} /> : <Moon size={20} />}
    </button>
  );
}
