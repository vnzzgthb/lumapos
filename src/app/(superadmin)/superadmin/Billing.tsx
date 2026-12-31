import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ReceiptText, X } from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import { formatIDR } from "@/lib/utils";
import { dateWIB, invoiceNumber, type Statement } from "@/lib/platform/billing";
import { durations, suggested, type Rates } from "@/lib/platform/pricing";
import type { Tenant } from "@/lib/platform/licenses";

const endpoint = "/api/superadmin/billing";
const button =
  "min-h-10 rounded-control bg-pastel-lilac px-3 text-xs font-bold text-accent-violet disabled:opacity-50";
const primary =
  "min-h-11 rounded-control bg-accent-violet px-4 text-xs font-bold text-white disabled:opacity-50";
const input =
  "mt-1 h-11 w-full rounded-control border border-pastel-lavender bg-white px-3 text-sm tabular-nums";
type Summary = {
  customers: { acquired: number; returning: number; expiring: number };
  referrals: { referrer: string; code: string; paid: number }[];
  ready: boolean;
  signups: {
    email: string;
    shop: string;
    amount: string;
    id: string;
    state: string;
    started_at: string;
    provider_ref: string | null;
  }[];
  callbacks: {
    notifications: number;
    notified_at: string | null;
    id: string;
    state: string;
    checked_at: string | null;
    provider_ref: string | null;
    amount: string;
    signup: boolean;
  }[];
  pricing: { signup_open: boolean; revision: number; settings: Rates };
  mode: string | null;
  revenue: { month: string; receipts: number; received: string; manual: string; snap: string; sandbox: string }[];
  reviews: { id: string; amount: string; number: string; provider_ref: string }[];
  pending: number;
  overdue: number;
  unpaid: string;
  month_received: string;
  month_simulated: string;
  month_payers: number;
  worker: boolean;
  open: { license_id: string; number: string; amount: string; due_at: string }[];
  runs: { source: string; completed_at: string; created_count: number }[];
};
type Invoice = Statement & {
  snap_id: string | null;
  pricing_snapshot: { daily: number; percent: number; code: string } | null;
  id: string;
  payment_ref: string | null;
  void_reason: string | null;
};
type Details = Pick<Tenant, "version" | "status" | "expires_at" | "plan_name"> & {
  daily_override: number | null;
  billing_enabled: boolean;
  billing_days: number | null;
  billing_amount: string | null;
  invoices: Invoice[];
};

function useBillingAction() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch<{ created?: number }>(endpoint, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSettled: async () => {
      await Promise.all(
        ["superadmin-billing", "superadmin-tenants", "license-history"].map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      );
    },
  });
}

export function BillingSummary({ tenants, onOpen }: { tenants: Tenant[]; onOpen: (t: Tenant) => void }) {
  const { data, error } = useQuery({
    queryKey: ["superadmin-billing"],
    queryFn: () => apiFetch<Summary>(endpoint),
    refetchInterval: 60000,
  });
  const run = useBillingAction();
  const health = useQuery({
    queryKey: ["superadmin-health"],
    enabled: Boolean(data),
    queryFn: async () => {
      const res = await fetch("/api/health", { cache: "no-store", signal: AbortSignal.timeout(8000) });
      return res.ok && (await res.json()).database === "connected";
    },
    refetchInterval: 60000,
    retry: false,
  });
  const worker = data?.runs.find((item) => item.source === "worker");
  const late = !worker || Date.now() - Date.parse(worker.completed_at) > 90 * 60000;
  const byId = new Map(tenants.map((t) => [t.id, t]));
  return (
    <section className="bento-card space-y-3 p-4 text-xs text-ink-primary">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-bold">
          <ReceiptText size={18} strokeWidth={1.75} />
          Langganan LumaPOS
        </h2>
        <button
          type="button"
          className={button}
          disabled={!data || run.isPending}
          onClick={() => run.mutate({ action: "run" })}
        >
          {run.isPending ? "Memproses…" : "Proses tagihan mendatang"}
        </button>
      </div>
      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["Belum lunas", data.pending],
              ["Lewat tempo", data.overdue],
              ["Sisa tagihan", formatIDR(Number(data.unpaid))],
              ["Diterima bulan ini", formatIDR(Number(data.month_received))],
            ].map(([title, value]) => (
              <div key={title} className="min-w-0">
                <span className="text-ink-secondary">{title}</span>
                <strong className="block break-words text-base tabular-nums">{value}</strong>
              </div>
            ))}
          </div>
          <div className="space-y-2 border-t border-pastel-lilac pt-3 tabular-nums">
            <h3 className="text-sm font-bold">Pelanggan LumaPOS · bulan ini (WIB)</h3>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                ["Pertama membayar", data.customers.acquired],
                ["Kembali membayar", data.customers.returning],
                ["Berakhir dalam 7 hari", data.customers.expiring],
                ["Referral lunas · total", data.referrals.reduce((n,r) => n+r.paid,0)],
              ].map(([label,value]) => <div key={label}>
                <span className="text-ink-secondary">{label}</span>
                <strong className="block text-base">{value}</strong>
              </div>)}
            </div>
            <p>Setiap lisensi dihitung sekali per bulan. Pelanggan kembali sudah membayar sebelum bulan ini. Pembayaran simulasi dikecualikan.</p>
            {!!data.referrals.length && <details>
              <summary className="cursor-pointer py-2 font-semibold">Hasil referral sejak awal</summary>
              {data.referrals.map(r => <p className="break-words py-1" key={r.referrer+r.code}>
                {r.code} · {byId.get(r.referrer)?.username ?? "Akun lama"} · {r.paid} pendaftaran lunas
              </p>)}
            </details>}
          </div>
          <div className="space-y-2 rounded-2xl bg-pastel-lilac/50 p-4 tabular-nums">
            <h3 className="text-sm font-bold">Kesehatan layanan</h3>
            <div className="flex flex-wrap items-center gap-2">
              <span role="status" className="rounded-full bg-white px-3 py-2 font-semibold">
                {health.isPending ? "Memeriksa database…" : health.isError || !health.data ? "Periksa koneksi database" : "Database terhubung"}
              </span>
              <span className="rounded-full bg-white px-3 py-2">{data.worker ? late ? "Penjadwal terlambat" : "Penjadwal berjalan" : "Penjadwal nonaktif"}</span>
              <button type="button" className={button} disabled={health.isFetching} onClick={() => void health.refetch()}>Cek database</button>
            </div>
            <p>Bulan ini · {data.month_payers} pelanggan membayar · Simulasi {formatIDR(Number(data.month_simulated))} dikecualikan dari penerimaan.</p>
          </div>
          <p className={data.worker && late ? "font-semibold text-semantic-down" : "text-ink-secondary"}>
            {!data.worker ? "Penjadwal nonaktif" : late ? "Periksa penjadwal" : "Penjadwal aktif"}
            {data.worker &&
              worker &&
              " · Terakhir " + dateWIB(worker.completed_at) + " · " + worker.created_count + " terbit"}
            {" · "}Untuk akun dengan penagihan aktif, mulai 7 hari sebelum habis (6 hari untuk periode
            mingguan). Tanpa debit otomatis.
          </p>
          <div className="rounded-control bg-pastel-lilac/40 p-3 space-y-2 tabular-nums">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <strong className="text-sm">Pendaftaran mandiri</strong>
                <p>
                  {data.pricing.signup_open && data.ready && data.pricing.settings.daily
                    ? "Terbuka · /signup"
                    : "Ditutup"}{" "}
                  · QRIS Midtrans
                </p>
              </div>
              <button
                className={button}
                disabled={
                  run.isPending ||
                  (!data.pricing.signup_open && (!data.ready || !data.pricing.settings.daily))
                }
                onClick={() =>
                  run.mutate({
                    action: "registration",
                    enabled: !data.pricing.signup_open,
                    revision: data.pricing.revision,
                  })
                }
              >
                {data.pricing.signup_open ? "Tutup pendaftaran" : "Buka pendaftaran"}
              </button>
            </div>
            {!data.ready ? (
              <p>Lengkapi konfigurasi Midtrans, email dan penjadwal di server.</p>
            ) : !data.pricing.settings.daily ? (
              <p>Atur harga harian untuk menerima pendaftaran.</p>
            ) : null}
            <details>
              <summary className="cursor-pointer py-2 font-bold">
                Pendaftaran tertunda ({data.signups.length})
              </summary>
              {data.signups.map((r) => (
                <div key={r.id} className="border-t border-pastel-lavender py-2 break-words">
                  <strong>
                    {r.shop} · {formatIDR(Number(r.amount))}
                  </strong>
                  <p>
                    {r.email} · {dateWIB(r.started_at)}
                  </p>
                  {r.state === "review" ? (
                    <form
                      className="space-y-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        run.mutate({
                          action: "review",
                          snapId: r.id,
                          note: new FormData(e.currentTarget).get("note"),
                        });
                      }}
                    >
                      <p>Perlu pemeriksaan · {r.provider_ref}</p>
                      <input
                        className={input}
                        aria-label="Hasil pemeriksaan"
                        name="note"
                        minLength={5}
                        maxLength={240}
                        required
                        placeholder="Hasil pemeriksaan pembayaran"
                      />
                      <button className={button} disabled={run.isPending}>
                        Catat penyelesaian
                      </button>
                    </form>
                  ) : (
                    <button
                      className={button}
                      disabled={run.isPending}
                      onClick={() => run.mutate({ action: "sync", snapId: r.id })}
                    >
                      Periksa pembayaran
                    </button>
                  )}
                </div>
              ))}
            </details>
            <details>
              <summary className="cursor-pointer py-2 font-bold">
                Riwayat pembayaran dan callback Midtrans
              </summary>
              {data.callbacks.length === 0 && <p>Belum ada transaksi Midtrans.</p>}
              {data.callbacks.map((c) => (
                <div key={c.id} className="border-t border-pastel-lavender py-2 break-all">
                  <strong>
                    {c.signup ? "Pendaftaran" : "Perpanjangan"} · {formatIDR(Number(c.amount))} ·{" "}
                    {
                      (
                        {
                          paid: "Lunas",
                          creating: "Diproses",
                          closed: "Ditutup",
                          pending: "Menunggu",
                          review: "Perlu diperiksa",
                        } as Record<string, string>
                      )[c.state]
                    }
                  </strong>
                  <p>LP-{c.id}</p>
                  <p>
                    {c.notifications} callback {c.notified_at && "· Terakhir " + dateWIB(c.notified_at)}
                  </p>
                  {c.checked_at && <p>Diperiksa {dateWIB(c.checked_at)}</p>}
                </div>
              ))}
            </details>
          </div>
          {data.reviews.map((r) => (
            <form
              key={r.id}
              className="space-y-2 rounded-control bg-semantic-warnBg p-3"
              onSubmit={(e) => {
                e.preventDefault();
                run.mutate({
                  action: "review",
                  snapId: r.id,
                  note: new FormData(e.currentTarget).get("note"),
                });
              }}
            >
              <p className="break-all">
                Pembayaran di luar siklus · {invoiceNumber(r.number)} · {formatIDR(Number(r.amount))} ·{" "}
                {r.provider_ref}
              </p>
              <p>
                Periksa dana dan selesaikan secara manual. Pencatatan ini tidak mengubah masa aktif atau
                mengembalikan dana.
              </p>
              <input
                aria-label="Catatan penyelesaian"
                name="note"
                required
                minLength={5}
                maxLength={240}
                placeholder="Catatan penyelesaian"
                className={input}
              />
              <button disabled={run.isPending} className={button}>
                Catat penyelesaian
              </button>
            </form>
          ))}
          {data.revenue.length > 0 && (
            <details>
              <summary className="cursor-pointer font-bold text-accent-violet">
                Pendapatan langganan per bulan
              </summary>
              {data.revenue.map((r) => (
                <div key={r.month} className="mt-2 tabular-nums">
                  <strong>
                    {r.month} · {r.receipts} tagihan lunas · {formatIDR(Number(r.received))}
                  </strong>
                  <p>
                    Midtrans {formatIDR(Number(r.snap))} · Manual{" "}
                    {formatIDR(Number(r.manual))} · Simulasi{" "}
                    {formatIDR(Number(r.sandbox))}
                  </p>
                </div>
              ))}
            </details>
          )}
          <details>
            <summary className="cursor-pointer font-bold text-accent-violet">
              Harga harian & voucher ·{" "}
              {data.pricing.settings.daily ? formatIDR(data.pricing.settings.daily) + "/hari" : "Nonaktif"} ·{" "}
              {data.mode ? "QRIS " + data.mode : "Manual"}
            </summary>
            <form
              key={data.pricing.revision}
              className="mt-3 space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                const vouchers = String(f.get("codes"))
                  .trim()
                  .split(/\n/)
                  .filter(Boolean)
                  .map((line) => {
                    const [code, ...rest] = line.trim().toUpperCase().split(/\s+/);
                    const referrer = f.get("ref-" + code);
                    return { code, percent: Number(rest.join(" ")), referrer: referrer || undefined };
                  });
                run.mutate({
                  action: "pricing",
                  revision: data.pricing.revision,
                  settings: {
                    daily: Number(f.get("daily")),
                    packages: Object.fromEntries(
                      durations.flatMap((n) => {
                        const value = f.get("package" + n);
                        return value === "" ? [] : [[String(n), Number(value)]];
                      }),
                    ),
                    min: Number(f.get("min")),
                    max: Number(f.get("max")),
                    monthly: Number(f.get("monthly")),
                    quarterly: Number(f.get("quarterly")),
                    annual: Number(f.get("annual")),
                    vouchers,
                  },
                });
              }}
            >
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {(
                  [
                    ["daily", "Harga per hari (Rp)", 0, 2000000],
                    ["min", "Minimal hari", 1, 365],
                    ["max", "Maksimal hari", 1, 365],
                    ["monthly", "Diskon 30 hari (%)", 0, 99],
                    ["quarterly", "Diskon 90 hari (%)", 0, 99],
                    ["annual", "Diskon 365 hari (%)", 0, 99],
                  ] as const
                ).map(([name, title, min, max]) => (
                  <label key={name}>
                    {title}
                    <input
                      type="number"
                      name={name}
                      min={min}
                      max={max}
                      required
                      className={input}
                      defaultValue={data.pricing.settings[name]}
                    />
                  </label>
                ))}
              </div>
              <fieldset className="space-y-3 rounded-xl bg-pastel-lilac/50 p-4">
                <legend className="font-bold">Paket daftar &amp; perpanjang (Rp)</legend>
                <p>
                  Beranda, pendaftaran dan perpanjangan menampilkan paket 30, 90 dan 365 hari yang aktif. Durasi lain tetap tersimpan untuk kebutuhan khusus. Kosong mengikuti tarif harian dan diskon durasi. Isi 0 untuk menutup durasi. Harga tetap
                  hanya mendapat diskon voucher. Batas hari tetap berlaku.
                </p>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {durations.map((n, i) => (
                    <label key={n}>
                      {n} hari
                      <input
                        className={input + " tabular-nums"}
                        name={"package" + n}
                        type="number"
                        min={0}
                        max={730000000}
                        defaultValue={data.pricing.settings.packages?.[n] ?? ""}
                        placeholder={String(suggested[i])}
                      />
                    </label>
                  ))}
                </div>
                <button
                  className={button}
                  type="button"
                  onClick={(e) => {
                    const form = e.currentTarget.form!;
                    durations.forEach((n, i) => {
                      (form.elements.namedItem("package" + n) as HTMLInputElement).value = String(
                        suggested[i],
                      );
                    });
                    (form.elements.namedItem("daily") as HTMLInputElement).value = "2000";
                  }}
                >
                  Isi contoh paket dan tarif Rp2.000/hari
                </button>
                <p>Pelanggan hanya dapat memilih paket aktif. Untuk durasi khusus, buat tagihan dari akun Superadmin.</p>
                <p>
                  Tarif khusus pelanggan menggantikan harga paket. Tagihan lama tetap sama. Simpan untuk
                  menerapkan ke tagihan baru.
                </p>
              </fieldset>
              <label className="block">
                Voucher (satu kode dan persen per baris)
                <textarea
                  className={input + " min-h-20 py-2"}
                  name="codes"
                  placeholder="HEMAT 15"
                  defaultValue={data.pricing.settings.vouchers
                    .map((v) => v.code + " " + v.percent)
                    .join("\n")}
                />
              </label>
              <fieldset className="space-y-2 rounded-xl bg-pastel-lilac/40 p-3">
                <legend className="font-bold">Referral member</legend>
                <p>Simpan voucher baru dahulu. Pilih pemilik aktif untuk mengubahnya menjadi kode khusus pendaftaran. Simpan kembali agar tautan tersedia di Pusat bantuan pemilik saat pendaftaran dibuka.</p>
                {data.pricing.settings.vouchers.map(v => (
                  <label key={v.code} className="block break-words">{v.code} · {v.percent}%
                    <select className={input} name={"ref-" + v.code} defaultValue={v.referrer ?? ""}>
                      <option value="">Voucher biasa</option>
                      {v.referrer && !byId.has(v.referrer) && <option value={v.referrer}>Akun lama · pilih ulang</option>}
                      {tenants.map(t => <option key={t.id} value={t.id}
                        disabled={t.id !== v.referrer && (t.status !== "active" || (!!t.expires_at && Date.parse(t.expires_at)<=Date.now()))}>
                        {t.username}
                      </option>)}
                    </select>
                  </label>
                ))}
              </fieldset>
              <p>
                Harga 0 menonaktifkan tarif umum. Voucher biasa berlaku berulang sampai dihapus. Hapus kode untuk menghentikan promosi. Diskon terbesar
                dipakai. Tagihan terbit tetap memakai harga lama.
              </p>
              <button disabled={run.isPending} className={primary}>
                Simpan tarif harian dan paket
              </button>
            </form>
          </details>
          {!!data.pending && (
            <details>
              <summary className="cursor-pointer font-bold text-accent-violet">
                Lihat tagihan terbuka ({data.pending})
              </summary>
              <div className="mt-2 max-h-60 overflow-auto">
                {data.open.map((i) => {
                  const tenant = byId.get(i.license_id);
                  return (
                    <button
                      key={i.number}
                      type="button"
                      disabled={!tenant}
                      onClick={() => tenant && onOpen(tenant)}
                      className="flex min-h-11 w-full flex-wrap items-center justify-between gap-1 border-t border-pastel-lilac py-2 text-left tabular-nums"
                    >
                      <strong>
                        {invoiceNumber(i.number)} · {tenant?.username} · {formatIDR(Number(i.amount))}
                      </strong>
                      <span className={Date.parse(i.due_at) <= Date.now() ? "text-semantic-down" : ""}>
                        {dateWIB(i.due_at)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </details>
          )}
        </>
      )}
      {run.isSuccess && (
        <p role="status">
          {run.data.created === undefined
            ? "Perubahan tersimpan."
            : run.data.created + " tagihan baru diterbitkan."}
        </p>
      )}
      {(error || run.error) && (
        <p role="alert" className="text-semantic-down">
          {(error || run.error)?.message}
        </p>
      )}
    </section>
  );
}

export function BillingDialog({ row, close }: { row: Tenant; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [copy, setCopy] = useState("");
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const { data, error, isLoading } = useQuery({
    queryKey: ["superadmin-billing", row.id],
    queryFn: () => apiFetch<Details>(endpoint + "?id=" + row.id),
    refetchOnWindowFocus: false,
    gcTime: 0,
  });
  const mutation = useBillingAction();
  const bill = data?.invoices.find((i) => i.status === "open");
  const submit = (action: string, extra = {}) => {
    setCopy("");
    mutation.mutate({ id: row.id, version: data?.version, invoiceId: bill?.id, action, ...extra });
  };
  const busy = mutation.isPending;
  return (
    <dialog
      ref={dialog}
      aria-labelledby="bill-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      className="m-auto max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-lg overflow-y-auto overscroll-contain rounded-card bg-white text-xs text-ink-primary shadow-bento backdrop:bg-ink-primary/40"
    >
      <div className="sticky top-0 z-10 border-b border-pastel-lilac bg-white px-5 py-3">
        <div className="flex items-center justify-between gap-2">
          <h2 id="bill-title" className="break-all text-sm font-bold">
            Tagihan · {row.username}
          </h2>
          <button
            type="button"
            disabled={busy}
            aria-label="Tutup tagihan"
            onClick={close}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-pastel-lilac"
          >
            <X size={18} strokeWidth={1.75} />
          </button>
        </div>
        {isLoading && <p>Memuat…</p>}
        {(error || mutation.error) && (
          <p role="alert" className="font-bold text-semantic-down">
            {(error || mutation.error)?.message}
          </p>
        )}
        {mutation.isSuccess && <p role="status">Perubahan tersimpan.</p>}
      </div>
      {data && (
        <fieldset
          disabled={busy}
          className="min-w-0 space-y-4 p-5 tabular-nums"
          key={data.version + bill?.id}
        >
          <p>
            {data.plan_name || "Langganan"} ·{" "}
            {data.expires_at ? "Akhir lisensi " + dateWIB(data.expires_at) : "Lifetime"}
          </p>
          <details>
            <summary className="cursor-pointer font-bold text-accent-violet">
              Harga harian khusus ·{" "}
              {data.daily_override === null
                ? "Ikut tarif umum"
                : data.daily_override === 0
                  ? "Nonaktif"
                  : formatIDR(data.daily_override)}
            </summary>
            <form
              className="mt-2 space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                const daily = new FormData(e.currentTarget).get("daily");
                submit("override", { daily: daily === "" ? null : Number(daily) });
              }}
            >
              <label>
                Harga khusus per hari (Rp)
                <input
                  type="number"
                  className={input}
                  name="daily"
                  min="0"
                  max="2000000"
                  defaultValue={data.daily_override ?? ""}
                />
              </label>
              <p>Kosongkan untuk tarif umum. Isi 0 untuk menonaktifkan pilihan paket.</p>
              <button className={button}>Simpan harga khusus</button>
            </form>
          </details>
          {bill ? (
            <>
              <div className="space-y-1 rounded-control bg-pastel-lilac/60 p-3">
                <strong>
                  {invoiceNumber(bill.number)} · {bill.plan_name || "Langganan"} · {bill.days} hari
                </strong>
                <p className="text-xl font-bold">{formatIDR(bill.amount)}</p>
                <p>Jatuh tempo {dateWIB(bill.due_at)}</p>
                <button
                  className={button}
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(
                        `Halo ${row.username}, tagihan LumaPOS ${invoiceNumber(bill.number)} senilai ${formatIDR(bill.amount)} untuk ${bill.days} hari jatuh tempo ${dateWIB(bill.due_at)}. Silakan hubungi kami untuk perpanjangan.`,
                      );
                      setCopy("Tersalin.");
                    } catch {
                      setCopy("Gagal menyalin.");
                    }
                  }}
                >
                  Salin pengingat
                </button>{" "}
                <span role="status">{copy}</span>
              </div>
              {bill.pricing_snapshot && (
                <p>
                  {formatIDR(bill.pricing_snapshot.daily)}/hari · Diskon {bill.pricing_snapshot.percent}%{" "}
                  {bill.pricing_snapshot.code}
                </p>
              )}
              {bill.snap_id ? (
                <button
                  type="button"
                  className={button}
                  onClick={() => submit("sync", { snapId: bill.snap_id })}
                >
                  Periksa pembayaran Midtrans
                </button>
              ) : (
                <>
                  <form
                    className="space-y-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      submit("pay", {
                        amount: Number(f.get("amount")),
                        reference: f.get("reference"),
                        verified: f.has("verified"),
                      });
                    }}
                  >
                    <label className="block">
                      Nominal diterima (Rp)
                      <input required name="amount" className={input} type="number" min="1" step="1" />
                    </label>
                    <label className="block">
                      Referensi transaksi unik
                      <input
                        required
                        name="reference"
                        className={input}
                        minLength={3}
                        maxLength={80}
                        autoComplete="off"
                      />
                    </label>
                    <label className="flex items-center gap-2">
                      <input required type="checkbox" name="verified" />
                      Saya sudah memeriksa bukti dan dana masuk.
                    </label>
                    <button className={primary}>Konfirmasi lunas & perpanjang {bill.days} hari</button>
                  </form>
                  <details>
                    <summary className="cursor-pointer font-bold text-semantic-down">
                      Batalkan tagihan
                    </summary>
                    <form
                      className="mt-3 space-y-3"
                      onSubmit={(e) => {
                        e.preventDefault();
                        submit("void", { reason: new FormData(e.currentTarget).get("reason") });
                      }}
                    >
                      <label>
                        Alasan pembatalan
                        <input required name="reason" minLength={3} maxLength={240} className={input} />
                      </label>
                      <button className={button}>Batalkan dan jeda penagihan</button>
                    </form>
                  </details>
                </>
              )}
            </>
          ) : data.status !== "active" || !data.expires_at ? (
            <p>Penagihan tersedia untuk lisensi berjangka yang tidak ditangguhkan.</p>
          ) : (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                submit("configure", {
                  amount: Number(f.get("amount")),
                  days: Number(f.get("days")),
                  enabled: f.has("enabled"),
                });
              }}
            >
              <label className="block">
                Harga per periode (Rp)
                <input
                  required
                  name="amount"
                  type="number"
                  min="1"
                  max="999999999999"
                  step="1"
                  className={input}
                  defaultValue={data.billing_amount ?? ""}
                />
              </label>
              <label className="block">
                Periode (hari)
                <input
                  required
                  name="days"
                  type="number"
                  min="7"
                  max="3650"
                  step="1"
                  className={input}
                  defaultValue={data.billing_days ?? 30}
                />
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" name="enabled" defaultChecked={data.billing_enabled} />
                Aktifkan tagihan berulang
              </label>
              <p>Lisensi diperpanjang setelah dana dikonfirmasi. Sisa masa aktif tetap dihitung.</p>
              <div className="flex flex-wrap gap-2">
                <button className={primary}>Simpan pengaturan</button>
                {data.billing_enabled && (
                  <button
                    type="button"
                    className={button}
                    onClick={() => {
                      if (
                        confirm(
                          `Terbitkan ${formatIDR(Number(data.billing_amount))} untuk ${data.billing_days} hari sesuai pengaturan tersimpan?`,
                        )
                      )
                        submit("issue");
                    }}
                  >
                    Terbitkan sekarang
                  </button>
                )}
              </div>
            </form>
          )}
          {data.invoices.some((i) => i.status !== "open") && (
            <div className="space-y-2">
              <h3 className="font-bold">Riwayat terbaru</h3>
              {data.invoices
                .filter((i) => i.status !== "open")
                .map((i) => (
                  <div key={i.id} className="break-words border-t border-pastel-lilac pt-2">
                    <strong>
                      {invoiceNumber(i.number)} · {formatIDR(i.amount)} ·{" "}
                      {i.status === "paid" ? "Lunas" : "Batal"}
                    </strong>
                    <p>
                      {dateWIB(i.closed_at!)} · {i.payment_ref || i.void_reason}
                    </p>
                    {i.renewed_until && <p>Perpanjangan hingga {dateWIB(i.renewed_until)}</p>}
                  </div>
                ))}
            </div>
          )}
        </fieldset>
      )}
    </dialog>
  );
}
