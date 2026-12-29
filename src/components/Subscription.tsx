"use client";
import { useEffect, useState } from "react";
import { Check, ChevronDown, MailCheck, QrCode, ReceiptText } from "lucide-react";
import { durations, price, type Rates } from "@/lib/platform/pricing";
import { formatIDR } from "@/lib/utils";
import { dateWIB, invoiceNumber } from "@/lib/platform/billing";
import Image from "next/image";

export function Brand() {
  return (
    <span className="inline-flex items-center gap-2 text-xl font-bold tracking-tight text-ink-primary">
      <Image src="/icon.svg" alt="" width={38} height={38} />
      <span>
        Luma<span className="font-medium">POS</span>
      </span>
    </span>
  );
}

type InstallPrompt = Event & { prompt(): Promise<void> };
export function InstallApp() {
  const [prompt, setPrompt] = useState<InstallPrompt>();
  const [hint, setHint] = useState(false);
  const [installed, setInstalled] = useState(false);
  useEffect(() => {
    const available = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallPrompt);
    };
    const done = () => setInstalled(true);
    if (window.matchMedia("(display-mode: standalone)").matches) done();
    window.addEventListener("beforeinstallprompt", available);
    window.addEventListener("appinstalled", done);
    return () => {
      window.removeEventListener("beforeinstallprompt", available);
      window.removeEventListener("appinstalled", done);
    };
  }, []);
  if (installed) return null;
  return (
    <div className="text-center text-sm">
      <button
        type="button"
        className="min-h-11 font-bold text-accent-violet underline"
        onClick={async () => {
          if (!prompt) {
            setHint(!hint);
            return;
          }
          try {
            await prompt.prompt();
          } catch {
            setHint(true);
          } finally {
            setPrompt(undefined);
          }
        }}
      >
        Pasang LumaPOS di perangkat
      </button>
      {hint && (
        <p role="status">
          Di menu Chrome atau Edge, pilih Instal aplikasi atau Tambahkan ke layar utama jika tersedia. Di
          Safari, buka Bagikan lalu Tambah ke Layar Utama. Anda tetap bisa memakai browser.
        </p>
      )}
    </div>
  );
}

type Tariff = Omit<Rates, "vouchers">;
export function Plans({
  rates,
  days,
  onChange,
}: {
  rates: Tariff;
  days: number;
  onChange: (days: number) => void;
}) {
  return (
    <fieldset className="min-w-0 space-y-3 tabular-nums">
      <legend className="mb-1 font-bold">Pilih masa aktif</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {durations.map((n) => {
          const quote = price(rates, n);
          if (!quote) return null;
          const active = n === days;
          return (
            <button
              key={n}
              type="button"
              aria-pressed={active}
              aria-label={n + " hari"}
              aria-describedby={"cost-" + n}
              className={
                "rounded-2xl border p-3 text-left transition-colors focus-visible:outline-offset-2 " +
                (active
                  ? "border-accent-violet bg-pastel-lilac/60 ring-1 ring-accent-violet"
                  : "border-pastel-lavender/70 bg-white hover:border-accent-violet")
              }
              onClick={() => onChange(n)}
            >
              <span className="flex items-center justify-between gap-1 text-xs font-semibold">
                {n} hari
                {active && <Check size={16} strokeWidth={1.75} aria-hidden />}
              </span>
              <strong className="mt-1 block text-base tracking-tight" id={"cost-" + n}>
                {formatIDR(quote.amount)}
              </strong>
            </button>
          );
        })}
      </div>
      {rates.custom !== false && (
        <label className="flex flex-wrap items-center justify-between gap-2 font-medium">
          Durasi bebas ({rates.min}–{rates.max} hari)
          <input
            type="number"
            required
            inputMode="numeric"
            className="h-11 w-24 rounded-xl border border-pastel-lavender bg-white px-3 text-base"
            min={rates.min}
            max={rates.max}
            value={days || ""}
            onChange={(e) => onChange(Number(e.target.value))}
          />
        </label>
      )}
      {!price(rates, days) && <p role="alert">Durasi ini tidak tersedia. Pilih masa aktif lain.</p>}
    </fieldset>
  );
}

export function SignupInfo() {
  const contact = (process.env.NEXT_PUBLIC_ADMIN_WHATSAPP ?? "").replace(/\D/g, "");
  return (
    <aside className="space-y-6 p-4 lg:sticky lg:top-8 lg:row-start-1 lg:self-start lg:p-8">
      <div className="hidden lg:block">
        <div className="mb-6 flex h-16 w-16 items-center justify-center rounded-2xl bg-white shadow-sm">
          <Image src="/icon.svg" width={50} height={50} alt="" />
        </div>
        <h2 className="text-4xl font-bold leading-tight tracking-tight">Satu tempat untuk mengelola toko.</h2>
        <p className="mt-4 text-base leading-relaxed">
          Catat penjualan, pantau stok, dan lihat arus kas dari HP atau komputer.
        </p>
      </div>
      <div className="space-y-4">
        <p className="flex gap-3">
          <MailCheck className="shrink-0" strokeWidth={1.75} />{" "}
          <span>
            <b>Verifikasi pemilik</b>
            <br />
            Jangan berikan kode OTP kepada siapa pun, termasuk admin.
          </span>
        </p>
        <p className="flex gap-3">
          <QrCode className="shrink-0" strokeWidth={1.75} />
          <span>
            <b>Bayar sekali via QRIS Midtrans</b>
            <br />
            Tanpa debit otomatis. Akses aktif setelah pembayaran terverifikasi.
          </span>
        </p>
      </div>
      <section id="bantuan" className="scroll-mt-8 rounded-2xl bg-white/75 px-4 py-2 leading-relaxed">
        {[
          [
            "Kode email belum masuk?",
            "Periksa alamat email dan folder spam. Tunggu hitung mundur selesai lalu kirim ulang kode.",
          ],
          [
            "Sudah bayar, belum aktif?",
            "Gunakan Periksa pembayaran di halaman QRIS. Jangan membayar ulang. Simpan bukti bayar dan hubungi admin jika masih tertunda.",
          ],
          [
            "Privasi data",
            "LumaPOS memakai nama, email, nomor WhatsApp dan data usaha untuk akun serta dukungan. Email dikirim melalui Resend dan pembayaran diproses melalui Midtrans. Hubungi pengelola untuk koreksi data.",
          ],
          [
            "Ketentuan langganan",
            "Periksa durasi dan nominal sebelum membayar. Saat perpanjangan, sisa waktu aktif tetap dihitung. Jika masa aktif habis, durasi baru dimulai saat pembayaran terverifikasi.",
          ],
        ].map(([title, body]) => (
          <details key={title} className="group border-b border-pastel-lavender/50 last:border-none">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-3 font-semibold">
              {title}
              <ChevronDown size={16} className="shrink-0 group-open:rotate-180" strokeWidth={1.75} />
            </summary>
            <p className="pb-3">{body}</p>
          </details>
        ))}
        {contact && (
          <a
            className="block py-3 font-semibold underline"
            href={"https://wa.me/" + contact}
            target="_blank"
            rel="noreferrer"
          >
            Hubungi admin via WhatsApp
          </a>
        )}
      </section>
    </aside>
  );
}

export type PaidBill = {
  number: string;
  amount: string;
  days: number;
  closed_at: string;
  renewed_until: string;
  sandbox?: boolean;
};
export function Receipt({ bill }: { bill: PaidBill }) {
  const number = invoiceNumber(bill.number);
  function printBill() {
    const win = window.open("", "_blank");
    if (!win) {
      window.print();
      return;
    }
    win.opener = null;
    const doc = win.document;
    doc.title = number;
    doc.body.style.cssText =
      "font:16px/1.75 system-ui;color:#1F1D36;max-width:580px;margin:10vh auto;padding:20px";
    text.split("\r\n").forEach((line, index) => {
      const element = doc.createElement(index === 0 ? "h1" : index === 1 ? "h2" : "p");
      if (index === 0) element.style.color = "#7C5CBF";
      if (index === 5)
        element.style.cssText =
          "border-block:1px solid #C8A8E9;padding:12px 0;font-size:20px;font-weight:bold";
      element.textContent = line;
      doc.body.append(element);
    });
    win.focus();
    win.print();
  }
  const text = [
    "LumaPOS",
    bill.sandbox ? "SIMULASI SANDBOX • Tanpa dana riil" : "Bukti pembayaran langganan",
    number,
    "Lunas " + dateWIB(bill.closed_at),
    "Durasi " + bill.days + " hari",
    "Total " + formatIDR(Number(bill.amount)),
    "Aktif hingga " + dateWIB(bill.renewed_until),
  ].join("\r\n");
  return (
    <div className="flex flex-wrap items-center gap-x-5">
      <a
        className="inline-flex min-h-11 items-center gap-2 font-bold text-accent-violet underline"
        download={number + ".txt"}
        href={"data:text/plain;charset=utf-8," + encodeURIComponent(text)}
      >
        <ReceiptText size={18} strokeWidth={1.75} />{" "}
        {bill.sandbox ? "Unduh bukti simulasi" : "Unduh bukti bayar"}
      </a>
      <button className="min-h-11 font-bold underline" type="button" onClick={printBill}>
        Cetak / PDF
      </button>
    </div>
  );
}
