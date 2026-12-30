import Image from "next/image";
import { ArrowRight, Boxes, ChartNoAxesCombined, Store } from "lucide-react";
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
    <main className="mx-auto max-w-6xl px-4 text-ink-primary sm:px-8">
      <header className="flex items-center justify-between gap-3 py-5">
        <span className="inline-flex items-center gap-2 text-xl font-bold tracking-tight">
          <Image src="/icon.svg" alt="" width={38} height={38} />
          LumaPOS
        </span>
        <nav className="flex items-center gap-4 text-sm font-bold sm:gap-8">
          <a className="hidden sm:block" href="#fitur">
            Fitur
          </a>
          <a href="#paket">Paket</a>
          <a className="rounded-full border border-ink-primary/20 bg-white/80 px-4 py-3" href="/login">
            Masuk
          </a>
        </nav>
      </header>
      <div className="grid items-center gap-8 py-8 sm:py-14 lg:grid-cols-[1.12fr_1fr] lg:gap-16">
        <section>
          <p className="text-xs font-bold uppercase tracking-[0.16em]">Kasir untuk toko dan kedai</p>
          <h1 className="mt-5 text-4xl font-extrabold leading-[1.1] tracking-tight sm:text-6xl">
            Catat penjualan.
            <br />
            <span className="text-accent-violet">Pantau laba.</span>
          </h1>
          <p className="mt-5 max-w-md text-base leading-relaxed sm:text-lg">
            Dari stok yang masuk sampai uang di laci, ikuti kegiatan setiap cabang lewat satu dasbor.
          </p>
          <div className="mt-7 flex flex-wrap gap-3 text-sm font-bold">
            <a
              href="#paket"
              className="inline-flex min-h-12 items-center gap-2 rounded-full bg-ink-primary px-6 text-white"
            >
              Lihat paket <ArrowRight size={18} strokeWidth={1.75} />
            </a>
            <a href="#demo" className="inline-flex min-h-12 items-center rounded-full bg-white px-5">
              Coba kasir
            </a>
          </div>
          <p className="mt-4 text-xs">Coba demo tanpa akun. Tidak perlu melakukan pembayaran.</p>
        </section>
        <div className="min-w-0 rounded-[2rem] bg-gradient-to-br from-pastel-periwinkle via-pastel-lavender to-pastel-rose p-2 sm:p-5">
          <RegisterPractice />
        </div>
      </div>
      <section id="fitur" aria-label="Fitur LumaPOS" className="grid gap-3 md:grid-cols-3">
        {(
          [
            [
              Store,
              "Kasir saat internet putus",
              "Simpan nota tunai dan kasbon dari shift yang sudah dibuka. Sinkronkan saat terhubung kembali.",
            ],
            [
              Boxes,
              "Stok per cabang",
              "Catat barang masuk, pantau stok menipis, dan pindahkan barang antar cabang.",
            ],
            [
              ChartNoAxesCombined,
              "Laporan untuk pemilik",
              "Periksa penjualan, laba rugi dan selisih kas. Pilih mode Pemula atau Lanjutan sesuai kebutuhan.",
            ],
          ] as const
        ).map(([Icon, title, description]) => (
          <article key={title} className="rounded-3xl bg-white/80 p-6">
            <Icon size={26} strokeWidth={1.75} />
            <h2 className="mb-2 mt-4 font-bold">{title}</h2>
            <p className="text-sm leading-relaxed">{description}</p>
          </article>
        ))}
      </section>
      <section id="paket" className="py-12 sm:py-16">
        <h2 className="text-3xl font-bold tracking-tight">Pilih masa langganan</h2>
        {plans.length ? (
          <>
            <p className="my-4 text-sm">
              {snapConfig()?.mode === "sandbox"
                ? "Mode simulasi. Jangan gunakan uang asli."
                : "Harga total per paket. Verifikasi email, pilih nama usaha, lalu bayar dengan QRIS. Tanpa debit otomatis."}
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              {plans.map(({ days, amount }) => (
                <a
                  key={days}
                  href={`/signup?paket=${days}`}
                  className="rounded-2xl border border-white bg-white p-3 tabular-nums hover:border-accent-violet sm:p-5"
                >
                  <span className="text-sm font-semibold">{days} hari</span>
                  <strong className="my-2 block text-base sm:text-lg">{formatIDR(amount)}</strong>
                  <span className="flex items-center gap-1 text-sm font-bold text-accent-violet">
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
    </main>
  );
}
