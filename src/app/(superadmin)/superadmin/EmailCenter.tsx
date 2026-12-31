"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Mail, RefreshCw, Send } from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import { dateWIB } from "@/lib/platform/billing";
import type { useAdminConfirmation } from "@/components/AdminSecurity";

type Audience = "active" | "soon";
type Campaign = {
  id: string; subject: string; audience: Audience; created_at: string; cancelled_at: string | null;
  total: number; accepted: number; failed: number; skipped: number;
};
type Summary = {
  ready: boolean; test: boolean; counts: Record<Audience, number>; campaigns: Campaign[];
  automatic: { accepted: number; pending: number; failed: number };
};
const endpoint = "/api/superadmin/email";
const btn = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-pastel-lilac px-4 text-xs font-bold disabled:opacity-50";
const field = "mt-1 block min-h-11 w-full rounded-xl border border-pastel-lavender bg-white px-3 py-2 font-normal";
const labels = { active: "Semua pemilik aktif", soon: "Masa aktif tersisa ≤ 7 hari" };

export default function EmailCenter({ confirm }: { confirm: ReturnType<typeof useAdminConfirmation>["confirmAction"] }) {
  const [open, setOpen] = useState(false);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [audience, setAudience] = useState<Audience>("active");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const summary = useQuery({ queryKey: ["superadmin-email"], queryFn: () => apiFetch<Summary>(endpoint),
    enabled: open, refetchInterval: open ? 30000 : false, gcTime: 0, retry: 1 });
  const data = summary.data;
  const count = data?.counts[audience] ?? 0;
  const valid = data?.ready && subject.trim().length >= 4 && message.trim().length >= 10 && !summary.isError;
  async function submit(action: "send" | "test" | "cancel", campaign?: Campaign) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      const proof = await confirm(campaign ? "Hentikan antrean “" + campaign.subject + "”? Email yang sedang dikirim masih dapat diterima."
        : action === "test" ? "Kirim uji hanya ke email keamanan pengelola?"
        : "Kirim “" + subject.trim() + "” kepada " + count + " pelanggan? " + labels[audience] + ".");
      if (!proof) return;
      await apiFetch(endpoint, { method: "POST", body: JSON.stringify({
        action, id: campaign?.id ?? crypto.randomUUID(), subject, message, audience, count, ...proof,
      }) });
      if (action === "send") { setSubject(""); setMessage(""); }
      setNotice(action === "send" ? "Promo masuk antrean. Pantau perkembangannya di riwayat."
        : action === "test" ? "Penyedia menerima email uji untuk pengelola." : "Sisa antrean dihentikan.");
    } catch (e) { setNotice(e instanceof Error ? e.message : "Permintaan gagal. Periksa riwayat sebelum mencoba kembali."); }
    finally { setBusy(false); void summary.refetch(); }
  }
  return <section className="bento-card min-w-0 p-4 text-sm text-ink-primary">
    <button type="button" className="flex min-h-11 w-full items-center gap-3 text-left font-bold"
      aria-expanded={open} disabled={busy} onClick={() => setOpen(!open)}>
      <Mail size={19} strokeWidth={1.75} /> Pusat email pelanggan
      <span className="ml-auto text-xs text-accent-violet">{open ? "Tutup" : "Buka"}</span>
    </button>
    {open && <div className="space-y-4 pt-3">
      {summary.isLoading && <p role="status">Memuat data pengiriman…</p>}
      {summary.isError && <p role="alert">Data email belum tersedia. <button className="underline" onClick={() => void summary.refetch()}>Coba lagi</button></p>}
      {data && <>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-pastel-lilac/60 p-3">
          <div className="space-y-1 tabular-nums">
            <h3 className="font-bold">Akun buatan admin dan perpanjangan · 30 hari</h3>
            <p className="text-xs">{data.automatic.accepted} diterima penyedia · {data.automatic.pending} antre · {data.automatic.failed} gagal</p>
          </div>
          <button className={btn} disabled={busy || summary.isFetching} onClick={() => void summary.refetch()}>
            <RefreshCw size={15} strokeWidth={1.75} /> Segarkan
          </button>
        </div>
        {!data.ready && <p role="alert">Email belum siap. Atur Resend, alamat pengirim, URL HTTPS dan penjadwal di server.</p>}
        <div className="grid min-w-0 gap-4 lg:grid-cols-2">
          <fieldset disabled={busy} className="min-w-0 space-y-3">
            <legend className="font-bold">Buat promo</legend>
            <label className="block text-xs font-semibold">Penerima yang menyetujui promo
              <select className={field} value={audience} onChange={e => setAudience(e.target.value as Audience)}>
                {(["active", "soon"] as const).map(k => <option key={k} value={k}>{labels[k]} ({data.counts[k]})</option>)}
              </select>
            </label>
            <label className="block text-xs font-semibold">Subjek
              <input className={field} value={subject} maxLength={100} placeholder="Contoh, hemat saat memperpanjang paket"
                onChange={e => setSubject(e.target.value)} />
            </label>
            <label className="block text-xs font-semibold">Isi promo
              <textarea className={field} rows={5} value={message} maxLength={2000}
                placeholder="Cantumkan manfaat, kode voucher, syarat dan tanggal berakhir."
                onChange={e => setMessage(e.target.value)} />
            </label>
            <p className="text-xs text-ink-secondary">Subjek 4–100 karakter · Isi 10–2.000 karakter. Buat voucher di Langganan LumaPOS sebelum mengumumkannya.</p>
          </fieldset>
          <div className="min-w-0 rounded-2xl border border-pastel-lavender/60 bg-white/75 p-4">
            <h3 className="text-xs font-bold text-accent-violet">Pratinjau · LumaPOS</h3>
            <p className="my-3 break-words text-lg font-bold">{subject.trim() || "Subjek email"}</p>
            <p className="whitespace-pre-wrap break-words">{message.trim() || "Isi promo akan tampil di sini."}</p>
            <span className="my-4 inline-block rounded-xl bg-ink-primary px-4 py-3 text-xs font-bold text-white">Lihat paket</span>
            <p className="text-xs text-ink-secondary">Email menyertakan tautan berhenti menerima promo. Setiap penerima mendapat email terpisah.</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button className={btn} disabled={!valid || busy || !data.test} onClick={() => void submit("test")}>Kirim uji ke pengelola</button>
          <button className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-ink-primary px-4 text-xs font-bold text-white disabled:opacity-50"
            disabled={!valid || busy || !count} onClick={() => void submit("send")}>
            <Send size={16} strokeWidth={1.75} /> Kirim ke {count} pelanggan
          </button>
        </div>
        {!data.test && <p className="text-xs">Isi PLATFORM_SECURITY_EMAIL untuk mengaktifkan kirim uji.</p>}
        {!count && <p className="text-xs">Belum ada penerima yang memenuhi syarat. Pemilik dapat mengaktifkan promo di dasbor.</p>}
        {notice && <p role="status" className="rounded-xl bg-pastel-lilac p-3">{notice}</p>}
        <h3 className="font-bold">Riwayat promo</h3>
        {!data.campaigns.length && <p className="text-xs">Belum ada promo yang dikirim.</p>}
        {data.campaigns.map(c => {
          const pending = c.total - c.accepted - c.failed - c.skipped;
          return <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-pastel-lilac pt-3 text-xs tabular-nums">
            <div className="min-w-0 space-y-1">
              <p className="break-words font-bold">{c.subject}{c.cancelled_at && " · Dihentikan"}</p>
              <p>{dateWIB(c.created_at)} · {labels[c.audience]}</p>
              <p>{c.accepted} diterima penyedia · {pending} antre · {c.skipped} dilewati · {c.failed} gagal</p>
            </div>
            {!c.cancelled_at && pending > 0 && <button className={btn} disabled={busy} onClick={() => void submit("cancel", c)}>Hentikan antrean</button>}
          </div>;
        })}
      </>}
    </div>}
  </section>;
}
