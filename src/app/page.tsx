import Image from "next/image";
import {
  ArrowDown,
  ArrowRight,
  Boxes,
  Check,
  ChevronDown,
  ChartNoAxesCombined,
  Play,
  QrCode,
  ScanBarcode,
  Users,
  WifiOff,
} from "lucide-react";
import styles from "./landing.module.css";
import { StorefrontPreview } from "@/components/StorefrontPreview";
import RegisterPractice from "@/components/RegisterPractice";
import { formatIDR } from "@/lib/utils";
import { platformQuery } from "@/lib/db/pool";
import { registrationReady } from "@/lib/platform/mail";
import { catalog, storefrontPlans, storefrontNames, type Rates } from "@/lib/platform/pricing";
import { snapConfig } from "@/lib/platform/snap";

export const dynamic = "force-dynamic";

async function availablePlans() {
  if (!registrationReady()) return [];
  try {
    const { rows } = await platformQuery("SELECT settings FROM public.platform_pricing WHERE signup_open");
    return rows.length ? storefrontPlans(catalog(rows[0].settings as Rates)) : [];
  } catch {
    return [];
  }
}

const features = [
  [
    ScanBarcode,
    "Kasir & barcode",
    "Pindai barang lewat kamera atau pemindai, hitung kembalian, lalu cetak struk.",
  ],
  [
    Boxes,
    "Stok per cabang",
    "Lihat bahan yang hampir habis, rencanakan pembelian, dan pindahkan stok antarcabang.",
  ],
  [
    ChartNoAxesCombined,
    "Laporan usaha",
    "Bandingkan omzet setiap cabang, cek laba rugi, dan cocokkan isi laci saat tutup shift.",
  ],
  [
    QrCode,
    "Pembayaran QRIS",
    "Tampilkan QRIS statis atau isi nominal otomatis. Kasir tetap mengecek pembayaran di aplikasi merchant.",
  ],
  [
    Users,
    "Pelanggan & promo",
    "Temukan pelanggan yang lama tidak berbelanja dan ajak mereka kembali dengan voucher.",
  ],
  [
    WifiOff,
    "Kasir offline",
    "Saat koneksi putus, simpan nota tunai dan kasbon dari shift yang sudah dibuka. Sinkronkan saat kembali online.",
  ],
] as const;
const questions = [
  [
    "Apakah saya bisa mencoba kasir sebelum berlangganan?",
    "Ya. Gunakan demo Kedai Pagi di halaman ini tanpa membuat akun. Demo memakai data contoh dan tidak memproses pembayaran.",
  ],
  [
    "Apakah fitur setiap paket berbeda?",
    "Semua paket di halaman ini mencakup fitur yang sama. Pilihan bulanan, tiga bulan, dan tahunan menentukan masa aktif akun, yaitu 30, 90, dan 365 hari.",
  ],
  [
    "Bagaimana cara membayar dan memperpanjang langganan?",
    "Pilih paket, verifikasi email, lalu lengkapi data usaha. Bayar dengan QRIS sesuai tagihan. Untuk memperpanjang, buka menu langganan di akun pemilik dan pilih durasi berikutnya. Tidak ada debit otomatis.",
  ],
  [
    "Apa yang terjadi jika internet toko putus?",
    "Buka shift saat masih terhubung. Jika koneksi terputus, kasir bisa mencatat transaksi tunai atau kasbon sesuai hak aksesnya. Saat internet kembali, buka kasir di perangkat dan browser yang sama untuk menyinkronkan nota. QRIS dan transfer memerlukan koneksi.",
  ],
  [
    "Di mana saya bisa mengatur QRIS toko?",
    "Masuk sebagai pemilik dan cari QRIS di dasbor. Buka Pengaturan QRIS toko, pilih cabang, lalu siapkan gambar dan rekening penerima. QRIS toko terpisah dari pembayaran langganan.",
  ],
];

function Brand() {
  return (
    <a href="#beranda" className={styles.brand}>
      <Image src="/icon.svg" alt="" width={35} height={35} /> LumaPOS
    </a>
  );
}

export default async function HomePage() {
  const plans = await availablePlans();
  const support = (process.env.NEXT_PUBLIC_ADMIN_WHATSAPP ?? "").replace(/\D/g, "");
  return (
    <main id="beranda" className={styles.home}>
      <div className={styles.hero}>
        <header className={styles.nav}>
          <Brand />
          <nav aria-label="Navigasi utama">
            <a href="#fitur">Fitur</a>
            <a href="#demo">Demo kasir</a>
            <a href="#paket">Harga</a>
            <a href="#faq">FAQ</a>
          </nav>
          <div>
            <a href="/login" className={styles.login}>
              Masuk
            </a>
            {plans.length > 0 && (
              <a href="#paket" className={styles.signup}>
                Daftar <ArrowRight size={16} strokeWidth={1.75} />
              </a>
            )}
          </div>
        </header>
        <div className={styles.split}>
          <div className={styles.intro}>
            <h1>
              Kasir praktis.
              <br />
              <span>Usaha tertata.</span>
            </h1>
            <p>Catat penjualan, pantau stok, dan lihat laba setiap cabang dari satu dasbor.</p>
            <div className={styles.actions}>
              <a href="#demo" className={styles.primary}>
                <Play size={17} strokeWidth={1.75} fill="currentColor" /> Coba kasir
              </a>
              <a href={plans.length ? "#paket" : "#fitur"} className={styles.secondary}>
                {plans.length ? "Lihat paket" : "Lihat fitur"} <ArrowDown size={17} strokeWidth={1.75} />
              </a>
            </div>
            <small>Demo interaktif tanpa perlu daftar.</small>
          </div>
          <StorefrontPreview />
        </div>
      </div>
      <div className={styles.wrap}>
        <section id="fitur" aria-label="Fitur LumaPOS" className={styles.features}>
          {features.map(([Icon, title, description]) => (
            <article key={title}>
              <Icon size={32} strokeWidth={1.75} />
              <h2>{title}</h2>
              <p>{description}</p>
            </article>
          ))}
        </section>
        <div className={styles.practice}>
          <div>
            <h2 className={styles.title}>
              Coba satu transaksi
              <br /> di Kedai Pagi.
            </h2>
            <p>
              Tambahkan kopi dan roti ke pesanan. Pilih bayar tunai, periksa kembalian, lalu konfirmasi untuk
              melihat nota contoh.
            </p>
            <p>Anda bisa mengulang latihan ini sesering yang Anda mau tanpa uang asli.</p>
          </div>
          <RegisterPractice />
        </div>
        <section id="paket" className={styles.pricing}>
          <h2 className={styles.title}>Pilih masa langganan</h2>
          {plans.length ? (
            <>
              <p>Fitur sama untuk semua paket. Bayar sekali untuk durasi yang Anda pilih.</p>
              {snapConfig()?.mode === "sandbox" && (
                <strong role="note">Mode simulasi. Jangan gunakan uang asli.</strong>
              )}
              <div className={styles.plans}>
                {plans.map(({ days, amount }) => (
                  <a
                    className={styles.plan}
                    key={days}
                    data-featured={days === 90 && plans.length > 1}
                    href={`/signup?paket=${days}`}
                  >
                    <span>{storefrontNames[days]}</span>
                    <strong className="tabular-nums">{formatIDR(amount)}</strong>
                    <p className="tabular-nums">Total untuk {days} hari</p>
                    <span>
                      Pilih paket <ArrowRight size={17} strokeWidth={1.75} />
                    </span>
                  </a>
                ))}
              </div>
              <div className={styles.terms}>
                {["Semua fitur tersedia", "Bayar dengan QRIS", "Tanpa debit otomatis"].map((t) => (
                  <span key={t}>
                    <Check size={17} strokeWidth={1.75} />
                    {t}
                  </span>
                ))}
              </div>
            </>
          ) : (
            <p>
              Paket pendaftaran belum tersedia. Jika sudah memiliki akun,{" "}
              <a className="font-bold underline" href="/login">
                masuk di sini
              </a>
              .
            </p>
          )}
        </section>
        <section id="faq" className={styles.faq}>
          <h2 className={styles.title}>Pertanyaan umum</h2>
          <div>
            {questions.map(([question, answer]) => (
              <details key={question}>
                <summary>
                  {question}
                  <ChevronDown size={20} strokeWidth={1.75} />
                </summary>
                <p>{answer}</p>
              </details>
            ))}
          </div>
        </section>
      </div>
      <section className={styles.closing}>
        <h2 className={styles.title}>Siap membuka kasir?</h2>
        <a href={plans.length ? "#paket" : "#demo"} className={styles.primary}>
          {plans.length ? "Pilih paket" : "Mulai demo"} <ArrowRight size={18} strokeWidth={1.75} />
        </a>
      </section>
      <footer className={styles.footer}>
        <Brand />
        <a href="/privasi">Kebijakan privasi</a>
        <a href="/ketentuan">Ketentuan layanan</a>
        {support && <a href={`https://wa.me/${support}`}>Hubungi pengelola</a>}
      </footer>
    </main>
  );
}
