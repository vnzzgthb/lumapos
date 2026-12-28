import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ReceiptText, X } from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import { formatIDR } from "@/lib/utils";
import { dateWIB, invoiceNumber, type Statement } from "@/lib/platform/billing";
import type { Tenant } from "@/lib/platform/licenses";

const endpoint = "/api/superadmin/billing";
const button = "min-h-10 rounded-control bg-pastel-lilac px-3 text-xs font-bold text-accent-violet disabled:opacity-50";
const primary = "min-h-11 rounded-control bg-accent-violet px-4 text-xs font-bold text-white disabled:opacity-50";
const input = "mt-1 h-11 w-full rounded-control border border-pastel-lavender bg-white px-3 text-sm tabular-nums";
type Summary = {
  pending: number; overdue: number; unpaid: string; month_paid: string; worker: boolean;
  open: {license_id: string; number: string; amount: string; due_at: string}[];
  runs: {source: string; completed_at: string; created_count: number}[];
};
type Invoice = Statement & {id: string; payment_ref: string | null; void_reason: string | null};
type Details = Pick<Tenant, "version" | "status" | "expires_at" | "plan_name"> & {
  billing_enabled: boolean; billing_days: number | null; billing_amount: string | null; invoices: Invoice[];
};

function useBillingAction() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => apiFetch<{created?: number}>(endpoint, {
      method: "POST", body: JSON.stringify(body),
    }),
    onSettled: async () => {
      await Promise.all(["superadmin-billing", "superadmin-tenants", "license-history"].map(key =>
        client.invalidateQueries({queryKey: [key]})));
    },
  });
}

export function BillingSummary({tenants, onOpen}: {tenants: Tenant[]; onOpen: (t: Tenant) => void}) {
  const {data, error} = useQuery({queryKey: ["superadmin-billing"],
    queryFn: () => apiFetch<Summary>(endpoint), refetchInterval: 60000});
  const run = useBillingAction();
  const worker = data?.runs.find(item => item.source === "worker");
  const late = !worker || Date.now() - Date.parse(worker.completed_at) > 90 * 60000;
  const byId = new Map(tenants.map(t => [t.id, t]));
  return <section className="bento-card space-y-3 p-4 text-xs text-ink-primary">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-sm font-bold"><ReceiptText size={18} strokeWidth={1.75}/>Langganan LumaPOS</h2>
      <button type="button" className={button} disabled={!data || run.isPending} onClick={() => run.mutate({action:"run"})}>
        {run.isPending ? "Memproses…" : "Proses tagihan mendatang"}
      </button>
    </div>
    {data && <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[["Belum lunas", data.pending], ["Lewat tempo", data.overdue], ["Sisa tagihan", formatIDR(Number(data.unpaid))],
          ["Lunas bulan ini", formatIDR(Number(data.month_paid))]].map(([title, value]) =>
          <div key={title} className="min-w-0"><span className="text-ink-secondary">{title}</span>
            <strong className="block break-words text-base tabular-nums">{value}</strong></div>)}
      </div>
      <p className={data.worker && late ? "font-semibold text-semantic-down" : "text-ink-secondary"}>
        {!data.worker ? "Penjadwal nonaktif" : late ? "Periksa penjadwal" : "Penjadwal aktif"}
        {data.worker && worker && " · Terakhir " + dateWIB(worker.completed_at) + " · " + worker.created_count + " terbit"}
        {" · "}Untuk akun dengan penagihan aktif, mulai 7 hari sebelum habis (6 hari untuk periode mingguan). Tanpa debit otomatis.
      </p>
      {!!data.pending && <details>
        <summary className="cursor-pointer font-bold text-accent-violet">Lihat tagihan terbuka ({data.pending})</summary>
        <div className="mt-2 max-h-60 overflow-auto">{data.open.map(i => {
          const tenant = byId.get(i.license_id);
          return <button key={i.number} type="button" disabled={!tenant} onClick={() => tenant && onOpen(tenant)}
            className="flex min-h-11 w-full flex-wrap items-center justify-between gap-1 border-t border-pastel-lilac py-2 text-left tabular-nums">
            <strong>{invoiceNumber(i.number)} · {tenant?.username} · {formatIDR(Number(i.amount))}</strong>
            <span className={Date.parse(i.due_at) <= Date.now() ? "text-semantic-down" : ""}>{dateWIB(i.due_at)}</span>
          </button>;
        })}</div>
      </details>}
    </>}
    {run.isSuccess && <p role="status">{run.data.created} tagihan baru diterbitkan.</p>}
    {(error || run.error) && <p role="alert" className="text-semantic-down">{(error || run.error)?.message}</p>}
  </section>;
}

export function BillingDialog({row, close}: {row: Tenant; close: () => void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [copy, setCopy] = useState("");
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const {data, error, isLoading} = useQuery({queryKey: ["superadmin-billing", row.id],
    queryFn: () => apiFetch<Details>(endpoint + "?id=" + row.id), refetchOnWindowFocus: false, gcTime: 0});
  const mutation = useBillingAction();
  const bill = data?.invoices.find(i => i.status === "open");
  const submit = (action: string, extra = {}) => {
    setCopy("");
    mutation.mutate({id: row.id, version: data?.version, invoiceId: bill?.id, action, ...extra});
  };
  const busy = mutation.isPending;
  return <dialog ref={dialog} aria-labelledby="bill-title" onCancel={e => { e.preventDefault(); if (!busy) close(); }}
    className="m-auto max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-lg overflow-y-auto overscroll-contain rounded-card bg-white text-xs text-ink-primary shadow-bento backdrop:bg-ink-primary/40">
    <div className="sticky top-0 z-10 border-b border-pastel-lilac bg-white px-5 py-3">
      <div className="flex items-center justify-between gap-2">
        <h2 id="bill-title" className="break-all text-sm font-bold">Tagihan · {row.username}</h2>
        <button type="button" disabled={busy} aria-label="Tutup tagihan" onClick={close} className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-pastel-lilac">
          <X size={18} strokeWidth={1.75}/>
        </button>
      </div>
      {isLoading && <p>Memuat…</p>}
      {(error || mutation.error) && <p role="alert" className="font-bold text-semantic-down">{(error || mutation.error)?.message}</p>}
      {mutation.isSuccess && <p role="status">Perubahan tersimpan.</p>}
    </div>
    {data && <fieldset disabled={busy} className="min-w-0 space-y-4 p-5 tabular-nums" key={data.version + bill?.id}>
      <p>{data.plan_name || "Langganan"} · {data.expires_at ? "Akhir lisensi " + dateWIB(data.expires_at) : "Lifetime"}</p>
      {bill ? <>
        <div className="space-y-1 rounded-control bg-pastel-lilac/60 p-3">
          <strong>{invoiceNumber(bill.number)} · {bill.plan_name || "Langganan"} · {bill.days} hari</strong>
          <p className="text-xl font-bold">{formatIDR(bill.amount)}</p>
          <p>Jatuh tempo {dateWIB(bill.due_at)}</p>
          <button className={button} type="button" onClick={async () => {
            try {
              await navigator.clipboard.writeText(`Halo ${row.username}, tagihan LumaPOS ${invoiceNumber(bill.number)} senilai ${formatIDR(bill.amount)} untuk ${bill.days} hari jatuh tempo ${dateWIB(bill.due_at)}. Silakan hubungi kami untuk perpanjangan.`);
              setCopy("Tersalin.");
            } catch { setCopy("Gagal menyalin."); }
          }}>Salin pengingat</button> <span role="status">{copy}</span>
        </div>
        <form className="space-y-3" onSubmit={e => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          submit("pay", {amount: Number(f.get("amount")), reference: f.get("reference"), verified: f.has("verified")});
        }}>
          <label className="block">Nominal diterima (Rp)<input required name="amount" className={input} type="number" min="1" step="1"/></label>
          <label className="block">Referensi transaksi unik<input required name="reference" className={input} minLength={3} maxLength={80} autoComplete="off"/></label>
          <label className="flex items-center gap-2"><input required type="checkbox" name="verified"/>Saya sudah memeriksa bukti dan dana masuk.</label>
          <button className={primary}>Konfirmasi lunas & perpanjang {bill.days} hari</button>
        </form>
        <details>
          <summary className="cursor-pointer font-bold text-semantic-down">Batalkan tagihan</summary>
          <form className="mt-3 space-y-3" onSubmit={e => {
            e.preventDefault();
            submit("void", {reason: new FormData(e.currentTarget).get("reason")});
          }}>
            <label>Alasan pembatalan<input required name="reason" minLength={3} maxLength={240} className={input}/></label>
            <button className={button}>Batalkan dan jeda penagihan</button>
          </form>
        </details>
      </> : data.status !== "active" || !data.expires_at ? <p>Penagihan tersedia untuk lisensi berjangka yang tidak ditangguhkan.</p> :
        <form className="space-y-3" onSubmit={e => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          submit("configure", {amount: Number(f.get("amount")), days: Number(f.get("days")), enabled: f.has("enabled")});
        }}>
          <label className="block">Harga per periode (Rp)<input required name="amount" type="number" min="1" max="999999999999" step="1" className={input} defaultValue={data.billing_amount ?? ""}/></label>
          <label className="block">Periode (hari)<input required name="days" type="number" min="7" max="3650" step="1" className={input} defaultValue={data.billing_days ?? 30}/></label>
          <label className="flex items-center gap-2"><input type="checkbox" name="enabled" defaultChecked={data.billing_enabled}/>Aktifkan tagihan berulang</label>
          <p>Lisensi diperpanjang setelah dana dikonfirmasi. Sisa masa aktif tetap dihitung.</p>
          <div className="flex flex-wrap gap-2"><button className={primary}>Simpan pengaturan</button>
            {data.billing_enabled && <button type="button" className={button} onClick={() => {
              if (confirm(`Terbitkan ${formatIDR(Number(data.billing_amount))} untuk ${data.billing_days} hari sesuai pengaturan tersimpan?`)) submit("issue");
            }}>Terbitkan sekarang</button>}
          </div>
        </form>}
      {data.invoices.some(i => i.status !== "open") && <div className="space-y-2">
        <h3 className="font-bold">Riwayat terbaru</h3>
        {data.invoices.filter(i => i.status !== "open").map(i => <div key={i.id} className="break-words border-t border-pastel-lilac pt-2">
          <strong>{invoiceNumber(i.number)} · {formatIDR(i.amount)} · {i.status === "paid" ? "Lunas" : "Batal"}</strong>
          <p>{dateWIB(i.closed_at!)} · {i.payment_ref || i.void_reason}</p>
          {i.renewed_until && <p>Perpanjangan hingga {dateWIB(i.renewed_until)}</p>}
        </div>)}
      </div>}
    </fieldset>}
  </dialog>;
}
