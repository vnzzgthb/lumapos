"use client";

import { createContext, useEffect, useRef } from "react";
import Link from "next/link";
import { History, Sparkles, Trash2, X } from "lucide-react";
import { useDeviceList } from "@/hooks/useDeviceList";

export const DashboardPrivacy = createContext({ hidden: true, toggle: () => {} });

type Menu = { href: string; label: string };

export function OwnerShortcuts({ scope, path, menus }: { scope: string; path: string; menus: Menu[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const visit = useRef("");
  const { ids, ready, save } = useDeviceList("lumapos:recent:" + scope);
  const allowed = menus.some(m => m.href === path);
  useEffect(() => {
    if (!ready || !allowed || visit.current === scope + path) return;
    visit.current = scope + path;
    save([path, ...ids.filter(id => id !== path)].slice(0, 4));
  }, [ready, allowed, scope, path, ids, save]);

  const recent = ids.filter(id => id !== path).map(id => menus.find(m => m.href === id))
    .filter((m): m is Menu => !!m).slice(0, 3);
  return <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1 text-xs text-ink-secondary md:mt-3 md:flex-col md:items-stretch">
    <button type="button" onClick={() => dialog.current?.showModal()}
      className="flex min-h-10 items-center gap-2 rounded-control px-3 font-semibold hover:bg-pastel-lilac">
      <Sparkles size={16} strokeWidth={1.75} /> Pembaruan
    </button>
    {!!recent.length && <div role="group" aria-label="Menu terakhir"
      className="scroll-panel flex max-w-full items-center gap-1 overflow-x-auto md:flex-col md:items-stretch">
      <div className="flex items-center justify-between px-2">
        <span className="hidden items-center gap-2 md:flex"><History size={15} strokeWidth={1.75} /> Terakhir dibuka</span>
        <button type="button" aria-label="Hapus riwayat menu" title="Hapus riwayat menu" onClick={() => save([])}
          className="grid size-10 place-items-center rounded-full hover:bg-pastel-rose">
          <Trash2 size={15} strokeWidth={1.75} />
        </button>
      </div>
      {recent.map(m => <Link key={m.href} href={m.href} prefetch={false} aria-label={"Kembali ke " + m.label}
        className="flex min-h-10 shrink-0 items-center rounded-control bg-white/60 px-3 hover:bg-pastel-lilac">{m.label}</Link>)}
    </div>}
    <dialog ref={dialog} aria-labelledby="owner-updates" className="m-auto w-[min(92vw,26rem)] rounded-3xl bg-white p-5 text-sm leading-relaxed text-ink-primary shadow-xl backdrop:bg-ink-primary/30">
      <div className="flex items-center justify-between">
        <h2 id="owner-updates" className="text-lg font-bold">Pusat pembaruan</h2>
        <button type="button" aria-label="Tutup pembaruan" className="grid size-10 place-items-center rounded-full bg-pastel-lilac" onClick={() => dialog.current?.close()}><X size={18} strokeWidth={1.75} /></button>
      </div>
      <h3 className="mt-4 font-bold">35B · Dasbor dan kasir</h3>
      <p>Sematkan menu dengan bintang di samping judul. Di dasbor, atur target harian atau sembunyikan nilai keuangan saat berbagi layar.</p>
      <p className="mt-2">Di kasir, tandai produk dengan bintang. Tekan F3 untuk melihat favorit dan F7 untuk menghitung tanpa mengubah nota.</p>
      <p className="my-3 rounded-xl bg-pastel-lilac/60 p-3 text-xs">Pilihan tersimpan di peramban ini untuk akun Anda. Target dan produk favorit mengikuti pilihan cabang.</p>
      <h3 className="font-bold">35A · Beranda</h3>
      <p>Lihat contoh alur transaksi, perbandingan cara kerja dan harga harian di beranda LumaPOS.</p>
    </dialog>
  </div>;
}
