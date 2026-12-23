'use client';

import Decimal from "decimal.js";
import { Minus, Plus, RotateCcw } from "lucide-react";
import { formatIDR } from "@/lib/utils";

export const IDR_DENOMINATIONS = [100000, 50000, 20000, 10000, 5000, 2000, 1000, 500, 200, 100] as const;

interface DenominationCalculatorProps {
  counts: Record<string, number>;
  onChange: (next: Record<string, number>, total: number) => void;
}

export function computeDenominationTotal(counts: Record<string, number>): number {
  let acc = new Decimal(0);
  for (const denom of IDR_DENOMINATIONS) {
    const qty = counts[String(denom)] ?? 0;
    if (qty > 0) {
      acc = acc.plus(new Decimal(denom).times(qty));
    }
  }
  return acc.toNumber();
}

export function DenominationCalculator({ counts, onChange }: DenominationCalculatorProps) {
  const updateCount = (denom: number, nextQty: number) => {
    const safeQty = Math.max(0, Math.floor(nextQty || 0));
    const updated = { ...counts, [String(denom)]: safeQty };
    onChange(updated, computeDenominationTotal(updated));
  };

  const resetAll = () => {
    onChange({}, 0);
  };

  const grandTotal = computeDenominationTotal(counts);

  return (
    <div className="rounded-2xl border border-pastel-lilac bg-white/80 p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <p className="text-xs font-bold text-ink-primary">Kalkulator Pecahan Uang Fisik</p>
          <p className="text-[11px] text-ink-secondary">
            Hitung lembar uang kertas &amp; koin di laci kas secara presisi
          </p>
        </div>
        <button
          type="button"
          onClick={resetAll}
          className="inline-flex items-center gap-1 rounded-full border border-pastel-lilac bg-white px-2.5 py-1 text-[11px] font-semibold text-ink-secondary transition hover:border-pastel-lavender hover:text-accent-violet"
        >
          <RotateCcw className="h-3 w-3" strokeWidth={1.75} />
          <span>Reset</span>
        </button>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {IDR_DENOMINATIONS.map((denom) => {
          const qty = counts[String(denom)] ?? 0;
          const subtotal = denom * qty;
          return (
            <div
              key={denom}
              className="flex items-center justify-between gap-2 rounded-xl border border-pastel-lilac/80 bg-white/95 px-3 py-2"
            >
              <div className="min-w-0">
                <p className="text-xs font-bold text-ink-primary tabular-nums">
                  {formatIDR(denom)}
                </p>
                <p className="text-[10px] text-ink-muted tabular-nums">
                  = {formatIDR(subtotal)}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => updateCount(denom, qty - 1)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-pastel-lilac bg-pastel-lilac/35 text-ink-primary transition hover:bg-pastel-lilac"
                >
                  <Minus className="h-3.5 w-3.5" strokeWidth={2} />
                </button>
                <input
                  type="number"
                  min={0}
                  value={qty || ""}
                  placeholder="0"
                  onChange={(e) => updateCount(denom, Number(e.target.value))}
                  className="h-8 w-12 rounded-lg border border-pastel-lilac bg-white text-center text-xs font-bold text-ink-primary tabular-nums focus:border-accent-violet focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => updateCount(denom, qty + 1)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-pastel-lilac bg-pastel-lilac/35 text-ink-primary transition hover:bg-pastel-lilac"
                >
                  <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-3 flex items-center justify-between rounded-xl bg-pastel-lilac/55 px-3.5 py-2.5">
        <span className="text-xs font-semibold text-ink-secondary">Total Hitungan Fisik</span>
        <span className="text-sm font-bold text-accent-violet tabular-nums">
          {formatIDR(grandTotal)}
        </span>
      </div>
    </div>
  );
}
