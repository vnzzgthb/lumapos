import { SupportEmail } from "@/components/SupportEmail";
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
  Sparkles,
  Users,
  WifiOff,
} from "lucide-react";
import styles from "./landing.module.css";
import { StorefrontPreview } from "@/components/StorefrontPreview";
import LandingNav from "./LandingNav";
import Gallery from "./Gallery";
import RegisterPractice from "@/components/RegisterPractice";
import { formatIDR } from "@/lib/utils";
import { platformQuery } from "@/lib/db/pool";
import { registrationReady } from "@/lib/platform/mail";
import { catalog, planComparison, storefrontPlans, storefrontNames, type Rates } from "@/lib/platform/pricing";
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
    "Jumlahkan harga satu per satu dan hitung kembalian dengan kalkulator.",
  ],
  [
    Boxes,
    "Stok per cabang",
    "Lihat bahan yang hampir habis, rencanakan pembelian, dan pindahkan stok antarcabang.",
    "Hubungi tiap cabang untuk memeriksa persediaan sebelum memindahkan barang.",
  ],
  [
    ChartNoAxesCombined,
    "Laporan usaha",
    "Bandingkan omzet setiap cabang, cek laba rugi, dan cocokkan isi laci saat tutup shift.",
    "Salin nota ke lembar kerja dan jumlahkan penjualan tiap cabang saat tutup toko.",
  ],
  [
    QrCode,
    "Pembayaran QRIS",
    "Tampilkan QRIS statis atau isi nominal otomatis. Kasir tetap mengecek pembayaran di aplikasi merchant.",
    "Pelanggan mengetik nominal, lalu kasir mencocokkan bukti bayar dengan nota.",
  ],
  [
    Users,
    "Pelanggan & promo",
    "Temukan pelanggan yang lama tidak berbelanja dan ajak mereka kembali dengan voucher.",
    "Telusuri riwayat pembelian satu per satu untuk menentukan penerima voucher.",
  ],
  [
    WifiOff,
    "Kasir offline",
    "Saat koneksi putus, simpan nota tunai dan kasbon dari shift yang sudah dibuka. Sinkronkan saat kembali online.",
    "Saat internet terputus, tulis pesanan di kertas dan masukkan ulang saat tersambung.",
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
  const monthly = plans.find(({ days }) => days === 30);
  const offers = plans.map(plan => ({ ...plan, ...planComparison(plan, monthly) }));
  return (
    <main id="beranda" className={styles.home}>
      <LandingNav signup={plans.length > 0}><Brand /></LandingNav>
      <div className={styles.hero}>
        <div className={styles.split}>
          <div className={styles.intro}>
            <div className={styles.eyebrow}><Sparkles size={16} strokeWidth={1.75} /> Kasir dan manajemen usaha</div>
            <h1>
              Kasir praktis.
              <br />
              <span>Usaha tertata.</span>
            </h1>
            <p>Catat penjualan, cek sisa stok, dan pantau laba tiap cabang dari satu dasbor.</p>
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
          <div className={styles.featureHead}>
            <h2 className={styles.title}>Dari kasir sampai tutup toko.</h2>
            <div className={styles.compare} role="group" aria-label="Bandingkan cara kerja">
              <label><input type="radio" name="cara" value="manual" />Cara manual</label>
              <label><input type="radio" name="cara" value="luma" defaultChecked />Dengan LumaPOS</label>
            </div>
          </div>
          {features.map(([Icon, title, description, manual]) => (
            <article key={title}>
              <Icon size={30} strokeWidth={1.75} />
              <h3>{title}</h3>
              <p className={styles.after}>{description}</p>
              <p className={styles.before}>{manual}</p>
            </article>
          ))}
        </section>
        <div className={styles.practice}>
          <div>
            <span className={styles.eyebrow}><Sparkles size={16} strokeWidth={1.75} /> Latihan interaktif</span>
            <h2 className={styles.title}>Coba kasir untuk usaha Anda.</h2>
            <p>Pilih jenis usaha dan buat pesanan. Periksa total, hitung kembalian, lalu lihat nota contoh.</p>
            <p>Coba alur kedai, ritel, laundry, atau bengkel. Ganti jenis usaha untuk mengulang dari awal.</p>
          </div>
          <RegisterPractice signup={plans.length > 0} />
        </div>
        <Gallery />
        <section id="paket" className={styles.pricing}>
          <h2 className={styles.title}>Pilih masa langganan</h2>
          {plans.length ? (
            <>
              <p>Fitur sama untuk semua paket. Bayar sekali untuk durasi yang Anda pilih.</p>
              {snapConfig()?.mode === "sandbox" && (
                <strong role="note">Mode simulasi. Jangan gunakan uang asli.</strong>
              )}
              <div className={styles.plans}>
                {offers.map(({ days, amount, daily, saving }) => (
                  <a
                    className={styles.plan}
                    key={days}
                    data-featured={days === 90 && plans.length > 1}
                    href={`/signup?paket=${days}`}
                  >
                    <span className={styles.duration}>
                      {storefrontNames[days]}
                      {saving > 0 && <b className="tabular-nums">Hemat {saving}%</b>}
                    </span>
                    <strong className="tabular-nums">{formatIDR(amount)}</strong>
                    <p className="tabular-nums">Total untuk {days} hari</p>
                    <small className="tabular-nums">
                      {daily ? "Sekitar " + formatIDR(daily) : "Kurang dari Rp1"} per hari
                    </small>
                    <span>
                      Pilih paket <ArrowRight size={17} strokeWidth={1.75} />
                    </span>
                  </a>
                ))}
              </div>
              {offers.some(offer => offer.saving > 0) && (
                <small className={styles.baseline}>Penghematan dihitung dari biaya per hari paket Bulanan sebelum voucher.</small>
              )}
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
        <SupportEmail topic="Informasi produk dan paket" />
      </footer>
    </main>
  );
}
