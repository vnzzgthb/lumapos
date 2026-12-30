"use client";
import { useEffect, useState } from "react";
import { SupportEmail } from "@/components/SupportEmail";
import Link from "next/link";
import { Brand } from "@/components/Subscription";
import { apiFetch } from "@/lib/api/client";

const field = "mt-1 h-12 w-full rounded-control border border-pastel-lavender px-3 text-base";
export default function Recovery() {
  const [token, setToken] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  useEffect(() => {
    const fragment = window.location.hash.slice(1);
    if (fragment) window.history.replaceState(null, "", "/reset");
    setToken((t) => t ?? fragment);
  }, []);
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-6 px-4 py-10">
      <Brand />
      <section className="space-y-5 rounded-card bg-white p-6 text-sm shadow-shell">
        <h1 className="text-2xl font-bold">{token ? "Kata sandi baru" : "Lupa kata sandi?"}</h1>
        {!done && token !== null && (
          <form
            className="space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              setNotice("");
              const form = e.currentTarget;
              const f = new FormData(form);
              if (token && f.get("password") !== f.get("repeat")) {
                setNotice("Kata sandi belum sama.");
                return;
              }
              setBusy(true);
              try {
                await apiFetch("/api/auth/recovery", {
                  method: "POST",
                  body: JSON.stringify(
                    token
                      ? { action: "reset", token, password: f.get("password") }
                      : { action: "request", email: f.get("email") },
                  ),
                });
                form.reset();
                setDone(true);
                setNotice(
                  token
                    ? "Kata sandi diperbarui. Semua sesi sebelumnya diputus. Masuk kembali dengan kata sandi baru."
                    : "Jika email memenuhi syarat, tautan akan dikirim. Periksa folder spam. Tautan berlaku 15 menit.",
                );
              } catch (err) {
                setNotice((err as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {token ? (
              <>
                <p>Gunakan minimal 12 karakter. Verifikasi dua langkah tetap berlaku.</p>
                <label className="block">
                  Kata sandi baru
                  <input
                    required
                    className={field}
                    type="password"
                    name="password"
                    autoComplete="new-password"
                    minLength={12}
                    maxLength={72}
                  />
                </label>
                <label className="block">
                  Ulangi kata sandi
                  <input
                    required
                    className={field}
                    type="password"
                    name="repeat"
                    autoComplete="new-password"
                    minLength={12}
                    maxLength={72}
                  />
                </label>
              </>
            ) : (
              <>
                <p>
                  Masukkan email terverifikasi yang digunakan untuk daftar usaha mandiri. Jika akun dibuat
                  oleh admin, hubungi pengelola.
                </p>
                <label className="block">
                  Email pemilik
                  <input
                    className={field}
                    name="email"
                    type="email"
                    autoComplete="email"
                    maxLength={160}
                    required
                  />
                </label>
              </>
            )}
            <button
              className="min-h-12 w-full rounded-control bg-accent-violet font-bold text-white disabled:opacity-50"
              disabled={busy}
            >
              {busy ? "Memproses…" : token ? "Simpan kata sandi" : "Kirim tautan pemulihan"}
            </button>
          </form>
        )}
        <p role="status">{notice}</p>
        {token && !done && (
          <a href="/reset" className="block underline">
            Minta tautan baru
          </a>
        )}
        <SupportEmail topic="Pemulihan akun" className="text-accent-violet" />
        <Link className="block py-2 font-semibold text-accent-violet underline" href="/login?owner=1">
          Kembali ke halaman masuk
        </Link>
      </section>
    </main>
  );
}
