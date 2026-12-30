"use client";

import Image from "next/image";
import { useRef, useState } from "react";
import { ChartNoAxesCombined, Maximize2, Package, ShoppingCart, X } from "lucide-react";
import styles from "./landing.module.css";

const screens = [
  {
    name: "Kasir",
    file: "kasir",
    Icon: ShoppingCart,
    description: "Pilih produk, cek stok yang tersisa, dan lihat total belanja sebelum menerima pembayaran.",
  },
  {
    name: "Produk",
    file: "produk",
    Icon: Package,
    description: "Bandingkan harga jual, biaya, dan margin setiap produk. Tambah stok langsung dari katalog.",
  },
  {
    name: "Dasbor",
    file: "dasbor",
    Icon: ChartNoAxesCombined,
    description: "Pantau omzet dan laba per cabang, lalu lihat transaksi terbaru dalam periode yang dipilih.",
  },
];

export default function Gallery() {
  const [screen, choose] = useState(screens[0]);
  const dialog = useRef<HTMLDialogElement>(null);
  const photo = (zoom: boolean) => (
    <Image
      key={screen.file}
      alt={`Tampilan ${screen.name} LumaPOS dengan data contoh`}
      src={`/landing/${screen.file}.webp`}
      width={1440}
      height={900}
      unoptimized
      className={zoom ? "w-full min-w-[1000px]" : "w-full"}
    />
  );
  return (
    <section id="galeri" aria-labelledby="gallery-heading" className={styles.gallery}>
      <div>
        <h2 id="gallery-heading" className={styles.title}>
          Lihat LumaPOS dari dekat.
        </h2>
        <div role="group" aria-label="Pilih tampilan aplikasi" className={styles.galleryTabs}>
          {screens.map((item) => (
            <button type="button" key={item.file} aria-pressed={item === screen} onClick={() => choose(item)}>
              <item.Icon size={19} strokeWidth={1.75} />
              {item.name}
            </button>
          ))}
        </div>
        <p aria-live="polite">{screen.description}</p>
        <small>Tangkapan layar aplikasi dengan data contoh.</small>
      </div>
      <button
        type="button"
        className={styles.preview}
        aria-haspopup="dialog"
        aria-label={`Perbesar tampilan ${screen.name}`}
        onClick={() => dialog.current?.showModal()}
      >
        {photo(false)}
        <span>
          <Maximize2 size={16} strokeWidth={1.75} /> Perbesar
        </span>
      </button>
      <dialog ref={dialog} className={styles.zoom} aria-label={`Tampilan ${screen.name}`}>
        <div className="flex items-center justify-between px-4 py-1 font-bold">
          {screen.name}
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            className="flex min-h-11 items-center gap-2 text-sm"
          >
            Tutup <X size={18} strokeWidth={1.75} />
          </button>
        </div>
        <div
          tabIndex={0}
          role="region"
          aria-label="Geser untuk melihat seluruh layar"
          className="overflow-auto"
        >
          {photo(true)}
        </div>
      </dialog>
    </section>
  );
}
