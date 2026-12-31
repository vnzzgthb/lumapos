"use client";

import { useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Coffee,
  Croissant,
  Minus,
  Plus,
  RotateCcw,
  ScanBarcode,
  ShoppingBasket,
  Milk,
  Package,
  WashingMachine,
  Shirt,
  Wrench,
  Droplet,
  type LucideIcon,
} from "lucide-react";
import Decimal from "decimal.js";
import { formatIDR } from "@/lib/utils";

type Item = { title: string; price: number; Icon: LucideIcon; stock?: number; unit?: string };
type Example = {
  label: string;
  name: string;
  Icon: LucideIcon;
  items: Item[];
  hint: string;
  result: string;
  receipt: string;
};
const examples: Example[] = [
  {
    label: "Kedai",
    name: "Kedai Pagi",
    Icon: Coffee,
    receipt: "DEMO-001",
    hint: "Tambahkan minuman dan roti. Coba ubah ukuran kopi.",
    items: [
      { title: "Kopi susu", price: 18000, Icon: Coffee },
      { title: "Roti mentega", price: 12000, Icon: Croissant },
    ],
    result: "Pesanan siap dibuat.",
  },
  {
    label: "Ritel",
    name: "Toko Rukun",
    Icon: ShoppingBasket,
    receipt: "DEMO-002",
    hint: "Coba pindai susu atau tambahkan barang. Perhatikan sisa stok.",
    items: [
      { title: "Susu segar", price: 15000, Icon: Milk, stock: 3 },
      { title: "Sereal", price: 25000, Icon: Package, stock: 5 },
    ],
    result: "Sisa stok simulasi sudah disesuaikan.",
  },
  {
    label: "Laundry",
    name: "Binatu Bersih",
    Icon: WashingMachine,
    receipt: "DEMO-003",
    hint: "Tambahkan berat cucian per kilogram atau jumlah kemeja.",
    items: [
      { title: "Cuci lipat", price: 8000, Icon: WashingMachine, unit: "kg" },
      { title: "Setrika kemeja", price: 5000, Icon: Shirt, unit: "helai" },
    ],
    result: "Cucian masuk antrean.",
  },
  {
    label: "Bengkel",
    name: "Bengkel Maju",
    Icon: Wrench,
    receipt: "DEMO-004",
    hint: "Gabungkan ongkos servis dan barang dalam satu nota.",
    items: [
      { title: "Jasa servis", price: 35000, Icon: Wrench },
      { title: "Oli mesin", price: 45000, Icon: Droplet, stock: 4 },
    ],
    result: "Pekerjaan masuk antrean servis.",
  },
];

// Each example owns an isolated cart. No checkout, hardware or offline queue is used.
export default function RegisterPractice({ signup }: { signup?: boolean }) {
  const [example, select] = useState(examples[0]);
  return (
    <section
      id="demo"
      aria-label="Latihan kasir"
      className="min-w-0 rounded-3xl border border-pastel-lilac bg-white p-4 text-left text-sm tabular-nums text-ink-primary shadow-bento sm:p-6"
    >
      <div
        role="group"
        aria-label="Jenis usaha demo"
        className="grid grid-cols-2 gap-1 rounded-2xl bg-pastel-lilac/60 p-1 min-[440px]:grid-cols-4 md:grid-cols-2 xl:grid-cols-4"
      >
        {examples.map((item) => (
          <button
            key={item.label}
            type="button"
            aria-pressed={example === item}
            onClick={() => select(item)}
            className="flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl px-1 py-2 text-xs font-semibold transition hover:bg-white/60 aria-pressed:bg-ink-primary aria-pressed:text-white"
          >
            <item.Icon size={18} strokeWidth={1.75} />
            {item.label}
          </button>
        ))}
      </div>
      <PracticeOrder key={example.label} example={example} signup={signup} />
    </section>
  );
}

// Reinitialize quantities on business changes.
function PracticeOrder({ example, signup }: { example: Example; signup?: boolean }) {
  const [qty, setQty] = useState([0, 0]);
  const [step, setStep] = useState(0);
  const [large, setLarge] = useState(false);
  const products = example.items.map((item, i) =>
    i === 0 && large ? { ...item, price: 23000, title: "Kopi susu besar" } : item,
  );
  const total = products.reduce(
    (sum, item, i) => sum.plus(new Decimal(item.price).times(qty[i])),
    new Decimal(0),
  );
  const tender = total.div(50000).ceil().times(50000);
  function change(index: number, delta: number) {
    const limit = products[index].stock ?? 9;
    setQty((prev) => prev.map((n, i) => (i === index ? Math.max(0, Math.min(limit, n + delta)) : n)));
  }
  function reset() {
    setStep(0);
    setQty([0, 0]);
    setLarge(false);
  }
  return (
    <>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">{example.name}</h2>
        <span className="rounded-full bg-pastel-periwinkle/40 px-3 py-1 text-xs font-bold">Demo kasir</span>
      </div>
      <p role="status" className="my-3 text-sm leading-relaxed">
        {
          [
            "1 dari 3 · " + example.hint,
            "2 dari 3 · Periksa pesanan dan uang yang diterima.",
            "3 dari 3 · " + example.result,
          ][step]
        }
      </p>
      {step === 0 && example.label === "Kedai" && (
        <label className="mb-3 flex min-h-10 cursor-pointer items-center gap-2 text-xs font-semibold">
          <input
            className="size-4 accent-accent-violet"
            type="checkbox"
            checked={large}
            onChange={(e) => setLarge(e.target.checked)}
          />
          Kopi ukuran besar (+{formatIDR(5000)})
        </label>
      )}
      {step === 0 && example.label === "Ritel" && (
        <button
          type="button"
          disabled={qty[0] === products[0].stock}
          onClick={() => change(0, 1)}
          className="mb-3 flex min-h-11 items-center gap-2 rounded-xl bg-pastel-periwinkle/40 px-3 text-xs font-bold disabled:opacity-50"
        >
          <ScanBarcode size={18} strokeWidth={1.75} />
          {qty[0] === products[0].stock ? "Semua susu di keranjang" : "Simulasikan pindai susu"}
        </button>
      )}
      <div className="divide-y divide-pastel-lilac border-y border-pastel-lilac">
        {products.map(({ title, price, Icon, stock, unit }, i) =>
          step && !qty[i] ? null : (
            <div className="flex flex-wrap items-center gap-2 py-3" key={i}>
              <span
                className={`hidden size-10 place-items-center rounded-xl min-[420px]:grid md:hidden lg:grid ${i ? "bg-pastel-rose" : "bg-pastel-lilac"}`}
              >
                <Icon size={22} strokeWidth={1.75} />
              </span>
              <div className="min-w-24 flex-1">
                <strong>{title}</strong>
                <p className="mt-0.5 text-xs text-ink-secondary">
                  {formatIDR(price)}
                  {unit && " / " + unit}
                </p>
                {stock !== undefined && <p className="text-xs font-medium">Sisa {stock - qty[i]}</p>}
              </div>
              {step === 0 ? (
                <div className="ml-auto flex items-center gap-1">
                  {[-1, 1].map((delta) => (
                    <span className="flex items-center gap-1" key={delta}>
                      {delta === 1 && (
                        <strong className="min-w-5 text-center">
                          {qty[i]}
                          {unit && " " + unit}
                        </strong>
                      )}
                      <button
                        type="button"
                        aria-label={(delta === 1 ? "Tambah " : "Kurangi ") + title}
                        className="grid size-10 place-items-center rounded-xl bg-pastel-lilac transition hover:bg-pastel-lavender/60 disabled:opacity-40"
                        disabled={delta < 0 ? qty[i] === 0 : qty[i] === (stock ?? 9)}
                        onClick={() => change(i, delta)}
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
                  {qty[i]}
                  {unit && " " + unit} × {formatIDR(price)}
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
              <CheckCircle2 size={16} strokeWidth={1.75} /> Lunas · {example.receipt}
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
      {step === 2 && signup !== undefined && (
        <a href={signup ? "#paket" : "#galeri"}
          className="mt-2 flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-pastel-lilac font-bold text-ink-primary transition hover:bg-pastel-lavender/60">
          {signup ? "Lihat paket LumaPOS" : "Lihat tampilan aplikasi"} <ArrowRight size={17} strokeWidth={1.75} />
        </a>
      )}
      {step === 1 && (
        <button className="mt-2 min-h-10 w-full font-semibold underline" onClick={() => setStep(0)}>
          Ubah pesanan
        </button>
      )}
      <p className="mt-3 text-center text-xs leading-relaxed text-ink-secondary">
        Latihan ini tidak menyimpan transaksi atau mengubah stok toko.
      </p>
    </>
  );
}
