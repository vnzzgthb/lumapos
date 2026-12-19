import type { Metadata } from "next";
import { Plus_Jakarta_Sans, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { AppProviders } from "@/components/providers/AppProviders";

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-plus-jakarta",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "LumaPOS — Universal UMKM Command Center & Omni-Mode POS",
  description:
    "Platform ERP Pemilik & Kasir UMKM Universal dengan Glassmorphic Pastel Workspace dan keamanan Zero-Trust PostgreSQL 16.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id" className={`${plusJakarta.variable} ${jetbrainsMono.variable}`}>
      <body className="aurora-pastel-canvas min-h-screen font-sans text-ink-primary antialiased">
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
