"use client";

import { createContext, useRef } from "react";
import { Sparkles, X } from "lucide-react";
import { OwnerSidebarInstall } from "@/components/PwaInstall";

export const DashboardPrivacy = createContext({ hidden: true, toggle: () => {} });

export function OwnerShortcuts() {
  const dialog = useRef<HTMLDialogElement>(null);

  return (
    <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1 text-xs text-ink-secondary md:mt-3 md:flex-col md:items-stretch">
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        className="flex min-h-10 items-center gap-2 rounded-control px-3 font-semibold hover:bg-pastel-lilac"
      >
        <Sparkles size={16} strokeWidth={1.75} /> Pembaruan
      </button>
      <OwnerSidebarInstall />
      <dialog
        ref={dialog}
        aria-labelledby="owner-updates"
        className="m-auto max-h-[85dvh] w-[min(92vw,26rem)] overflow-y-auto rounded-3xl bg-white p-5 text-sm leading-relaxed text-ink-primary shadow-xl backdrop:bg-ink-primary/30"
      >
        <div className="flex items-center justify-between">
          <h2 id="owner-updates" className="text-lg font-bold">Pusat pembaruan</h2>
          <button
            type="button"
            aria-label="Tutup pembaruan"
            className="grid size-10 place-items-center rounded-full bg-pastel-lilac"
            onClick={() => dialog.current?.close()}
          >
            <X size={18} strokeWidth={1.75} />
          </button>
        </div>

        <h3 className="mt-4 font-bold">Pembaruan fitur</h3>
        <ul className="mt-1.5 list-disc space-y-1.5 pl-4">
          <li>
            <span className="font-semibold">Dasbor &amp; navigasi:</span> sematkan menu penting dengan ikon bintang di samping judul halaman, atur target penjualan harian per cabang, dan aktifkan mode privasi untuk menyembunyikan nominal keuangan saat berbagi layar.
          </li>
          <li>
            <span className="font-semibold">Kasir POS:</span> tandai produk favorit per cabang dengan bintang (tekan F3 untuk filter favorit) dan gunakan kalkulator kasir (F7) untuk menghitung cepat tanpa mengubah nota.
          </li>
          <li>
            <span className="font-semibold">Langganan &amp; beranda:</span> pilihan persetujuan info promo email di dasbor pemilik, pemberitahuan email otomatis saat perpanjangan aktif, serta tampilan alur transaksi dan rincian harga harian di beranda.
          </li>
        </ul>

        <h3 className="mt-4 font-bold">Perbaikan</h3>
        <ul className="mt-1.5 list-disc space-y-1.5 pl-4">
          <li>Pemulihan otomatis pembatasan hak akses data tiket bantuan dan email pelanggan setelah proses restore database.</li>
          <li>Peningkatan keandalan sinkronisasi antrean kasir serta pemeriksaan koneksi saat jaringan lambat.</li>
        </ul>

        <p className="mt-3 rounded-xl bg-pastel-lilac/60 p-3 text-xs">
          Pilihan favorit, mode privasi, dan target harian tersimpan di peramban ini untuk akun Anda serta mengikuti cabang yang dipilih.
        </p>
      </dialog>
    </div>
  );
}
