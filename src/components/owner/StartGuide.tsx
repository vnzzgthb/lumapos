"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, ChevronDown } from "lucide-react";
import { usePreference } from "./Beginner";

export interface SetupStatus {
  outlet_id: string;
  name: string;
  enabled_modes?: string[];
  payment: boolean;
  product: boolean;
  stock: boolean;
  cashier: boolean;
  shift: boolean;
  sale: boolean;
}

const guides = [
  {
    mode: "retail",
    label: "Ritel",
    tip: "Tambahkan barang pertama, isi harga dan stok awal. Jika ada, masukkan barcode barang.",
  },
  {
    mode: "fnb",
    label: "Kuliner",
    tip: "Tambahkan satu menu beserta harga dan cabang penjualan. Jika menggunakan resep, lengkapi bahan dan biayanya.",
  },
  {
    mode: "service",
    label: "Jasa",
    tip: "Pilih tipe Jasa, lalu isi nama layanan, tarif dan cabang. Layanan tidak membutuhkan stok barang.",
  },
  {
    mode: "wholesale",
    label: "Grosir",
    tip: "Tambahkan barang, satuan dan harga dasar. Gunakan mode Lanjutan untuk memeriksa harga bertingkat.",
  },
];

export function StartGuide({ status, scope }: { status: SetupStatus; scope: string }) {
  const [expanded, setExpanded] = usePreference(
    "lumapos:guide:" + scope + ":" + status.outlet_id,
    !status.sale,
  );
  const available = guides.filter((g) => status.enabled_modes?.includes(g.mode));
  const [choice, choose] = useState("");
  const example = available.find((g) => g.mode === choice) ?? available[0];
  const steps = [
    {
      title: "Profil dan cabang",
      done: true,
      href: "/owner/staff",
      tip: "Periksa nama cabang, alamat dan tampilan struk.",
    },
    {
      title: "Siapkan pembayaran",
      done: status.payment,
      href: "/owner/finance",
      tip: "Siapkan kas laci untuk menerima uang tunai. Periksa rekening dan tarif sebelum menerima QRIS.",
    },
    {
      title: "Tambah produk",
      done: status.product,
      href: "/owner/products",
      tip:
        example?.tip ??
        "Pilih Tambah Produk. Isi nama, harga dan cabang penjualan. Untuk layanan, pilih Jasa.",
    },
    {
      title: "Siapkan stok",
      done: status.stock,
      href: "/owner/products",
      tip: "Isi stok awal saat membuat produk atau tambah stok pada barang yang sudah ada. Jasa tidak perlu stok.",
    },
    {
      title: "Buat akun kasir",
      done: status.cashier,
      href: "/owner/staff",
      tip: "Buat akun tersendiri untuk pegawai. Lewati jika Anda melayani pembeli sendiri.",
      optional: true,
    },
    {
      title: "Buka shift Anda",
      done: status.shift || status.sale,
      href: "/pos/shift",
      tip: "Pastikan cabang di kasir sama. Hitung uang di laci, lalu buka shift dengan jumlah itu.",
    },
    {
      title: "Penjualan pertama",
      done: status.sale,
      href: "/pos",
      tip: "Saat ada pembeli, pilih produk, cek jumlah dan tekan Bayar. Pastikan nota muncul sebelum melanjutkan.",
    },
  ];
  const required = steps.filter((item) => !item.optional);
  const next = required.find((item) => !item.done);
  const count = required.filter((item) => item.done).length;
  if (status.sale) return null;
  if (!expanded)
    return (
      <button
        type="button"
        onClick={() => setExpanded(true)}
        className="flex min-h-10 items-center gap-2 self-start rounded-xl bg-white/80 px-3 text-xs font-semibold text-ink-primary"
      >
        <ChevronDown size={16} strokeWidth={1.75} /> Buka panduan awal
      </button>
    );
  return (
    <section
      aria-label="Panduan awal"
      className="bento-card space-y-3 border border-pastel-lavender/70 bg-gradient-to-br from-pastel-lilac via-white to-pastel-periwinkle/30 p-4 text-ink-primary sm:p-5"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-xs font-semibold tabular-nums">
          {status.name} · {count + " dari " + required.length + " langkah"}
        </p>
        <button
          type="button"
          className="min-h-9 shrink-0 rounded-lg px-2 text-xs font-semibold underline underline-offset-4"
          onClick={() => setExpanded(false)}
        >
          Sembunyikan
        </button>
      </div>
      <progress
        className="setup-progress block h-2 w-full accent-accent-violet"
        aria-label="Persiapan penjualan pertama"
        max={required.length}
        value={count}
      />
      {!status.product && available.length > 1 && (
        <div>
          <p className="mb-2 text-xs font-semibold">Pilih contoh panduan produk</p>
          <div role="group" aria-label="Panduan produk" className="flex flex-wrap gap-1.5">
            {available.map((g) => (
              <button
                type="button"
                key={g.mode}
                aria-pressed={g === example}
                onClick={() => choose(g.mode)}
                className="min-h-10 rounded-full bg-white px-3 text-xs font-semibold aria-pressed:bg-ink-primary aria-pressed:text-white"
              >
                {g.label}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div aria-live="polite" className="max-w-xl">
          <h2 className="text-lg font-bold">
            {next?.title === "Tambah produk" ? "Siapkan katalog pertama" : next?.title}
          </h2>
          <p className="mt-1 text-sm leading-relaxed">
            {next?.tip ?? "Lihat hasilnya di laporan sesuai tanggal penjualan."}
          </p>
        </div>
        <Link
          className="cta-pastel-gradient inline-flex min-h-11 items-center gap-2 rounded-control px-4 text-sm font-bold"
          href={next?.href ?? "/owner/reports"}
        >
          {next?.title ?? "Lihat laporan"} <ArrowRight size={16} strokeWidth={1.75} />
        </Link>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 text-xs leading-relaxed">
        <Link
          href="/owner/commerce"
          prefetch={false}
          className="inline-flex min-h-10 items-center font-bold underline"
        >
          Atur QRIS toko
        </Link>
        <span>Untuk simulasi, buka Pusat bantuan lalu pilih Latihan kasir.</span>
      </div>
      <details>
        <summary className="cursor-pointer py-2 text-sm font-bold">Lihat semua langkah</summary>
        <ol className="mt-1 grid gap-2 sm:grid-cols-2">
          {steps.map((item, index) => (
            <li key={item.title}>
              <Link
                prefetch={false}
                href={item.href}
                className="flex h-full items-start gap-2 rounded-xl border border-pastel-lilac bg-white/80 p-3 text-xs hover:border-accent-violet"
              >
                {item.done ? (
                  <CheckCircle2
                    aria-label="Selesai"
                    size={18}
                    className="shrink-0 text-semantic-up"
                    strokeWidth={1.75}
                  />
                ) : (
                  <span className="grid size-5 shrink-0 place-items-center rounded-full bg-pastel-lilac">
                    {index + 1}
                  </span>
                )}
                <span>
                  <strong>
                    {item.title}
                    {item.optional && " (opsional)"}
                  </strong>
                  <span className="mt-1 block leading-relaxed text-ink-secondary">{item.tip}</span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}
