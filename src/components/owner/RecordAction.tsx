"use client";

import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RotateCcw, Trash2 } from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import { useOwnerFilterStore } from "@/hooks/useOwnerLiveData";
import { isDemoPreviewEnabled } from "@/lib/utils";

const labels = {
  product: "Produk", category: "Kategori", customer: "Pelanggan", voucher: "Kupon",
  supplier: "Supplier", account: "Rekening", purchase_order: "PO", transfer: "Transfer stok",
};
type RecordRow = { kind: keyof typeof labels; id: string; name: string };
type Props = RecordRow & { restore?: boolean; simulate?: () => void };

export function RecordAction({ kind, id, name, restore = false, simulate }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const client = useQueryClient();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const cancel = kind === "purchase_order" || kind === "transfer";
  const text = restore ? "Pulihkan" : cancel ? "Batalkan" : "Hapus";
  const save = async () => {
    const reason = dialog.current?.querySelector("textarea")?.value.trim();
    if (!reason) return setError("Isi alasan terlebih dahulu.");
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (isDemoPreviewEnabled()) {
        simulate?.();
      } else {
        await apiFetch("/api/owner/records", {
          method: "POST",
          body: JSON.stringify({ kind, id, restore, reason, outletId: useOwnerFilterStore.getState().selectedOutletId || null }),
        });
        await Promise.all(["owner-archive","owner-security","owner-products","owner-purchases","owner-finance",
          "owner-crm","owner-inventory","owner-overview","pos-catalog","pos-operations"].map(key =>
          client.invalidateQueries({ queryKey: [key] })));
      }
      dialog.current?.close();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const Icon = restore ? RotateCcw : Trash2;
  return (
    <>
      <button type="button" aria-label={`${text} ${labels[kind]} ${name}`} onClick={() => {
        setError("");
        const input = dialog.current?.querySelector("textarea");
        if (input) input.value = "";
        dialog.current?.showModal();
      }} className="inline-flex min-h-8 items-center gap-1 rounded-control border border-pastel-lilac bg-white px-2 text-xs font-semibold text-ink-primary hover:bg-pastel-rose/40">
        <Icon className="h-3.5 w-3.5" strokeWidth={1.75} />{text}
      </button>
      <dialog ref={dialog} aria-label={`${text} ${labels[kind]}`} onCancel={e => { if (busy) e.preventDefault(); }}
        className="m-auto w-[min(92vw,400px)] whitespace-normal rounded-card border border-pastel-lilac bg-white p-5 text-left text-sm font-normal text-ink-primary backdrop:bg-ink-primary/40">
        <h3 className="break-words font-bold">{text} {labels[kind]} “{name}”?</h3>
        <p className="my-3 text-xs leading-5 text-ink-secondary">
          {cancel ? "Dokumen dibatalkan dan tetap tercatat. Tindakan ini tidak dapat diurungkan."
            : restore ? kind === "voucher" ? "Kupon kembali dalam keadaan nonaktif." : "Data akan tersedia kembali."
            : isDemoPreviewEnabled() ? "Perubahan hanya berlaku pada data simulasi."
            : kind === "product" ? "Produk masuk arsip semua cabang. Stok dan riwayat tetap tersimpan. Pulihkan lewat Tampilkan Arsip."
            : "Data masuk arsip dan riwayat tetap tersimpan. Pulihkan di Security Hub → Arsip."}
          {kind === "account" && !isDemoPreviewEnabled() && " Perlu login Admin Utama dalam 15 menit terakhir."}
        </p>
        <label className="text-xs font-semibold">Alasan
          <textarea required maxLength={300} className="mt-1 block w-full rounded-control border border-pastel-lavender p-2 font-normal" />
        </label>
        {error && <p role="alert" className="mt-2 text-xs text-semantic-down">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" disabled={busy} onClick={() => dialog.current?.close()} className="rounded-control px-3 py-2">Kembali</button>
          <button type="button" disabled={busy} onClick={() => void save()} className="rounded-control bg-pastel-lilac px-4 py-2 font-bold">
            {busy ? "Memproses…" : text}
          </button>
        </div>
      </dialog>
    </>
  );
}

export function RecordArchive({ businessId }: { businessId: string }) {
  const { selectedOutletId } = useOwnerFilterStore();
  const records = useQuery({
    queryKey: ["owner-archive", businessId, selectedOutletId],
    queryFn: () => apiFetch<RecordRow[]>("/api/owner/records?outletId=" + encodeURIComponent(selectedOutletId || "")),
  });
  return (
    <section className="bento-card p-5 text-sm text-ink-primary">
      <h2 className="font-bold">Arsip data usaha</h2>
      <p className="mb-3 text-xs text-ink-secondary">Filter cabang berlaku untuk rekening. Pulihkan produk dari menu Produk &amp; BOM.</p>
      {records.isPending ? "Memuat arsip…" : records.isError ? records.error.message :
        !records.data.length ? "Arsip kosong." : records.data.map(row => (
          <div key={row.kind + row.id} className="flex items-center justify-between gap-2 border-t border-pastel-lilac py-2">
            <span>{labels[row.kind]} · {row.name}</span><RecordAction {...row} restore />
          </div>
        ))}
    </section>
  );
}
