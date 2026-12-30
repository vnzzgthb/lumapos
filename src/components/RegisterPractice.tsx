"use client";

import { useState } from "react";
import { Coffee, Croissant, CheckCircle2, Minus, Plus, RotateCcw } from "lucide-react";
import Decimal from "decimal.js";
import { formatIDR } from "@/lib/utils";

const products = [
  { title: "Kopi susu", price: 18000, Icon: Coffee, tint: "bg-pastel-lilac" },
  { title: "Roti mentega", price: 12000, Icon: Croissant, tint: "bg-pastel-rose" },
];

// Deliberately separate from the real cart, checkout API and offline queue.
export default function RegisterPractice() {
  const [qty, setQty] = useState([0, 0]);
  const [step, setStep] = useState(0);
  const total = products.reduce(
    (sum, item, i) => sum.plus(new Decimal(item.price).times(qty[i])),
    new Decimal(0),
  );
  const tender = total.div(50000).ceil().times(50000);
  function reset() {
    setStep(0);
    setQty([0, 0]);
  }
  return (
    <section
      id="demo"
      aria-label="Latihan kasir"
      className="rounded-3xl border border-pastel-lilac bg-white p-4 text-left text-sm tabular-nums text-ink-primary shadow-bento sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">Kedai Pagi</h2>
        <span className="rounded-full bg-pastel-periwinkle/40 px-3 py-1 text-xs font-bold">Demo kasir</span>
      </div>
      <p role="status" className="my-3 text-sm leading-relaxed">
        {
          [
            "1 dari 3 · Tambahkan produk dengan tombol +.",
            "2 dari 3 · Periksa pesanan dan uang yang diterima.",
            "3 dari 3 · Nota simulasi selesai.",
          ][step]
        }
      </p>
      <div className="divide-y divide-pastel-lilac border-y border-pastel-lilac">
        {products.map(({ title, price, Icon, tint }, i) =>
          step && !qty[i] ? null : (
            <div className="flex flex-wrap items-center gap-2 py-3" key={title}>
              <span className={`grid size-10 place-items-center rounded-xl ${tint}`}>
                <Icon size={22} strokeWidth={1.75} />
              </span>
              <div className="grow">
                <strong>{title}</strong>
                <p className="mt-0.5 text-xs text-ink-secondary">{formatIDR(price)}</p>
              </div>
              {step === 0 ? (
                <div className="ml-auto flex items-center gap-1">
                  {[-1, 1].map((delta) => (
                    <span className="flex items-center gap-1" key={delta}>
                      {delta === 1 && <strong className="w-5 text-center">{qty[i]}</strong>}
                      <button
                        type="button"
                        aria-label={(delta === 1 ? "Tambah " : "Kurangi ") + title}
                        className="grid size-10 place-items-center rounded-xl bg-pastel-lilac disabled:opacity-40"
                        disabled={delta < 0 ? qty[i] === 0 : qty[i] === 9}
                        onClick={() =>
                          setQty((prev) =>
                            prev.map((n, k) => (k === i ? Math.max(0, Math.min(9, n + delta)) : n)),
                          )
                        }
                      >
                        {delta === 1 ? (
                          <Plus size={17} strokeWidth={1.75} />
                        ) : (
                          <Minus size={17} strokeWidth={1.75} />
                        )}
                      </button>
                    </span>
                  ))}
                </div>
              ) : (
                <strong>
                  {qty[i]} × {formatIDR(price)}
                </strong>
              )}
            </div>
          ),
        )}
      </div>
      <div aria-live="polite" className="flex justify-between gap-2 py-4 text-lg font-bold">
        <span>Total</span>
        {formatIDR(total.toNumber())}
      </div>
      {step > 0 && (
        <div className="mb-4 space-y-2 rounded-xl bg-pastel-lilac/40 p-3">
          <p className="flex justify-between">
            Tunai <b>{formatIDR(tender.toNumber())}</b>
          </p>
          <p className="flex justify-between">
            Kembalian <b>{formatIDR(tender.minus(total).toNumber())}</b>
          </p>
          {step === 2 && (
            <p className="flex items-center gap-2 font-bold">
              <CheckCircle2 size={16} strokeWidth={1.75} /> Lunas · DEMO-001
            </p>
          )}
        </div>
      )}
      <button
        type="button"
        className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-ink-primary px-3 font-bold text-white disabled:bg-pastel-lilac disabled:text-ink-secondary"
        disabled={total.isZero()}
        onClick={() => (step === 2 ? reset() : setStep(step + 1))}
      >
        {step === 2 && <RotateCcw size={16} strokeWidth={1.75} />}
        {["Bayar tunai", "Konfirmasi simulasi", "Ulangi latihan"][step]}
      </button>
      {step === 1 && (
        <button className="mt-2 min-h-10 w-full font-semibold underline" onClick={() => setStep(0)}>
          Ubah pesanan
        </button>
      )}
      <p className="mt-3 text-center text-xs leading-relaxed text-ink-secondary">
        Latihan ini tidak menyimpan transaksi atau mengubah stok toko.
      </p>
    </section>
  );
}
