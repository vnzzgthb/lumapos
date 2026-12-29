"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, Store } from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import { price, type Rates } from "@/lib/platform/pricing";
import { formatIDR } from "@/lib/utils";
import QrPayment from "@/components/QrPayment";

type View = {
  open: boolean;
  registered?: boolean;
  email?: string;
  pending?: { email: string; retryAfter: number };
  closed?: boolean;
  mode: string;
  rates?: Omit<Rates, "vouchers">;
  revision: number;
  order?: { image: string | null; until: string | null; amount: number; days: string; state: string };
};
const input =
  "mt-1 block w-full h-12 rounded-control border border-pastel-lavender bg-white px-3 font-normal text-base";
const button =
  "w-full min-h-12 rounded-control bg-accent-violet px-4 font-bold text-white disabled:opacity-50";
const minor = "min-h-11 px-2 font-bold text-accent-violet disabled:opacity-50";
const path = "/api/signup";
const post = (action: string, fields: object = {}) =>
  apiFetch<{ percent: number }>(path, { method: "POST", body: JSON.stringify({ action, ...fields }) });

export default function Signup() {
  const client = useQueryClient();
  const {
    data: v,
    dataUpdatedAt,
    error,
    refetch,
  } = useQuery({
    queryKey: ["signup"],
    queryFn: ({ signal }) => apiFetch<View>(path, { signal, cache: "no-store" }),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: (q) =>
      ["creating", "pending"].includes(q.state.data?.order?.state ?? "") ? 5000 : false,
  });
  const [address, setAddress] = useState("");
  const requested = v?.pending;
  const [days, setDays] = useState<number | null>(null);
  const [code, setCode] = useState("");
  const [promo, setPromo] = useState<{ key: string; percent: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [retry, setRetry] = useState(0);
  const order = v?.order;
  const waiting = order?.state === "pending" || order?.state === "creating";
  useEffect(() => {
    if (!waiting) return;
    const id = setInterval(() => {
      if (!document.hidden)
        void post("sync")
          .then(() => refetch())
          .catch(() => {});
    }, 30000);
    return () => clearInterval(id);
  }, [waiting, refetch]);
  useEffect(() => {
    if (!requested) return;
    const until = dataUpdatedAt + requested.retryAfter * 1000;
    const tick = () => {
      const left = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      setRetry(left);
      if (left === 0) clearInterval(id);
    };
    const id = setInterval(tick, 1000);
    tick();
    return () => clearInterval(id);
  }, [requested, dataUpdatedAt]);
  const rates = v?.rates;
  const duration = days ?? (rates ? Math.max(rates.min, Math.min(30, rates.max)) : 30);
  const details = { days: duration, code, revision: v?.revision };
  const key = JSON.stringify(details);
  const quote = rates ? price(rates, duration, promo?.key === key ? promo.percent : 0) : null;
  const done = order?.state === "paid" || v?.registered;
  const stage = done ? 3 : order ? 2 : v?.email ? 1 : 0;
  const login = (
    <Link href="/login?owner=1" className="block py-3 font-bold text-accent-violet">
      Masuk sebagai Admin Utama
    </Link>
  );
  async function run(action: string, fields: object = {}) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      if (action === "send") {
        const { pending } = await apiFetch<{ pending?: View["pending"] }>(path, {
          method: "POST",
          body: JSON.stringify({ action: "prepare", ...fields }),
        });
        if (!pending) {
          await refetch();
          return;
        }
        await client.cancelQueries({ queryKey: ["signup"] });
        client.setQueryData<View>(["signup"], (old) => old && { ...old, pending });
        await post("deliver", { email: pending.email });
        return;
      }
      const res = await post(action, fields);
      if (action === "quote") {
        setPromo({ key, percent: res.percent });
      } else {
        if (action === "reset") {
          setAddress("");
          setCode("");
          setPromo(null);
          setDays(null);
          setRetry(0);
        }
        await refetch();
      }
    } catch (e) {
      setMessage((e as Error).message);
      if (["send", "verify", "create", "sync"].includes(action)) await refetch();
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="mx-auto min-h-screen max-w-lg space-y-5 px-4 py-7 text-sm tabular-nums sm:py-12">
      <header className="flex items-center gap-2 text-lg font-bold text-accent-violet">
        <Store strokeWidth={1.75} />
        LumaPOS
      </header>
      <section className="bento-card space-y-5 p-5 sm:p-7">
        <ol className="flex gap-2 text-xs font-bold">
          {["Email", "Usaha", "QRIS", "Aktif"].map((label, i) => (
            <li
              key={label}
              aria-current={i === stage ? "step" : undefined}
              className={
                "flex-1 border-t-4 pt-2 " +
                (i <= stage
                  ? "border-accent-violet text-accent-violet"
                  : "border-pastel-lavender text-ink-secondary")
              }
            >
              {label}
            </li>
          ))}
        </ol>
        {v?.mode === "sandbox" && (
          <p className="rounded-control bg-pastel-lilac p-3 font-semibold">
            Mode uji Sandbox. Gunakan simulator Midtrans saja.
          </p>
        )}
        {error && !v ? (
          <button className={minor} onClick={() => refetch()}>
            Gagal memuat. Coba lagi
          </button>
        ) : !v ? (
          <p>Memuat pendaftaran…</p>
        ) : done ? (
          <div className="space-y-2 text-center">
            <CircleCheck className="mx-auto text-accent-violet" size={44} strokeWidth={1.75} />
            <h1 className="text-xl font-bold">
              {v.registered ? "Email sudah terdaftar" : "Pembayaran berhasil"}
            </h1>
            <p>
              {v.registered
                ? "Gunakan akun Anda untuk masuk."
                : "Toko Anda siap digunakan. Masuk dengan email dan kata sandi yang tadi Anda buat."}
            </p>
            {login}
          </div>
        ) : order ? (
          <div className="space-y-4 text-center">
            <h1 className="text-xl font-bold">Langganan {order.days} hari</h1>
            <p className="text-3xl font-bold">{formatIDR(order.amount)}</p>
            {order.state === "review" ? (
              <p>Pembayaran perlu diperiksa admin. Jangan membayar lagi.</p>
            ) : (
              <>
                {order.image ? (
                  <QrPayment image={order.image} until={order.until} />
                ) : (
                  <p>Menunggu kode dari Midtrans…</p>
                )}
                <p>Status diperbarui otomatis. Jika sudah membayar, jangan bayar lagi.</p>
                <button className={button} disabled={busy} onClick={() => run("sync")}>
                  Periksa pembayaran
                </button>
              </>
            )}
          </div>
        ) : !v.open ? (
          <>
            <h1 className="text-xl font-bold">Pendaftaran belum dibuka</h1>
            {login}
          </>
        ) : !v.email ? (
          <form
            key={requested ? "otp" : "email"}
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void (requested
                ? run("verify", { otp: new FormData(e.currentTarget).get("otp") })
                : run("send", { email: address }));
            }}
          >
            <h1 className="text-2xl font-bold">{requested ? "Verifikasi email" : "Daftar usaha baru"}</h1>
            {requested ? (
              <>
                <p className="break-words">
                  Masukkan 6 digit kode dari email {requested.email}. Kode berlaku 10 menit.
                </p>
                <label className="block font-semibold">
                  Kode verifikasi
                  <input
                    required
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    className={input}
                    name="otp"
                  />
                </label>
              </>
            ) : (
              <>
                <p>Tarif {formatIDR(rates!.daily)} per hari. Pilih durasi sendiri dan bayar dengan QRIS.</p>
                <label className="block font-semibold">
                  Email pemilik
                  <input
                    type="email"
                    disabled={busy}
                    required
                    autoComplete="email"
                    maxLength={160}
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    className={input}
                  />
                </label>
              </>
            )}
            <button disabled={busy} className={button}>
              {busy ? "Memproses…" : requested ? "Verifikasi email" : "Kirim kode verifikasi"}
            </button>
            {requested && (
              <div className="flex justify-between">
                <button type="button" className={minor} disabled={busy} onClick={() => run("reset")}>
                  Ganti email
                </button>
                <button
                  type="button"
                  className={minor}
                  disabled={busy || retry > 0}
                  onClick={() => run("send", { email: requested.email })}
                >
                  Kirim ulang {retry > 0 && `(${retry})`}
                </button>
              </div>
            )}
            {login}
          </form>
        ) : (
          rates && (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                const fields = Object.fromEntries(new FormData(e.currentTarget));
                if (fields.password !== fields.repeat) {
                  setMessage("Kata sandi belum sama.");
                  return;
                }
                void run("create", {
                  ...details,
                  name: fields.name,
                  shop: fields.shop,
                  phone: fields.phone,
                  password: fields.password,
                  amount: quote?.amount,
                });
              }}
            >
              <h1 className="text-2xl font-bold">Siapkan toko Anda</h1>
              <p className="break-words">{v.email} · Terverifikasi</p>
              {v.closed && (
                <p className="rounded-control bg-pastel-lilac p-3">
                  QRIS sebelumnya sudah ditutup. Lengkapi data untuk membuat QRIS baru.
                </p>
              )}
              <fieldset className="space-y-3" disabled={busy}>
                {(
                  [
                    ["name", "Nama lengkap", "text", "name"],
                    ["shop", "Nama usaha", "text", "organization"],
                    ["phone", "Nomor WhatsApp", "tel", "tel"],
                    ["password", "Kata sandi", "password", "new-password"],
                    ["repeat", "Ulangi kata sandi", "password", "new-password"],
                  ] as const
                ).map(([name, label, type, auto]) => (
                  <label key={name} className="block font-semibold">
                    {label}
                    <input
                      className={input}
                      name={name}
                      required
                      type={type}
                      autoComplete={auto}
                      minLength={type === "password" ? 8 : 2}
                      maxLength={type === "password" ? 72 : 120}
                      pattern={type === "tel" ? "[+]?[0-9]{8,16}" : undefined}
                      placeholder={name === "password" ? "Minimal 8 karakter" : undefined}
                    />
                  </label>
                ))}
                <div className="rounded-control bg-pastel-lilac/50 p-3 space-y-3">
                  <label className="block font-semibold">
                    Durasi ({rates.min}–{rates.max} hari)
                    <input
                      className={input}
                      type="number"
                      required
                      min={rates.min}
                      max={rates.max}
                      value={duration || ""}
                      onChange={(e) => setDays(Number(e.target.value))}
                    />
                  </label>
                  <div className="flex gap-2 items-end">
                    <label className="min-w-0 flex-1 font-semibold">
                      Voucher (opsional)
                      <input
                        className={input}
                        maxLength={24}
                        value={code}
                        onChange={(e) => setCode(e.target.value)}
                      />
                    </label>
                    <button
                      className={minor}
                      type="button"
                      disabled={!code.trim() || !quote}
                      onClick={() => run("quote", details)}
                    >
                      Terapkan
                    </button>
                  </div>
                  {quote && (
                    <>
                      <p>
                        {formatIDR(quote.daily)} × {duration} hari · Diskon {quote.percent}%
                      </p>
                      <p className="flex flex-wrap justify-between gap-1 text-lg font-bold">
                        Total <span>{formatIDR(quote.amount)}</span>
                      </p>
                    </>
                  )}
                  {code.trim() && (
                    <p>
                      {promo?.key === key
                        ? "Voucher berlaku. Diskon terbesar digunakan."
                        : "Terapkan atau hapus kode voucher."}
                    </p>
                  )}
                </div>
                <button disabled={!quote || Boolean(code.trim() && promo?.key !== key)} className={button}>
                  {busy ? "Memproses…" : "Buat QRIS pembayaran"}
                </button>
              </fieldset>
            </form>
          )
        )}
        {message && (
          <p role="alert" className="rounded-control bg-pastel-lilac p-3 font-semibold">
            {message}
          </p>
        )}
        {(v?.email || v?.registered) && (
          <button className={minor} disabled={busy} onClick={() => run("reset")}>
            Gunakan email lain
          </button>
        )}
      </section>
    </main>
  );
}
