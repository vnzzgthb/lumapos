"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { CircleHelp, X } from "lucide-react";
import Link from "next/link";
import dynamic from "next/dynamic";
const SupportDesk = dynamic(() => import("@/components/SupportDesk"));
const RegisterPractice = dynamic(() => import("@/components/RegisterPractice"));

export const BeginnerContext = createContext(false);
export const useBeginner = () => useContext(BeginnerContext);

// Only presentation preferences. Never keep names, balances or business progress here.
export function usePreference(key: string, fallback: boolean) {
  const [choice, setChoice] = useState<{ key: string; value: boolean }>();
  useEffect(() => {
    if (!key) return;
    try {
      const stored = localStorage.getItem(key);
      setChoice({ key, value: stored === null ? fallback : stored === "1" });
    } catch { setChoice({ key, value: fallback }); }
  }, [key, fallback]);
  function save(value: boolean) {
    if (!key) return;
    setChoice({ key, value });
    try { localStorage.setItem(key, value ? "1" : "0"); } catch { /* Private browsing */ }
  }
  return [choice?.key === key ? choice.value : fallback, save] as const;
}

const definitions = {
  HPP: "Harga pokok penjualan adalah biaya barang yang terjual. Jika Anda membeli satu roti seharga Rp4.000 dan menjualnya Rp6.000, laba kotornya Rp2.000.",
  FIFO: "Biaya barang yang masuk lebih dulu dipakai lebih dulu saat menghitung biaya penjualan. Rata-rata memakai biaya rata-rata stok.",
  Prive: "Uang usaha yang diambil pemilik untuk keperluan pribadi. Saldo dan modal berkurang, laba usaha tetap.",
  "Selisih kas": "Perbedaan antara uang yang dihitung di laci dan catatan sistem. Hitung ulang sebelum tutup shift. Sistem mencatat selisih saat shift ditutup. Jangan masukkan lagi sebagai biaya.",
  MDR: "Potongan penyedia pembayaran. Cocokkan tarif dan batas nominal dengan perjanjian Anda. Jangan catat lagi biaya yang sudah dipotong otomatis.",
  "Laba bersih": "Hasil usaha setelah biaya dan pajak yang tercatat. Saldo rekening bisa berbeda karena stok, utang, modal dan pengambilan pribadi.",
  Opname: "Menghitung barang fisik lalu mencocokkannya dengan catatan. Periksa cabang dan semua jumlah sebelum menyimpan penyesuaian.",
};

export function Term({ name }: { name: keyof typeof definitions }) {
  return (
    <details className="group text-xs font-medium leading-relaxed text-ink-primary">
      <summary title={definitions[name]} className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg underline decoration-pastel-lavender underline-offset-4">
        <CircleHelp size={15} strokeWidth={1.75} />Apa itu {name}?
      </summary>
      <p className="mb-2 max-w-prose rounded-xl bg-pastel-lilac/60 p-3 tabular-nums">{definitions[name]}</p>
    </details>
  );
}

const topics = [
  ["Kesehatan bisnis", "Pilih cabang dan periode di Beranda. Buka peringatan stok untuk memeriksa persediaan saat ini. Bandingkan nota batal dan selisih kas dengan catatan shift.", "/owner"],
  ["Bantuan dan referral", "Pemilik aktif dapat memilih Tiket & referral di sini. Buat tiket sesuai kategori dan buka kembali untuk memeriksa balasan. Jika pengelola mengaktifkan kode, salin tautan di Referral saya. Pendaftar perlu memilih Terapkan sebelum membayar.", "/owner"],
  ["Menyiapkan toko", "Buka panduan di Beranda. Jika ada beberapa cabang, pilih satu di Filter Cabang untuk melihat progresnya.", "/owner"],
  ["Produk belum muncul di kasir", "Periksa cabang, status produk, pilihan untuk dijual dan jumlah stok. Untuk jasa, pilih tipe Jasa.", "/owner/products"],
  ["Pengaturan QRIS toko", "Pilih cabang di Saran & pesanan (Bisnis & Kanal). Unggah gambar untuk QRIS statis atau baca gambar dan pilih rekening untuk nominal otomatis. Periksa pembayaran di aplikasi merchant.", "/owner/commerce"],
  ["Rekening dan pencairan QRIS", "Buka Rekening & pencairan QRIS atau Multi-Kas & Transfer untuk mengatur rekening dan tarif MDR. Catat dana yang sudah masuk bank sebagai transfer dari QRIS ke bank.", "/owner/finance"],
  ["Penjualan pertama", "Pilih cabang yang sama di kasir, buka shift dan hitung uang awal. Pilih produk, tekan Bayar, lalu periksa nota. Jika koneksi putus, cek riwayat sebelum menagih lagi.", "/pos/shift"],
  ["Antrean offline dan nota sementara", "Di Kasir, ketuk status koneksi. Cocokkan kode OFF dengan nomor nota setelah sinkronisasi. Jika belum ada konfirmasi, jangan tagih ulang. Buka kembali dengan akun dan cabang yang sama di perangkat asal.", "/pos"],
  ["Printer, laci dan layar pelanggan", "Ketuk status koneksi di Kasir. Pilih 58 atau 80 mm, lalu uji printer USB atau Bluetooth. Buka layar pelanggan dan pindahkan jendelanya ke monitor kedua. Laci terhubung ke printer ESC/POS.", "/pos"],
  ["Pemindai barcode", "Tekan F2 lalu pindai kode dan akhiri dengan Enter. F4 membuka kamera. Tekan F8 untuk meninjau pembayaran sebelum menyimpan transaksi.", "/pos"],
  ["Kas kurang saat tutup shift", "Periksa riwayat shift dan potongan gaji di menu Pegawai. Pembebasan potongan tidak mengubah uang di laci.", "/owner/staff"],
];

export function HelpCenter({scope}:{scope?:string}) {
  const [desk,setDesk] = useState(false);
  const [practice, setPractice] = useState(false);
  const [watching, setWatching] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const matches = (s: string) => s.toLowerCase().includes(query.trim().toLowerCase());
  const showPractice = matches("Latihan kasir penjualan pertama transaksi demo tunai kembalian");
  const articles = topics.filter(([title, body]) => matches(title + " " + body));
  const terms = (Object.keys(definitions) as (keyof typeof definitions)[]).filter(k => matches(k + " " + definitions[k]));
  return <>
    <button type="button" aria-label="Pusat bantuan" onClick={() => dialog.current?.showModal()} className="flex min-h-10 shrink-0 items-center justify-center gap-1.5 px-2 md:w-full rounded-xl bg-white/70 text-xs font-semibold text-ink-primary hover:bg-white">
      <CircleHelp size={16} strokeWidth={1.75} /> <span className="hidden min-[380px]:inline">Pusat bantuan</span><span className="min-[380px]:hidden">Bantuan</span>
    </button>
    <dialog ref={dialog} aria-labelledby="help-title" onClose={() => { setDesk(false); setQuery(""); setWatching(false); setPractice(false); }}
      className="m-auto max-h-[85dvh] w-[92vw] max-w-lg rounded-card bg-white p-5 text-ink-primary shadow-shell backdrop:bg-ink-primary/35">
      <div className="flex items-center justify-between gap-2">
        <h2 id="help-title" className="text-lg font-bold">Pusat bantuan</h2>
        <button type="button" aria-label="Tutup bantuan" onClick={() => dialog.current?.close()} className="grid size-10 place-items-center rounded-full bg-pastel-lilac"><X size={18} strokeWidth={1.75} /></button>
      </div>
      {scope && <button type="button" aria-expanded={desk} onClick={()=>setDesk(!desk)}
        className="my-3 min-h-11 w-full rounded-xl bg-pastel-periwinkle/40 px-3 text-left text-sm font-bold">
        {desk ? "Kembali ke panduan" : "Tiket & referral"}
      </button>}
      {desk && scope ? <SupportDesk key={scope} scope={scope}/> : <>
      <input type="search" aria-label="Cari bantuan" value={query} onChange={e => { setQuery(e.target.value); setWatching(false); setPractice(false); }} placeholder="Cari topik atau istilah…" className="my-3 h-11 w-full rounded-control border border-pastel-lavender px-3 text-sm" />
      {showPractice && <div className="mb-2">
        <button type="button" aria-expanded={practice} onClick={() => setPractice(!practice)}
          className="min-h-11 w-full rounded-xl bg-ink-primary px-3 text-left text-sm font-bold text-white">
          {practice ? "Tutup latihan" : "Latihan kasir · transaksi pertama"}
        </button>
        {practice && <RegisterPractice/>}
      </div>}
      {matches("Video panduan awal menyiapkan usaha cabang saldo") ? (
        <div className="mb-2 rounded-xl bg-pastel-lilac/60 px-3">
          <button type="button" aria-expanded={watching} onClick={() => setWatching(!watching)} className="min-h-11 text-left text-sm font-semibold">
            {watching ? "Tutup video" : "Video panduan awal · 21 detik"}
          </button>
          {watching && <div className="pb-3">
            <video aria-label="Contoh pengaturan usaha jasa tanpa suara" className="mx-auto max-h-[47dvh] rounded-xl" controls muted playsInline src="/panduan-awal.webm" />
            <p className="mt-2 text-xs leading-relaxed">Isi nama, pilih jenis usaha, periksa kode cabang dan masukkan saldo. Pilih Buat usaha, lalu ikuti panduan di Beranda untuk menambahkan produk pertama.</p>
          </div>}
        </div>
      ) : !showPractice && !articles.length && !terms.length && <p role="status" className="text-sm">Coba kata lain, misalnya stok atau kas.</p>}
      {articles.map(([title, body, href]) => <details key={title} className="border-b border-pastel-lilac py-2 text-sm">
        <summary className="cursor-pointer py-1.5 font-semibold">{title}</summary>
        <p className="my-2 leading-relaxed">{body}</p>
        <Link prefetch={false} href={href} onClick={() => dialog.current?.close()} className="inline-block py-2 font-bold underline">Buka halaman</Link>
      </details>)}
      <div className="my-3">{terms.map(name => <Term key={name} name={name} />)}</div>
      <p className="text-xs leading-relaxed text-ink-secondary">Untuk meninjau data usaha, tutup bantuan lalu buka Asisten Audit AI melalui ikon bintang di samping pencarian pada ponsel atau di sudut bawah pada komputer. Gunakan mode Lanjutan untuk melihat semua menu.</p>
      </>}
    </dialog>
  </>;
}
