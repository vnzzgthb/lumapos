import Link from "next/link";
import { Compass, LayoutDashboard, ShoppingBag, LogIn } from "lucide-react";

export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center p-4 sm:p-8">
      <div className="glass-app-shell w-full max-w-md space-y-5 p-8 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-pastel-lilac text-accent-violet">
          <Compass className="h-7 w-7" strokeWidth={1.75} />
        </div>
        <div>
          <p className="font-mono text-xs font-bold uppercase tracking-widest text-accent-violet">
            Error 404
          </p>
          <h1 className="mt-1 text-xl font-bold text-ink-primary">Halaman Tidak Ditemukan</h1>
          <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
            Tautan yang Anda buka tidak tersedia atau sudah dipindahkan. Pilih tujuan di bawah untuk melanjutkan.
          </p>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <Link
            href="/owner"
            className="cta-pastel-gradient inline-flex h-10 items-center justify-center gap-1.5 rounded-control text-xs font-bold"
          >
            <LayoutDashboard className="h-4 w-4" strokeWidth={1.75} />
            <span>Dashboard Owner</span>
          </Link>
          <Link
            href="/pos"
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-control border border-pastel-lavender bg-white text-xs font-bold text-accent-violet hover:bg-pastel-lilac/40"
          >
            <ShoppingBag className="h-4 w-4" strokeWidth={1.75} />
            <span>Panel Kasir</span>
          </Link>
        </div>
        <Link
          href="/login"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-secondary hover:text-accent-violet"
        >
          <LogIn className="h-3.5 w-3.5" strokeWidth={1.75} />
          <span>Kembali ke Halaman Login</span>
        </Link>
      </div>
    </main>
  );
}
