import type { Metadata, Viewport } from "next";
import type { CSSProperties } from "react";
import "./globals.css";
import { AppProviders } from "@/components/providers/AppProviders";

export const viewport: Viewport = {
  themeColor: "#7C5CBF",
  width: "device-width",
  initialScale: 1,
};

export const metadata: Metadata = {
  title: "LumaPOS — Universal UMKM Command Center & Omni-Mode POS",
  description:
    "Platform ERP Pemilik & Kasir UMKM Universal dengan Glassmorphic Pastel Workspace dan keamanan Zero-Trust PostgreSQL 16.",
  manifest: "/manifest.json",
  icons: {
    icon: "/icon.svg",
    apple: "/icon.svg",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "LumaPOS",
  },
};

const FONT_VARS = {
  "--font-plus-jakarta": "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
  "--font-jetbrains-mono": "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
} as CSSProperties;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id" style={FONT_VARS}>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap"
        />
      </head>
      <body className="aurora-pastel-canvas min-h-screen font-sans text-ink-primary antialiased">
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
