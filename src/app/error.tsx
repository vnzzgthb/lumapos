'use client';

import { useEffect } from "react";
import Link from "next/link";
import { AlertTriangle, RefreshCw, Home } from "lucide-react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("LumaPOS runtime error:", error);
  }, [error]);

  return (
    <main className="flex min-h-screen items-center justify-center p-4 sm:p-8">
      <div className="glass-app-shell w-full max-w-md space-y-5 p-8 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-semantic-downBg text-semantic-down">
          <AlertTriangle className="h-7 w-7" strokeWidth={1.75} />
        </div>
        <div>
          <h1 className="text-lg font-bold text-ink-primary">Terjadi Gangguan Sementara</h1>
          <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
            Halaman mengalami kendala saat memuat data. Data usaha Anda tetap aman di database PostgreSQL.
          </p>
        </div>
        <div className="flex flex-col gap-2.5 sm:flex-row">
          <button
            type="button"
            onClick={reset}
            className="cta-pastel-gradient inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-control text-xs font-bold"
          >
            <RefreshCw className="h-4 w-4" strokeWidth={1.75} />
            <span>Muat Ulang Halaman</span>
          </button>
          <Link
            href="/login"
            className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-control border border-pastel-lavender bg-white text-xs font-bold text-accent-violet hover:bg-pastel-lilac/40"
          >
            <Home className="h-4 w-4" strokeWidth={1.75} />
            <span>Ke Halaman Login</span>
          </Link>
        </div>
      </div>
    </main>
  );
}
