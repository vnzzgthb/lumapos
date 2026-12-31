"use client";

import { useState } from "react";
import { MailMinus } from "lucide-react";
import { apiFetch } from "@/lib/api/client";

export default function Unsubscribe() {
  const [state, setState] = useState("ready");
  async function stop() {
    setState("busy");
    try {
      await apiFetch("/api/unsubscribe", { method: "POST", body: JSON.stringify({ token: location.hash.slice(1) }) });
      setState("done");
    } catch { setState("error"); }
  }
  return <main className="grid min-h-dvh place-items-center bg-pastel-lilac p-4 text-ink-primary">
    <section className="bento-card max-w-md space-y-4 p-6">
      <MailMinus size={28} strokeWidth={1.75} />
      <h1 className="text-xl font-bold">Berhenti menerima promo LumaPOS</h1>
      <p className="text-sm">Email keamanan, pembayaran dan masa aktif tetap dikirim. Langganan LumaPOS Anda tetap berjalan.</p>
      {state === "done" ? <p role="status">Permintaan diproses. Jika Anda sudah mendaftar ulang, gunakan tautan di email promo terbaru.</p>
        : <button type="button" disabled={state === "busy"} onClick={stop} className="rounded-xl bg-ink-primary px-4 py-3 text-sm font-bold text-white">
          {state === "busy" ? "Memproses…" : "Berhenti menerima promo"}
        </button>}
      {state === "error" && <p role="alert">Belum berhasil. Buka tautan lengkap dari email atau atur melalui dasbor pemilik.</p>}
    </section>
  </main>;
}
