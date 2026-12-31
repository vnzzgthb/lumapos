"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck } from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import { Brand, Plans, PlanSummary, SignupInfo, Receipt, type PaidBill } from "@/components/Subscription";
import { defaultDays, storefrontPlans, type Plan } from "@/lib/platform/pricing";
import { formatIDR } from "@/lib/utils";
import QrPayment from "@/components/QrPayment";

type View = {
  open: boolean;
  registered?: boolean;
  email?: string;
  pending?: { email: string; retryAfter: number };
  closed?: boolean;
  mode: string;
  plans?: Plan[];
  revision: number;
  order?: {
    receipt?: PaidBill;
    image: string | null;
    until: string | null;
    amount: number;
    days: string;
    state: string;
  };
};
const input =
  "mt-1 block w-full h-12 rounded-control border border-pastel-lavender bg-white px-3 font-normal text-base";
const button =
  "w-full min-h-12 rounded-control bg-accent-violet px-4 font-bold text-white disabled:opacity-50";
const minor = "min-h-11 px-2 font-bold text-accent-violet disabled:opacity-50";
const path = "/api/signup";
const post = (action: string, fields: object = {}) =>
  apiFetch<{ amount: number }>(path, { method: "POST", body: JSON.stringify({ action, ...fields }) });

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
  useEffect(() => {
    const ref = new URLSearchParams(window.location.search).get("ref")?.toUpperCase();
    if (ref && /^[A-Z0-9_-]{3,24}$/.test(ref)) setCode(ref);
  }, []);
  const [promo, setPromo] = useState<{ key: string; amount: number } | null>(null);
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
  const plans = useMemo(() => v?.plans && storefrontPlans(v.plans), [v?.plans]);
  const duration = days ?? defaultDays(plans);
  function selectDays(n: number) {
    setDays(n);
    setPromo(null);
    setMessage("");
  }
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      const selected = Number(url.searchParams.get("paket"));
      if (plans?.length && url.searchParams.has("paket")) {
        url.searchParams.delete("paket");
        window.history.replaceState(window.history.state, "", url);
        if (!v?.pending && !v?.email && !v?.order && plans.some(p => p.days === selected)) {
          setDays(selected);
          sessionStorage.setItem("signup-duration", String(selected));
          return;
        }
      }
      const saved = Number(sessionStorage.getItem("signup-duration"));
      if (plans?.some((p) => p.days === saved)) setDays((old) => old ?? saved);
    } catch {
      /* storage unavailable */
    }
  }, [plans, v?.pending, v?.email, v?.order]);
  const details = { days: duration, code, revision: v?.revision };
  const key = JSON.stringify(details);
  const plan = plans?.find((p) => p.days === duration);
  const quote = plan && promo?.key === key ? promo : plan;
  const done = order?.state === "paid" || v?.registered;
  const stage = done ? 3 : order ? 2 : v?.email ? 1 : 0;
  useEffect(() => {
    window.scrollTo({top:0,behavior:"instant"});
  }, [stage,requested?.email]);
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
        try {
          sessionStorage.setItem("signup-duration", String(duration));
        } catch {
          /* optional */
        }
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
        setPromo({ key, amount: res.amount });
      } else {
        if (action === "reset") {
          setAddress("");
          setCode("");
          setPromo(null);
          try {
            sessionStorage.removeItem("signup-duration");
          } catch {
            /* optional */
          }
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
    <main className="mx-auto min-h-screen max-w-6xl px-3 py-4 text-sm leading-relaxed tabular-nums sm:px-6 sm:py-8">
      <header className="mb-5 flex items-center justify-between gap-2 px-1 sm:mb-8">
        <Link prefetch={false} href="/" aria-label="Beranda LumaPOS"><Brand /></Link>
        <a href="#bantuan" className="rounded-full border border-white bg-white/70 px-4 py-3 font-semibold">
          Pusat bantuan
        </a>
      </header>
      <div className="grid items-start gap-3 rounded-[28px] border border-white/90 bg-white/40 p-1.5 shadow-bento sm:p-3 lg:grid-cols-[.78fr_1.22fr]">
        <section className="min-w-0 space-y-5 rounded-[22px] bg-white p-4 shadow-sm sm:p-8 lg:col-start-2">
          <ol aria-label="Progres pendaftaran" className="flex gap-2 text-xs font-bold">
            {[requested ? "OTP" : "Daftar", "Usaha", "QRIS", "Aktif"].map((label, i) => (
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
              Mode uji Sandbox. Gunakan simulator QRIS tanpa uang asli.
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
                  : "Masuk dengan email dan kata sandi yang tadi Anda buat. Di Beranda, ikuti panduan untuk menambah produk dan membuka shift pertama."}
              </p>
              {order?.receipt && <Receipt bill={order.receipt} />}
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
                    <p>Menyiapkan QRIS…</p>
                  )}
                  <p>Status diperbarui otomatis. Jika sudah membayar, jangan bayar lagi.</p>
                  <button className={button} disabled={busy} onClick={() => run("sync")}>
                    Periksa pembayaran
                  </button>
                </>
              )}
            </div>
          ) : !v.open || !plans?.length ? (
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
                    Masukkan kode 6 digit yang dikirim ke <strong>{requested.email}</strong>.
                  </p>
                  <label className="block font-semibold">
                    Kode verifikasi
                    <input
                      required
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      pattern="[0-9]{6}"
                      maxLength={6}
                      className={input + " text-center text-xl font-semibold tracking-[0.35em] tabular-nums"}
                      aria-describedby="otp-hint"
                      name="otp"
                    />
                  </label>
                  <p id="otp-hint" className="text-sm text-ink-secondary">
                    Kode berlaku 10 menit. Gunakan kode terbaru dan jangan bagikan kepada siapa pun.
                  </p>
                </>
              ) : (
                <>
                  <p className="text-ink-secondary">
                    Semua paket mencakup kasir, stok, dan laporan.
                  </p>
                  <Plans plans={plans} days={duration} onChange={selectDays} />
                  {quote && (
                    <p
                      aria-live="polite"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-pastel-lilac/70 p-3"
                    >
                      Total untuk {duration} hari{" "}
                      <strong className="text-lg">{formatIDR(quote.amount)}</strong>
                    </p>
                  )}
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
              {!requested && <p className="text-xs leading-relaxed">Sebelum mendaftar, baca <a className="font-semibold underline" href="/ketentuan" target="_blank" rel="noopener noreferrer">ketentuan layanan</a> dan <a className="font-semibold underline" href="/privasi" target="_blank" rel="noopener noreferrer">kebijakan privasi</a>.</p>}
              <button disabled={busy || (!requested && !quote)} className={button}>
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
            plans && (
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
                      ["phone", "Nomor ponsel", "tel", "tel"],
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
                    <Plans plans={plans} days={duration} onChange={selectDays} />
                    <div className="flex gap-2 items-end">
                      <label className="min-w-0 flex-1 font-semibold">
                        Voucher atau referral (opsional)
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
                        {plan && <PlanSummary plan={plan} amount={quote.amount} />}
                        <p className="flex flex-wrap justify-between gap-1 text-lg font-bold">
                          Total <span>{formatIDR(quote.amount)}</span>
                        </p>
                      </>
                    )}
                    {code.trim() && (
                      <p>
                        {promo?.key === key
                          ? "Voucher berlaku. Diskon terbesar digunakan."
                          : "Pilih Terapkan untuk memeriksa diskon atau hapus kode."}
                      </p>
                    )}
                  </div>
                  <p className="text-xs text-ink-secondary">
                    Dengan melanjutkan Anda menyetujui{" "}
                    <a href="#bantuan" className="underline">
                      ketentuan langganan dan privasi data
                    </a>
                    . Pastikan nominal benar sebelum membayar.
                  </p>
                  <button disabled={!quote || Boolean(code.trim() && promo?.key !== key)} className={button}>
                    {busy ? "Memproses…" : "Bayar dengan QRIS"}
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
        <SignupInfo />
      </div>
    </main>
  );
}
