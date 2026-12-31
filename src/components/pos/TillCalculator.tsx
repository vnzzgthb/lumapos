"use client";

import { useReducer, useRef, type RefObject } from "react";
import Decimal from "decimal.js";
import { Calculator, X } from "lucide-react";

type State = { entry: string; left?: string; operator?: string; replace?: boolean; error?: string };
const initial: State = { entry: "0" };
const labels: Record<string, string> = { "*": "×", "/": "÷", "-": "−", ".": ",", Backspace: "Hapus", Enter: "=" };
const keys = ["C", "Backspace", "±", "/", "7", "8", "9", "*", "4", "5", "6", "-", "1", "2", "3", "+", "0", "00", ".", "="];

function calculate(state: State, key: string): State {
  if (key === "C") return initial;
  if (state.error) state = initial;
  const { entry, left, operator, replace } = state;
  if (/^(\d|00|\.)$/.test(key)) {
    const current = replace ? "0" : entry;
    if (key === "." && current.includes(".")) return state;
    const next = (current + key).replace(/^(-?)0+(?=\d)/, "$1");
    return /^-?\d{1,14}(\.\d{0,6})?$/.test(next) ? { ...state, entry: next, replace: false } : state;
  }
  if (key === "Backspace") {
    if (replace) return operator ? state : initial;
    return { ...state, entry: entry.slice(0, -1).replace(/^-$/, "") || "0" };
  }
  if (key === "±") {
    if (operator && replace) return { ...state, entry: "-0", replace: false };
    return { ...state, entry: entry.startsWith("-") ? entry.slice(1) : "-" + entry, replace: false };
  }
  let result = new Decimal(entry);
  if (left && operator && !replace) {
    const a = new Decimal(left);
    if (operator === "/" && result.isZero()) return { ...initial, error: "Tidak bisa dibagi nol" };
    result = (operator === "+" ? a.plus(result) : operator === "-" ? a.minus(result)
      : operator === "*" ? a.times(result) : a.div(result)).toDecimalPlaces(6);
    if (result.abs().gte("1e14")) return { ...initial, error: "Hasil melebihi 14 digit" };
  }
  const value = result.toFixed();
  return key === "=" ? { entry: value, replace: true }
    : { entry: value, left: value, operator: key, replace: true };
}

function display(value: string) {
  const [whole, fraction] = value.split(".");
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + (fraction === undefined ? "" : "," + fraction);
}

export function TillCalculator({ trigger }: { trigger: RefObject<HTMLButtonElement | null> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  const [state, press] = useReducer(calculate, initial);
  return <>
    <button type="button" ref={trigger} aria-label="Kalkulator kasir" title="Kalkulator kasir (F7)" aria-keyshortcuts="F7"
      className="grid size-11 shrink-0 place-items-center rounded-full bg-pastel-lilac text-accent-violet hover:bg-pastel-lavender"
      onClick={() => { dialog.current?.showModal(); screen.current?.focus(); }}>
      <Calculator size={19} strokeWidth={1.75} />
    </button>
    <dialog ref={dialog} aria-labelledby="calculator-title" onClose={() => press("C")}
      className="m-auto w-[min(92vw,22rem)] rounded-3xl bg-white p-4 text-ink-primary shadow-xl backdrop:bg-ink-primary/30"
      onKeyDown={e => {
        if (e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing || e.key === "Escape") return;
        if (e.key === "Enter" && e.target instanceof HTMLButtonElement) return;
        const key = e.key === "Enter" ? "=" : e.key === "," ? "." : e.key === "Delete" ? "C" : e.key;
        if (keys.includes(key)) { e.preventDefault(); press(key); }
      }}>
      <div className="flex items-center justify-between">
        <h2 id="calculator-title" className="font-bold">Kalkulator kasir</h2>
        <button type="button" aria-label="Tutup kalkulator" onClick={() => dialog.current?.close()}
          className="grid size-10 place-items-center rounded-full bg-pastel-lilac"><X size={18} strokeWidth={1.75} /></button>
      </div>
      <p className="text-xs text-ink-secondary">Perhitungan ini tidak mengubah nota.</p>
      <div ref={screen} tabIndex={0} className="my-3 break-all rounded-2xl bg-pastel-lilac/60 p-3 text-right tabular-nums outline-accent-violet">
        <p className="min-h-5 text-xs text-ink-secondary">{state.left && state.operator && display(state.left) + " " + (labels[state.operator] ?? state.operator)}</p>
        <output className="text-xl font-bold">{state.error || display(state.entry)}</output>
      </div>
      <div className="grid grid-cols-4 gap-2 tabular-nums">
        {keys.map(key => <button key={key} type="button" onClick={() => press(key)}
          className={"min-h-12 rounded-xl text-sm font-bold transition active:scale-95 " + (key === "=" ? "bg-ink-primary text-white"
            : /^[0-9.]/.test(key) ? "bg-pastel-lavender/30" : "bg-pastel-lilac")}>{labels[key] ?? key}</button>)}
      </div>
    </dialog>
  </>;
}
