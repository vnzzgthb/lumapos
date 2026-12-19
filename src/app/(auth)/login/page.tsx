'use client';

import { useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { ShieldCheck, Sparkles, ArrowRight, Lock } from "lucide-react";
import { SILKY_EASE } from "@/lib/motion/presets";

export default function LoginPage() {
  const [loading, setLoading] = useState(false);

  const handleGoogleLogin = () => {
    setLoading(true);
    window.location.href = "/api/auth/google";
  };

  return (
    <main className="flex min-h-screen items-center justify-center p-4 sm:p-8">
      <motion.div
        initial={{ opacity: 0, y: 12, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.36, ease: SILKY_EASE }}
        className="glass-app-shell w-full max-w-md p-8 sm:p-10"
      >
        <div className="mb-8 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-pastel-lilac text-accent-violet">
            <Sparkles className="h-5 w-5" strokeWidth={1.75} />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-ink-primary">LumaPOS</h1>
            <p className="text-xs font-medium text-ink-secondary">
              UMKM Command Center &amp; Omni-Mode POS
            </p>
          </div>
        </div>

        <div className="mb-6">
          <h2 className="text-2xl font-bold tracking-tight text-ink-primary">
            Masuk ke Workspace
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
            Autentikasi Zero-Trust berbasis Google OAuth 2.0 (PKCE) terhubung langsung ke PostgreSQL 16 mandiri.
          </p>
        </div>

        <motion.button
          whileTap={{ scale: 0.985 }}
          onClick={handleGoogleLogin}
          disabled={loading}
          className="cta-pastel-gradient flex h-12 w-full items-center justify-center gap-2.5 rounded-control text-sm font-semibold shadow-bento disabled:opacity-60"
        >
          <Lock className="h-4 w-4" strokeWidth={1.75} />
          <span>{loading ? "Mengalihkan ke Google..." : "Lanjutkan dengan Google"}</span>
          <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
        </motion.button>

        <div className="mt-6 rounded-2xl border border-pastel-lilac bg-white/80 p-4">
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent-violet" strokeWidth={1.75} />
            <p className="text-xs leading-relaxed text-ink-secondary">
              Keamanan 5 lapis aktif: PKCE HttpOnly JWT Cookie, Email Whitelist RBAC, 6-Digit Shift PIN Kasir, dan isolasi PostgreSQL RLS.
            </p>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-3 border-t border-pastel-lilac/80 pt-5">
          <Link
            href="/owner"
            className="flex h-10 items-center justify-center rounded-control border border-pastel-lavender/60 bg-white/85 text-xs font-semibold text-ink-primary transition hover:bg-pastel-lilac/60"
          >
            Preview Panel Pemilik
          </Link>
          <Link
            href="/pos"
            className="flex h-10 items-center justify-center rounded-control border border-pastel-lavender/60 bg-white/85 text-xs font-semibold text-ink-primary transition hover:bg-pastel-lilac/60"
          >
            Preview Panel Kasir
          </Link>
        </div>
      </motion.div>
    </main>
  );
}
