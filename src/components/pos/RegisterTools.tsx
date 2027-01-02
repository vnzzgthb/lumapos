"use client";

import { useEffect, useRef, useState } from "react";
import { liveQuery } from "dexie";
import { Printer, RefreshCw, ScanBarcode, Settings2, Wifi, WifiOff, X } from "lucide-react";
import { listLocalReceipts, type QueueScope } from "@/lib/offline/syncEngine";
import { type PaperWidth, sendBluetooth, sendUsb } from "@/lib/pos/escposBluetooth";
import { formatIDR } from "@/lib/utils";
import { CustomerScreen, type CustomerView } from "./CustomerScreen";
import { PosRegisterInstall } from "@/components/PwaInstall";

const control = "min-h-11 rounded-control border border-pastel-lavender bg-white px-3 text-xs font-bold disabled:opacity-50";

export function RegisterTools({ scope, view, status, pending, busy, sync, paper, setPaper, focusScan }: {
  scope: QueueScope | null;
  view: CustomerView;
  status: "checking" | "online" | "offline";
  pending: number;
  busy: boolean;
  sync: () => Promise<void>;
  paper: PaperWidth;
  setPaper: (width: PaperWidth) => void;
  focusScan: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Awaited<ReturnType<typeof listLocalReceipts>>>([]);
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState("");
  const [printing, setPrinting] = useState(false);
  const online = status === "online";
  const connection = online ? "Terhubung" : status === "checking" ? "Memeriksa…" : "Offline";
  useEffect(() => {
    if (!open) return;
    const subscription = liveQuery(() => listLocalReceipts(scope)).subscribe({
      next(records) { setRows(records); setFailed(false); },
      error() { setFailed(true); },
    });
    return () => subscription.unsubscribe();
  }, [open, scope]);

  async function testPrinter(method: "usb" | "ble") {
    setMessage("");
    setPrinting(true);
    try {
      const test = new TextEncoder().encode(
        "\x1b@LumaPOS - UJI CETAK " + paper + " mm\n" + "-".repeat(paper === 80 ? 48 : 32) +
        "\n0123456789   Rp 10.000\nBUKAN NOTA PENJUALAN\n\n\n"
      );
      await (method === "usb" ? sendUsb : sendBluetooth)(test);
      setMessage("Data uji dikirim. Periksa lebar kertas dan hasil cetak.");
    } catch (err) {
      setMessage(err instanceof Error && err.name === "NotFoundError"
        ? "Tidak ada printer yang dipilih." : "Perangkat belum tersambung. Periksa izin atau gunakan cetak browser.");
    } finally { setPrinting(false); }
  }

  return (
    <>
      <button type="button" aria-haspopup="dialog" aria-label={"Perangkat dan antrean · " + connection}
        onClick={() => { setOpen(true); dialog.current?.showModal(); }}
        className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-semibold ${online ? "bg-semantic-upBg text-semantic-up" : "bg-semantic-warnBg text-semantic-warn"}`}>
        {online ? <Wifi size={16} strokeWidth={1.75}/> : <WifiOff size={16} strokeWidth={1.75}/>}
        <span>{connection}</span><Settings2 size={16} strokeWidth={1.75}/>
      </button>
      <dialog ref={dialog} aria-labelledby="register-tools-title" onClose={() => setOpen(false)}
        className="m-auto max-h-[90dvh] w-[min(28rem,94vw)] overflow-y-auto overscroll-contain rounded-3xl bg-white p-0 text-sm text-ink-primary shadow-shell backdrop:bg-ink-primary/35">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-pastel-lilac bg-white px-4 py-2">
          <h2 id="register-tools-title" className="font-bold">Perangkat dan antrean</h2>
          <button type="button" className="grid size-11 place-items-center" aria-label="Tutup perangkat"
            onClick={() => dialog.current?.close()}><X size={19} strokeWidth={1.75}/></button>
        </div>
        <div className="space-y-4 p-4">
          <section className="space-y-2 rounded-2xl bg-pastel-lilac/40 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold">{connection} · {pending} menunggu</h3>
              <button type="button" className={control} disabled={busy}
                onClick={() => { window.dispatchEvent(new Event("lumapos:check-server")); if (online) void sync(); }}>
                <RefreshCw size={14} strokeWidth={1.75} className="mr-1 inline" />
                {busy ? "Mengirim…" : online ? "Sinkronkan" : "Cek koneksi"}
              </button>
            </div>
            <p className="text-xs leading-relaxed text-ink-secondary">Nota tunai dan kasbon dikirim otomatis saat tersambung. Jika halaman tertutup, buka kembali dengan akun, cabang dan browser yang sama.</p>
            {failed ? <p role="alert">Antrean tidak terbaca. Jangan hapus data browser.</p>
              : rows.length === 0 ? <p className="text-xs">Belum ada nota lokal untuk kasir ini.</p> : (
                <ul className="max-h-44 divide-y divide-pastel-lavender overflow-auto text-xs tabular-nums">
                  {rows.map(r => <li key={r.idempotency_key} className="flex flex-wrap justify-between gap-1 py-2">
                    <b>{r.local_invoice_ref}</b><span>{formatIDR(r.net_amount)}</span>
                    <span className="w-full break-words">{new Date(r.local_created_at).toLocaleString("id-ID")} · {
                      r.sync_status === "synced" ? "Tercatat " + (r.server_invoice ?? "") + (r.synced_at ? " pukul " + new Date(r.synced_at).toLocaleTimeString("id-ID") : "") :
                      r.sync_status === "conflict" ? "Perlu ditinjau" :
                      r.verify_only ? "Memeriksa nota, jangan tagih ulang" :
                      r.sync_status === "syncing" ? "Sedang dikirim" : online ? "Menunggu giliran kirim" : "Tersimpan di perangkat"}</span>
                  </li>)}
                </ul>
              )}
          </section>
          <section className="space-y-2">
            <h3 className="flex items-center gap-2 font-bold"><Printer size={17} strokeWidth={1.75}/>Printer dan laci kas</h3>
            <div className="grid grid-cols-2 gap-2">
              {([58,80] as const).map(n => <button type="button" key={n} aria-pressed={paper === n}
                className={control + " aria-pressed:border-accent-violet aria-pressed:bg-pastel-lilac"}
                onClick={() => { setPaper(n); setMessage(""); }}>{n} mm</button>)}
              <button type="button" className={control} disabled={printing || !open || !("usb" in navigator)}
                onClick={() => void testPrinter("usb")}>Uji USB</button>
              <button type="button" className={control} disabled={printing || !open || !("bluetooth" in navigator)}
                onClick={() => void testPrinter("ble")}>Uji Bluetooth</button>
            </div>
            <p className="text-xs leading-relaxed text-ink-secondary">Pilih printer ESC/POS. Jika tombol nonaktif, gunakan cetak browser. Laci dapat dibuka setelah transaksi tunai dikonfirmasi.</p>
            {message && <p role="status" className="text-xs font-semibold">{message}</p>}
          </section>
          <CustomerScreen view={view} />
          <PosRegisterInstall />
          <button type="button" className={control + " w-full"} onClick={() => { dialog.current?.close(); focusScan(); }}>
            <ScanBarcode className="mr-2 inline" size={17} strokeWidth={1.75}/>Siapkan pemindai barcode
          </button>
          <p className="text-xs leading-relaxed text-ink-secondary">Atur pemindai sebagai keyboard dengan akhiran Enter. F2 untuk mencari, F3 untuk favorit, F4 untuk kamera, F7 untuk kalkulator, F8 untuk bayar, Esc untuk kembali.</p>
        </div>
      </dialog>
    </>
  );
}
