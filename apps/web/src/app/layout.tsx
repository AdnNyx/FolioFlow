import type { Metadata } from "next";
import React from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "PDF SaaS — Merge, Split & Rotate Lokal",
  description:
    "Pemrosesan PDF 100% di browser melalui Web Worker tanpa mengunggah file ke server.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="id">
      <body>{children}</body>
    </html>
  );
}
