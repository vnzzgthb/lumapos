'use client';

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Decimal from "decimal.js";
import { apiFetch } from "@/lib/api/client";

type Review = {
  value: string; balance: string; gap: string; pending: number; expected: string;
  uncertain: boolean; ambiguous: boolean; eligible: boolean;
  movement: string | null; kind: string; amount: string; day: string;
  qty: string; cost: string; product: string;
};

function money(value: string) {
  const [whole, fraction] = new Decimal(value).toFixed(2).split(".");
  return "Rp" + whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + (fraction === "00" ? "" : "," + fraction);
}

export function StockReview({ scope, outletId }: { scope: string; outletId: string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const client = useQueryClient();
  const review = useQuery({
    queryKey: ["owner-inventory", "review", scope, outletId],
    queryFn: () => apiFetch<Review>("/api/owner/stock-review?outletId=" + outletId),
    enabled: open && !!outletId,
  });
  const data = review.data;
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !data?.eligible || review.isFetching || review.isError) return;
    const source = new FormData(event.currentTarget).get("source");
    setBusy(true);
    setMessage("");
    try {
      await apiFetch("/api/owner/stock-review", {
        method: "POST",
        body: JSON.stringify({ outletId, source, movement: data.movement, amount: data.amount, confirm: true }),
      });
      setMessage("Koreksi #" + data.movement + " tercatat. Jumlah barang tetap.");
      await Promise.all(["owner-accounting", "owner-overview", "owner-inventory"].map(key =>
        client.invalidateQueries({ queryKey: [key] })));
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Gagal mencatat koreksi.");
      await review.refetch();
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="bento-card p-4 text-sm text-ink-primary" onToggle={e => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer font-bold">Cocokkan nilai stok dengan pembukuan</summary>
      {!outletId ? <p className="mt-2">Pilih satu cabang melalui Filter Cabang.</p> : (
        <div className="mt-3 space-y-3">
          <p className="text-xs text-ink-secondary">Saldo saat ini mencakup seluruh periode di cabang ini.</p>
          {message && <p role="status">{message}</p>}
          {review.isLoading && <p role="status">Memeriksa saldo…</p>}
          {review.isError ? <p role="alert">Saldo belum dapat diperiksa.</p> : data && (
            <>
              <dl className="grid gap-3 sm:grid-cols-3">
                {[["Nilai stok", data.value], ["Persediaan di buku (1201)", data.balance], ["Selisih", data.gap]].map(([label, value]) =>
                  <div key={label}><dt className="text-xs text-ink-secondary">{label}</dt>
                    <dd className="font-bold tabular-nums">{money(value)}</dd></div>)}
              </dl>
              {data.uncertain ? <p>Periksa stok negatif, produk arsip, atau sisa batch FIFO sebelum mengoreksi.</p>
                : data.ambiguous ? <p>Periksa jurnal manual atau jurnal tanpa kaitan cabang dan mutasi. Koreksi diblokir.</p>
                : new Decimal(data.gap).isZero() ? <p>Nilai stok dan saldo pembukuan sudah sama.</p>
                : !data.eligible && <p>Selisih belum bisa dijelaskan oleh mutasi lama. Periksa kartu stok dan jurnal sebelum mengoreksi.</p>}
              {data.pending > 0 && <p className="tabular-nums">{data.pending} mutasi tanpa tautan jurnal senilai {money(data.expected)}.</p>}
              {data.eligible && (
                <form key={data.movement} onSubmit={submit} className="space-y-3 rounded-control bg-pastel-lilac/40 p-4">
                  <p className="font-semibold">{data.kind === "initial_stock" ? "Stok awal" : "Stok masuk cepat"} #{data.movement} · {data.day}</p>
                  <p className="tabular-nums">{data.product} · {new Decimal(data.qty).toString()} × Rp{new Decimal(data.cost).toString().replace(".", ",")} = {money(data.amount)}</p>
                  {data.kind === "initial_stock" ? (
                    <p>Dicatat sebagai setoran modal barang.<input type="hidden" name="source" value="capital" /></p>
                  ) : (
                    <label className="block">Sumber barang
                      <select required name="source" defaultValue="" className="mt-1 block h-11 w-full rounded-control bg-white px-2">
                        <option value="">Pilih sumber sesuai bukti</option>
                        <option value="capital">Setoran modal barang</option>
                        <option value="surplus">Surplus fisik (pendapatan lain)</option>
                      </select>
                    </label>
                  )}
                  <label className="flex items-start gap-2">
                    <input type="checkbox" required className="mt-1 shrink-0" />
                    Saya sudah memeriksa bukti. Barang ini bukan pembelian dan belum tercatat di jurnal.
                  </label>
                  <button disabled={busy || review.isFetching} className="min-h-11 rounded-control bg-ink-primary px-4 font-semibold text-white disabled:opacity-50">
                    Catat koreksi hari ini (WIB)
                  </button>
                </form>
              )}
            </>
          )}
          <button type="button" className="min-h-10 font-semibold underline" disabled={busy || review.isFetching}
            onClick={() => void review.refetch()}>Periksa ulang</button>
        </div>
      )}
    </details>
  );
}
