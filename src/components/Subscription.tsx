"use client";
import { useEffect, useState } from "react";
import { Check, ChevronDown, MailCheck, QrCode, ReceiptText } from "lucide-react";
import Decimal from "decimal.js";
import { storefrontNames, type Plan } from "@/lib/platform/pricing";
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

export function PlanSummary({ plan, amount }: { plan: Plan; amount: number }) {
  return (
    <p>
      Paket {plan.days} hari
      {amount < plan.amount && ` · Hemat ${formatIDR(new Decimal(plan.amount).minus(amount).toNumber())}`}
    </p>
  );
}

export function Plans({
  plans,
  days,
  onChange,
}: {
  plans: Plan[];
  days: number;
  onChange: (days: number) => void;
}) {
  return (
    <fieldset className="min-w-0 space-y-3 tabular-nums">
      <legend className="mb-1 font-bold">Pilih paket</legend>
      <div className="grid gap-2 sm:grid-cols-[repeat(auto-fit,minmax(7rem,1fr))]">
        {plans.map(({ days: n, amount }) => {
          const active = n === days;
          return (
            <button
              key={n}
              type="button"
              aria-pressed={active}
              aria-label={n + " hari"}
              aria-describedby={"cost-" + n}
              className={
                "flex min-w-0 flex-wrap items-center justify-between gap-1 rounded-2xl border p-3 text-left transition-colors focus-visible:outline-offset-2 sm:block " +
                (active
                  ? "border-accent-violet bg-pastel-lilac/60 ring-1 ring-accent-violet"
                  : "border-pastel-lavender/70 bg-white hover:border-accent-violet")
              }
              onClick={() => onChange(n)}
            >
              <span className="flex items-center justify-between gap-1 text-xs font-semibold">
                <span>{storefrontNames[n]} · {n} hari</span>
                {active && <Check size={16} strokeWidth={1.75} aria-hidden />}
              </span>
              <strong className="block text-base tracking-tight [overflow-wrap:anywhere] sm:mt-1" id={"cost-" + n}>
                {formatIDR(amount)}
              </strong>
            </button>
          );
        })}
      </div>
      {!plans.some((plan) => plan.days === days) && <p role="alert">Pilih paket yang tersedia.</p>}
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
            <b>Bayar dengan QRIS</b>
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
            "LumaPOS memakai nama, email, nomor WhatsApp dan data usaha untuk akun serta dukungan. Penyedia email mengirim kode verifikasi dan pemberitahuan akun. Penyedia pembayaran memproses transaksi QRIS. Hubungi pengelola untuk koreksi data.",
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
  const [blocked, setBlocked] = useState(false);
  function printBill() {
    const win = window.open("", "_blank");
    if (!win) {
      setBlocked(true);
      return;
    }
    setBlocked(false);
    win.opener = null;
    const doc = win.document;
    doc.title = number;
    doc.body.style.cssText =
      "font:16px/1.75 system-ui;color:#1F1D36;max-width:580px;margin:10vh auto;padding:20px";
    const head = doc.createElement("header");
    head.style.cssText = "border-bottom:3px solid #7C5CBF;display:flex;align-items:center;gap:12px";
    const logo = doc.createElement("img");
    logo.src = new URL("/icon.svg", window.location.origin).href;
    logo.width = logo.height = 40;
    head.append(logo);
    doc.body.append(head);
    text.split("\r\n").forEach((line, index) => {
      const element = doc.createElement(index === 0 ? "h1" : index === 1 ? "h2" : "p");
      if (index === 0) element.style.color = "#7C5CBF";
      if (index === 5)
        element.style.cssText =
          "border-block:1px solid #C8A8E9;padding:12px 0;font-size:20px;font-weight:bold";
      element.textContent = line;
      if (index === 2) element.style.cssText = "font:600 18px monospace;letter-spacing:1px";
      if (index === 1 && bill.sandbox) element.style.color = "#5B6AD0";
      (index === 0 ? head : doc.body).append(element);
    });
    win.focus();
    void logo.decode().catch(() => {}).then(() => { if (!win.closed) win.print(); });
  }
  const text = [
    "LumaPOS",
    bill.sandbox ? "SIMULASI SANDBOX • Tanpa dana riil" : "Bukti pembayaran langganan",
    number,
    "Lunas " + dateWIB(bill.closed_at),
    "Durasi " + bill.days + " hari",
    "Total " + formatIDR(Number(bill.amount)),
    "Aktif hingga " + dateWIB(bill.renewed_until),
    "Simpan nomor ini untuk bantuan terkait langganan LumaPOS.",
  ].join("\r\n");
  return (
    <div className="flex flex-wrap items-center gap-x-5">
      {blocked && <p role="alert" className="w-full">Izinkan jendela cetak atau unduh bukti di bawah.</p>}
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

export function PaymentHistory({ history }: { history: PaidBill[] }) {
  return <ul className="divide-y divide-pastel-lilac text-sm tabular-nums">
    {history.map(i => <li key={i.number} className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>{invoiceNumber(i.number)} · {i.days} hari</strong>
        <strong>{formatIDR(Number(i.amount))}</strong>
      </div>
      <p className="mt-2 text-xs font-semibold">{i.sandbox ? "Simulasi · Tanpa dana riil" : "Lunas"} · {dateWIB(i.closed_at)}</p>
      <p className="mt-1 text-xs text-ink-secondary">Aktif hingga {dateWIB(i.renewed_until)}</p>
      <Receipt bill={i}/>
    </li>)}
  </ul>;
}
