"use client";
import QrPayment from "@/components/QrPayment";
import { useEffect, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { CalendarDays, ReceiptText } from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import { Plans, PlanSummary, Brand, Receipt, type PaidBill } from "@/components/Subscription";
import { defaultDays, type Plan } from "@/lib/platform/pricing";
import { dateWIB, invoiceNumber } from "@/lib/platform/billing";
import { DAY } from "@/lib/platform/licenses";
import { formatIDR } from "@/lib/utils";

type Bill = {
  id: string;
  number: string;
  amount: number;
  days: number;
  processing: boolean;
  url: string | null;
  image: string | null;
  until: string | null;
};
type Details = {
  version: string;
  plans: Plan[];
  expires: string | null;
  plan: string | null;
  bill: Bill | null;
  mode: string | null;
  restricted: boolean;
  history: PaidBill[];
};
const path = "/api/renew";
const btn =
  "inline-flex min-h-11 items-center justify-center rounded-control bg-pastel-lilac px-4 text-sm font-bold text-accent-violet disabled:opacity-50";
const primary =
  "min-h-12 w-full rounded-control bg-accent-violet px-4 text-sm font-bold text-white disabled:opacity-50";
const field = "mt-1 block h-12 w-full rounded-control border border-pastel-lavender bg-white px-3 text-base";
const contact = (process.env.NEXT_PUBLIC_ADMIN_WHATSAPP ?? "").replace(/\D/g, "");
const post = (body: object) =>
  apiFetch<{ url?: string; state?: string; amount?: number }>(path, {
    method: "POST",
    body: JSON.stringify(body),
  });

export default function Renew() {
  const { data, error, refetch } = useQuery({
    queryKey: ["renewal"],
    queryFn: () => apiFetch<Details>(path),
    gcTime: 0,
    staleTime: 0,
    refetchInterval: (q) => (q.state.data?.bill?.processing ? 5000 : q.state.data?.bill ? 30000 : false),
  });
  const processing = data?.bill?.processing;
  useEffect(() => {
    if (!processing) return;
    const refresh = () => {
      if (!document.hidden)
        void post({ action: "sync" })
          .then(() => refetch())
          .catch(() => {});
    };
    refresh();
    const timer = setInterval(refresh, 30000);
    return () => clearInterval(timer);
  }, [processing, refetch]);
  const [selected, choose] = useState<number | null>(null);
  const [code, setCode] = useState("");
  const [promo, setPromo] = useState<{ amount: number; key: string } | null>(null);
  const [editing, edit] = useState(false);
  const [notice, setNotice] = useState("");
  const bill = data?.bill;
  const plans = data?.plans;
  const days = selected ?? defaultDays(plans);
  const key = JSON.stringify([days, code, data?.version]);
  const plan = plans?.find((p) => p.days === days);
  const quote = plan && promo?.key === key ? promo : plan;
  const active = data?.expires && Date.parse(data.expires) > Date.now();
  const action = useMutation({
    mutationFn: post,
    onSuccess: async (result, body: Record<string, unknown>) => {
      if (result.url) {
        window.location.assign(result.url);
        return;
      }
      if (body.action === "quote") {
        if (result.amount === undefined) {
          setNotice("Harga belum tersedia. Silakan coba kembali.");
          return;
        }
        setPromo({ key, amount: result.amount });
        setNotice("Voucher berlaku. Diskon terbesar digunakan.");
        return;
      }
      edit(false);
      setCode("");
      setPromo(null);
      const current = await refetch();
      setNotice(
        body.action === "create"
          ? "Tagihan siap dibayar."
          : result.state === "paid"
            ? "Pembayaran berhasil. Masa aktif sudah diperpanjang."
            : result.state === "review"
              ? "Hubungi admin untuk memeriksa pembayaran."
              : current.data?.bill
                ? "Periksa status tagihan di bawah."
                : "Riwayat sudah diperbarui.",
      );
    },
    onError: () => {
      void refetch();
    },
  });
  const send = (kind: string, extra: object = {}) => {
    setNotice("");
    action.mutate({ action: kind, version: data?.version, previous: bill?.id ?? null, ...extra });
  };
  const busy = action.isPending;
  return (
    <main className="mx-auto min-h-screen max-w-2xl space-y-4 px-4 py-6 text-sm tabular-nums text-ink-primary sm:py-10">
      <header className="flex items-center justify-between gap-2">
        <Brand />
        {data && !data.restricted && active ? (
          <a className={btn} href="/owner">
            Dasbor
          </a>
        ) : (
          <button
            className={btn}
            onClick={async () => {
              await apiFetch("/api/auth/logout", { method: "POST" });
              window.location.assign("/login");
            }}
          >
            Keluar
          </button>
        )}
      </header>
      <h1 className="text-2xl font-bold">Perpanjang langganan</h1>
      {error && <p role="alert">{error.message}</p>}
      {!data && !error && <p>Memuat langganan…</p>}
      {data && plans && (
        <>
          <div className="rounded-card bg-pastel-lilac p-4">
            <p className="font-bold">{data.plan || "Lisensi LumaPOS"}</p>
            <p>
              {data.expires
                ? (active ? "Aktif hingga " : "Berakhir pada ") + dateWIB(data.expires)
                : "Lifetime"}
            </p>
            {data.restricted && active && (
              <button
                className={primary + " mt-3"}
                onClick={async () => {
                  await apiFetch("/api/auth/logout", { method: "POST" });
                  window.location.assign("/login");
                }}
              >
                Masuk kembali ke akun aktif
              </button>
            )}
          </div>
          {data.mode === "sandbox" && (
            <p className="rounded-control bg-semantic-warnBg p-3 font-semibold text-semantic-warn">
              Mode uji Sandbox · Jangan transfer uang asli.
            </p>
          )}
          {bill && (
            <section className="bento-card space-y-3 p-5">
              <h2 className="flex items-center gap-2 font-bold">
                <ReceiptText size={18} strokeWidth={1.75} />
                Tagihan {invoiceNumber(bill.number)} · {bill.days} hari
              </h2>
              <p className="text-2xl font-bold">{formatIDR(bill.amount)}</p>
              {bill.processing ? (
                <>
                  {bill.image && <QrPayment image={bill.image} until={bill.until} />}
                  {bill.url && (
                    <a className={primary + " flex items-center justify-center"} href={bill.url}>
                      Lanjutkan pembayaran
                    </a>
                  )}
                  <p>Sudah membayar? Periksa status sebelum melakukan pembayaran lain.</p>
                  <button disabled={busy} className={btn} onClick={() => send("sync")}>
                    Periksa status pembayaran
                  </button>
                </>
              ) : (
                <>
                  {data.mode && (
                    <button
                      disabled={busy}
                      className={primary}
                      onClick={() => send("snap", { amount: bill.amount })}
                    >
                      Bayar dengan QRIS
                    </button>
                  )}
                  {!data.mode && <p>Pembayaran QRIS belum tersedia. Hubungi Admin LumaPOS.</p>}
                  {plans.length > 0 && (
                    <button className={btn} disabled={busy} onClick={() => edit(!editing)}>
                      {editing ? "Pertahankan tagihan" : "Ubah paket"}
                    </button>
                  )}
                </>
              )}
            </section>
          )}
          {data.expires && plans.length > 0 && (!bill || (editing && !bill.processing)) && (
            <fieldset className="bento-card min-w-0 space-y-4 p-5" disabled={busy}>
              <h2 className="flex items-center gap-2 font-bold">
                <CalendarDays size={18} strokeWidth={1.75} />
                Paket langganan
              </h2>
              <Plans
                plans={plans}
                days={days}
                onChange={(n) => {
                  choose(n);
                  setNotice("");
                  setPromo(null);
                }}
              />
              <div className="flex items-end gap-2">
                <label className="min-w-0 flex-1">
                  Voucher (opsional)
                  <input
                    className={field}
                    maxLength={24}
                    value={code}
                    onChange={(e) => {
                      setCode(e.target.value.toUpperCase().trim());
                      setNotice("");
                      setPromo(null);
                    }}
                  />
                </label>
                <button
                  disabled={!quote || !code}
                  className={btn}
                  onClick={() => send("quote", { days, code })}
                >
                  Terapkan
                </button>
              </div>
              {quote ? (
                <div className="space-y-1 border-t border-pastel-lilac pt-3">
                  {plan && <PlanSummary plan={plan} amount={quote.amount} />}
                  <p className="text-2xl font-bold">Total {formatIDR(quote.amount)}</p>
                  <p>
                    Estimasi aktif hingga{" "}
                    {dateWIB(Math.max(Date.now(), Date.parse(data.expires)) + days * DAY)}
                  </p>
                </div>
              ) : (
                <p>Pilih paket yang tersedia.</p>
              )}
              {bill && <p>Tagihan sebelumnya akan dibatalkan. Jangan ganti jika sudah transfer.</p>}
              <button
                className={primary}
                disabled={!quote || !!(code && promo?.key !== key)}
                onClick={() => send("create", { days, code, amount: quote?.amount, replace: !!bill })}
              >
                {bill ? "Ganti tagihan" : "Buat tagihan"}
              </button>
            </fieldset>
          )}
          {data.expires && !bill && !plans.length && <p>Hubungi admin untuk penerbitan tagihan.</p>}
          {action.error && (
            <p role="alert" className="text-semantic-down">
              {action.error.message}
            </p>
          )}
          {notice && (
            <p role="status" className="font-semibold">
              {notice}
            </p>
          )}
          {contact && (
            <a href={"https://wa.me/" + contact} target="_blank" rel="noreferrer" className={btn}>
              Hubungi admin
            </a>
          )}
          {data.history.length > 0 && (
            <section className="bento-card space-y-3 p-5">
              <h2 className="font-bold">Riwayat pembayaran</h2>
              {data.history.map((i) => (
                <div key={i.number}>
                  <strong>
                    {invoiceNumber(i.number)} · {formatIDR(Number(i.amount))} · {i.days} hari
                  </strong>
                  <p>Lunas {dateWIB(i.closed_at)}</p>
                  <Receipt bill={i} />
                </div>
              ))}
            </section>
          )}
        </>
      )}
    </main>
  );
}
