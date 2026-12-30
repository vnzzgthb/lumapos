import Image from "next/image";
import styles from "./landing.module.css";
import { StorefrontPreview } from "@/components/StorefrontPreview";
import {
  ArrowRight,
  Boxes,
  ChartNoAxesCombined,
  Store,
  QrCode,
  WifiOff,
  Users,
  Play,
  ScanBarcode,
} from "lucide-react";
import RegisterPractice from "@/components/RegisterPractice";
import { formatIDR } from "@/lib/utils";
import { platformQuery } from "@/lib/db/pool";
import { registrationReady } from "@/lib/platform/mail";
import { catalog, type Rates } from "@/lib/platform/pricing";
import { snapConfig } from "@/lib/platform/snap";

export const dynamic = "force-dynamic";

async function availablePlans() {
  if (!registrationReady()) return [];
  try {
    const { rows } = await platformQuery("SELECT settings FROM public.platform_pricing WHERE signup_open");
    return rows.length ? catalog(rows[0].settings as Rates) : [];
  } catch {
    return [];
  }
}

export default async function HomePage() {
  const plans = await availablePlans();
  const support = (process.env.NEXT_PUBLIC_ADMIN_WHATSAPP ?? "").replace(/\D/g, "");
  return (
    <main id="beranda" className={styles.home}>
      <div className={styles.hero}>
        <header className={styles.nav}>
          <a
            href="#beranda"
            className="flex items-center gap-2 text-lg font-extrabold tracking-tight sm:text-xl"
          >
            <Image src="/icon.svg" alt="" width={34} height={34} />
            LumaPOS
          </a>
          <nav aria-label="Navigasi utama" className="hidden items-center gap-7 md:flex">
            <a href="#fitur">Fitur</a>
            <a href="#demo">Demo kasir</a>
            <a href="#paket">Paket</a>
          </nav>
          <div className="flex items-center gap-2">
            <a className={styles.login} href="/login">
              Masuk
            </a>
            {plans.length > 0 && (
              <a className={styles.signup} href="#paket">
                Daftar <ArrowRight size={16} strokeWidth={1.75} />
              </a>
            )}
          </div>
        </header>
        <div className={styles.intro}>
          <p className={styles.badge}>
            <Store size={17} strokeWidth={1.75} /> Kasir untuk toko dan kedai
          </p>
          <h1>
            Catat penjualan. <span>Pantau laba.</span>
          </h1>
          <p className={styles.lead}>
            Terima pembayaran QRIS, pantau stok, dan lihat hasil penjualan setiap cabang dalam satu dasbor.
          </p>
          <div className={styles.actions}>
            <a href="#demo" className={styles.primary}>
              <Play size={17} fill="currentColor" strokeWidth={1.75} /> Coba kasir
            </a>
            <a href={plans.length ? "#paket" : "#fitur"} className={styles.secondary}>
              {plans.length ? "Lihat paket" : "Lihat fitur"} <ArrowRight size={18} strokeWidth={1.75} />
            </a>
          </div>
        </div>
        <StorefrontPreview />
      </div>
      <div className="mx-auto max-w-6xl px-5 sm:px-8">
        <section id="fitur" className="pb-12 pt-8 sm:pb-20 sm:pt-14">
          <h2 className={styles.title}>Dari buka toko sampai tutup kas</h2>
          <div className="mt-9 grid gap-x-8 gap-y-7 sm:grid-cols-2 lg:grid-cols-3 lg:gap-y-11">
            {(
              [
                [
                  ScanBarcode,
                  "Kasir & barcode",
                  "Pindai barang dengan kamera atau pemindai, hitung kembalian, lalu cetak struk.",
                ],
                [
                  QrCode,
                  "Pembayaran QRIS",
                  "Tampilkan QRIS statis atau isi nominal otomatis dari kasir. Cek pembayaran di aplikasi merchant.",
                ],
                [
                  Boxes,
                  "Stok per cabang",
                  "Lihat barang yang hampir habis, rencanakan pembelian dan pindahkan stok antarcabang.",
                ],
                [
                  WifiOff,
                  "Kasir saat internet putus",
                  "Simpan nota tunai dan kasbon pada shift yang sudah dibuka. Sinkronkan saat kembali terhubung.",
                ],
                [
                  Users,
                  "Pelanggan & promo",
                  "Kenali pelanggan yang lama tidak berbelanja dan ajak mereka kembali dengan voucher.",
                ],
                [
                  ChartNoAxesCombined,
                  "Laporan usaha",
                  "Bandingkan penjualan cabang, pantau laba rugi dan cocokkan saldo laci dengan laporan shift.",
                ],
              ] as const
            ).map(([Icon, title, description]) => (
              <article key={title} className={styles.feature}>
                <span>
                  <Icon size={24} strokeWidth={1.75} />
                </span>
                <div>
                  <h3 className="font-extrabold tracking-tight">{title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-ink-primary/80">{description}</p>
                </div>
              </article>
            ))}
          </div>
        </section>
        <div className={styles.practice}>
          <div>
            <h2 className={styles.title}>
              Coba jadi kasir
              <br /> di Kedai Pagi
            </h2>
            <p className="mt-4 max-w-sm leading-relaxed">
              Tambahkan kopi dan roti, terima uang tunai, lalu lihat kembaliannya. Latihan ini bisa dicoba
              tanpa akun dan tanpa uang asli.
            </p>
          </div>
          <RegisterPractice />
        </div>
        <section id="paket" className="py-12 text-center sm:py-20">
          <h2 className={styles.title}>Pilih masa langganan</h2>
          {plans.length ? (
            <>
              <p className="my-4 text-sm">
                {snapConfig()?.mode === "sandbox"
                  ? "Mode simulasi. Jangan gunakan uang asli."
                  : "Harga total per paket. Verifikasi email, pilih nama usaha, lalu bayar dengan QRIS. Tanpa debit otomatis."}
              </p>
              <div className="mt-7 grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-3">
                {plans.map(({ days, amount }) => (
                  <a key={days} href={`/signup?paket=${days}`} className={styles.plan}>
                    <span className="text-sm font-semibold">{days} hari</span>
                    <strong className="my-2 block text-base sm:text-lg">{formatIDR(amount)}</strong>
                    <span className="flex items-center justify-center gap-1 text-sm font-bold">
                      Pilih <ArrowRight size={15} strokeWidth={1.75} />
                    </span>
                  </a>
                ))}
              </div>
            </>
          ) : (
            <p className="mt-4">
              Paket pendaftaran belum tersedia. Jika sudah memiliki akun,{" "}
              <a className="font-bold underline" href="/login">
                masuk di sini
              </a>
              .
            </p>
          )}
        </section>
        <footer className="flex flex-wrap gap-5 border-t border-ink-primary/15 py-7 text-sm font-semibold">
          <a href="/privasi">Kebijakan privasi</a>
          <a href="/ketentuan">Ketentuan layanan</a>
          {support && <a href={`https://wa.me/${support}`}>Hubungi pengelola</a>}
        </footer>
      </div>
    </main>
  );
}
