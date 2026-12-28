"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { QRCodeSVG } from "qrcode.react";
import type { QrisDisplay } from "@/lib/pos/nativeQris";
import { Monitor } from "lucide-react";
import { formatIDR } from "@/lib/utils";

export type CustomerView = {
  outlet: string;
  qris?: QrisDisplay | null;
  lines: { name: string; qty: number; amount: number }[];
  total: number;
  state: "cart" | "pending" | "confirmed";
  change: number;
};

// Render only customer-facing fields in a second window, never in a public URL.
export function CustomerScreen({ view }: { view: CustomerView }) {
  const [screen, setScreen] = useState<Window | null>(null);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    if (!screen) return;
    const close = () => screen.close();
    const reset = () => setScreen(null);
    screen.addEventListener("pagehide", reset);
    window.addEventListener("pagehide", close);
    return () => {
      screen.removeEventListener("pagehide", reset);
      window.removeEventListener("pagehide", close);
      close();
    };
  }, [screen]);

  function toggle() {
    if (screen) {
      setScreen(null);
      return;
    }
    const popup = window.open("", "_blank", "popup,width=820,height=680");
    setBlocked(!popup);
    if (!popup) return;
    popup.opener = null;
    popup.document.title = "LumaPOS · Layar pelanggan";
    popup.document.documentElement.lang = "id";
    setScreen(popup);
  }
  return (
    <>
      <button type="button" className="flex min-h-11 w-full items-center justify-center gap-2 rounded-control bg-pastel-lilac font-semibold"
        onClick={toggle} aria-pressed={!!screen}>
        <Monitor size={18} strokeWidth={1.75} />{screen ? "Tutup layar pelanggan" : "Buka layar pelanggan"}
      </button>
      {blocked && <p role="alert">Izinkan jendela pop-up untuk menampilkan pesanan.</p>}
      {screen && !screen.closed && createPortal(
        <main>
          <style>{`
            *{box-sizing:border-box} body{margin:0;font:clamp(16px,2.6vw,28px) system-ui;color:#1F1D36;background:#F4E7F8;font-variant-numeric:tabular-nums}
            main{display:flex;flex-direction:column;height:100dvh;padding:4vw;gap:1em}
            header{font-weight:700;overflow-wrap:anywhere} section{flex:1;overflow:auto;border-radius:1em;background:white;padding:1em}
            article,footer{display:flex;justify-content:space-between;gap:1em;align-items:center;flex-wrap:wrap}
            article{padding:.75em 0;border-bottom:1px solid #F4E7F8} span{overflow-wrap:anywhere} small{color:#6B6885}
            footer{background:#1F1D36;color:white;border-radius:1em;padding:1em} strong{font-size:1.45em}
          `}</style>
          <header>LumaPOS · {view.outlet}</header>
          {view.qris && view.state === "cart" ? (
            <section style={{textAlign:"center",display:"flex",flexDirection:"column",alignItems:"center",gap:8}}>
              <b>{view.qris.merchant} · {view.qris.city}</b>
              <QRCodeSVG title="QRIS nominal pelanggan" value={view.qris.code} marginSize={4} level="M"
                size={340} style={{width:"min(100%, 45vh)",height:"auto",flexShrink:0}} />
              <small>Pastikan nama dan nominal sesuai sebelum membayar.</small>
            </section>
          ) : <section>
            {view.lines.length === 0 && <h1>Selamat datang</h1>}
            {view.lines.map((line,i) => <article key={i}>
              <span><small>{line.qty} × </small>{line.name}</span><b>{formatIDR(line.amount)}</b>
            </article>)}
          </section>}
          <footer aria-live="polite">
            <span>{view.qris ? "Bayar dengan QRIS" : view.state === "pending" ? "Menunggu konfirmasi" : view.state === "confirmed" ? "Transaksi tercatat" : "Total pesanan"}</span>
            <strong>{formatIDR(view.qris?.amount ?? view.total)}</strong>
            {view.state === "confirmed" && view.change > 0 && <span>Kembalian {formatIDR(view.change)}</span>}
          </footer>
        </main>, screen.document.body)}
    </>
  );
}
