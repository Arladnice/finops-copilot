import type { Metadata } from "next";
import type { ReactNode } from "react";

import "./globals.css";

export const metadata: Metadata = {
  title: "FinOps Copilot — B2B Analytics & AI Agents",
  description: "B2B SaaS-платформа продуктовой и финансовой аналитики с AI-агентом расследования аномалий.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ru" className="dark">
      <body className="bg-slate-950 text-slate-100 antialiased">{children}</body>
    </html>
  );
}
