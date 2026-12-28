"use client";

import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { lumaposApi } from "@/lib/api/client";
import type { LiveStaffPayload } from "@/hooks/useOwnerLiveData";
import { formatSettlementIDR } from "@/lib/utils";

type Shift = NonNullable<LiveStaffPayload["shiftLogs"]>[number];
const options = {
  review: ["Dalam pemeriksaan", "Tunda keputusan dan potongan gaji selama pemeriksaan."],
  keep: ["Tetapkan sebagai surplus", "Pertahankan saldo dan pendapatan surplus saat penutupan."],
  return: ["Kembalikan ke pelanggan", "Catat pengembalian tunai dari laci dan balik pendapatan surplus."],
  repay: ["Kasir sudah mengganti", "Tambah saldo laci dan balik beban selisih. Potongan gaji dinonaktifkan."],
  absorb: ["Bebankan ke toko", "Pertahankan beban selisih dan bebaskan potongan gaji."],
  payroll: ["Potong gaji", "Masukkan sekali ke estimasi potongan gaji bulan shift. Kas laci tetap."],
  recount: ["Koreksi salah hitung", "Balik seluruh selisih penutupan. Hanya jika hitung ulang persis sesuai kas yang diharapkan."],
};

export function ShiftResolution({ shift }: { shift: Shift }) {
  const modal = useRef<HTMLDialogElement>(null);
  const cache = useQueryClient();
  const [decision, setDecision] = useState<keyof typeof options>("review");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const saved = shift.variance_resolution;
  const final = saved && saved.action !== "review";
  const positive = Number(shift.cash_variance) > 0;
  const amount = formatSettlementIDR(Math.abs(Number(shift.cash_variance)));
  const choices = positive ? ["review", "keep", "return", "recount"]
    : ["review", "absorb", "payroll", "repay", "recount"];
  const movement = ["repay", "return", "recount"].includes(decision);
  async function save() {
    if (busy || final || reason.trim().length < 3) return;
    setBusy(true);
    setError("");
    try {
      await lumaposApi.patchOwnerStaff({ action: "resolve_shift_variance", shiftId: shift.id,
        variance: shift.cash_variance, decision, reason: reason.trim() });
      modal.current?.close();
      setReason("");
      await Promise.all(["owner-staff", "owner-finance", "owner-overview", "owner-accounting",
        "owner-reports", "pos-operations"].map(key => cache.invalidateQueries({ queryKey: [key] })));
    } catch (err) {
      setError((err as Error).message);
    } finally { setBusy(false); }
  }
  return <>
    <button type="button" className="min-h-10 rounded-control bg-pastel-lilac px-3 text-xs font-semibold text-ink-primary"
      onClick={() => { setError(""); modal.current?.showModal(); }}>
      {saved ? options[saved.action as keyof typeof options]?.[0] : "Atasi selisih"}
    </button>
    <dialog ref={modal} aria-label="Penyelesaian selisih kas"
      className="m-auto max-h-[90dvh] w-[min(92vw,26rem)] overflow-y-auto whitespace-normal rounded-card bg-white p-5 text-left text-sm text-ink-primary backdrop:bg-ink-primary/30">
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); void save(); }}>
        <h3 className="font-bold">Selisih kas · {shift.cashier_name}</h3>
        <p className="text-xs text-ink-secondary">{shift.outlet_name} · {new Date(shift.closed_at!).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} WIB</p>
        <div className="rounded-tile bg-pastel-lilac/40 p-3 tabular-nums">
          <strong>{positive ? "Surplus" : "Kurang"} {amount}</strong>
          <p className="mt-1 text-xs">Ekspektasi {formatSettlementIDR(Number(shift.expected_cash))} · Fisik {formatSettlementIDR(Number(shift.actual_cash))}</p>
        </div>
        {saved && <p className="break-words text-xs">{options[saved.action as keyof typeof options]?.[0]} · {saved.reason}</p>}
        {!final && <>
          <label className="block font-semibold">Tindakan
            <select value={decision} onChange={e => setDecision(e.target.value as keyof typeof options)}
              className="mt-1 h-11 w-full rounded-control border border-pastel-lavender bg-white px-2 text-sm">
              {choices.map(key => <option key={key} value={key}>{options[key as keyof typeof options][0]}</option>)}
            </select>
          </label>
          <p className="text-xs leading-relaxed">{options[decision][1]} {movement &&
            <strong className="tabular-nums">Kas laci {positive ? "berkurang" : "bertambah"} {amount}.</strong>}</p>
          <label className="block text-xs font-semibold">Alasan dan referensi bukti
            <textarea required maxLength={240} minLength={3} value={reason} onChange={e => setReason(e.target.value)}
              className="mt-1 block w-full rounded-control border border-pastel-lavender p-2 text-sm" />
          </label>
          {decision !== "review" && <label key={decision} className="flex items-start gap-2 text-xs">
            <input type="checkbox" required />
            Saya sudah memeriksa bukti, kas dan gaji. Belum ada koreksi lain. Keputusan ini final.
          </label>}
          {error && <p role="alert" className="text-xs text-semantic-down">{error}</p>}
        </>}
        <div className="flex justify-end gap-2">
          <button type="button" disabled={busy} onClick={() => modal.current?.close()} className="px-3 py-2">Tutup</button>
          {!final && <button type="submit" disabled={busy || reason.trim().length < 3}
            className="cta-pastel-gradient min-h-11 rounded-control px-4 font-semibold disabled:opacity-50">
            {busy ? "Menyimpan…" : decision === "review" ? "Simpan pemeriksaan" : "Selesaikan selisih"}
          </button>}
        </div>
      </form>
    </dialog>
  </>;
}
