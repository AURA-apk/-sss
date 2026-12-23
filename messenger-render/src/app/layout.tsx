import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Roboto } from "next/font/google";
import "./globals.css";

const roboto = Roboto({
  subsets: ["latin", "cyrillic"],
  weight: ["400", "500", "700"],
  variable: "--font-body",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Telegram Web",
  description:
    "Мессенджер реального времени: диалоги, статусы прочтения, индикатор набора, тёмная и светлая темы.",
};

export const viewport: Viewport = {
  themeColor: "#3390ec",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

const themeScript = `(function(){try{var s=localStorage.getItem("stalker.theme");var dark=s?s==="dark":false;document.documentElement.classList.toggle("dark",dark);}catch(e){document.documentElement.classList.remove("dark");}})();`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ru" className={roboto.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="bg-bg text-ink antialiased">{children}</body>
    </html>
  );
}
