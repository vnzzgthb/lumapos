import type { Metadata, Viewport } from "next";
import type { CSSProperties } from "react";
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource-variable/jetbrains-mono";
import "./globals.css";
import { AppProviders } from "@/components/providers/AppProviders";

export const viewport: Viewport = {
  themeColor: "#7C5CBF",
  width: "device-width",
  initialScale: 1,
};

export const metadata: Metadata = {
  title: "LumaPOS — Kasir dan pengelolaan usaha",
  description:
    "Kelola kasir, persediaan dan laporan keuangan toko dari satu aplikasi.",
  manifest: "/manifest.json",
  icons: {
    icon: "/icon.svg",
    apple: "/icon-192.png",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "LumaPOS",
  },
};

const FONT_VARS = {
  "--font-plus-jakarta": "'Plus Jakarta Sans Variable', system-ui, -apple-system, sans-serif",
  "--font-jetbrains-mono": "'JetBrains Mono Variable', ui-monospace, SFMono-Regular, monospace",
} as CSSProperties;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id" data-scroll-behavior="smooth" style={FONT_VARS}>
      <body className="aurora-pastel-canvas min-h-screen font-sans text-ink-primary antialiased">
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
