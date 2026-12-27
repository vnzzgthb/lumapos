"use client";

import { useState } from "react";

type Account = { id: string; name: string; account_type: string; coa_code: string };

// The operations endpoint returns active accounts for the requested outlet only.
export function useQrisAccount<T extends Account>(accounts?: T[]) {
  return usePaymentAccount(
    accounts?.filter(a => a.account_type === "qris_settlement" && a.coa_code === "1104") ?? [],
    "Rekening settlement QRIS",
    "Minta pemilik menambahkan Settlement QRIS (1104) untuk cabang ini di menu Keuangan."
  );
}

export function useBankAccount<T extends Account>(accounts?: T[]) {
  return usePaymentAccount(
    accounts?.filter(a => (a.account_type === "bank" && a.coa_code === "1103") ||
      (a.account_type === "edc_settlement" && a.coa_code === "1104")) ?? [],
    "Rekening bank atau EDC",
    "Minta pemilik menambahkan rekening bank atau EDC cabang ini di menu Keuangan."
  );
}

function usePaymentAccount<T extends Account>(options: T[], label: string, missing: string) {
  const [id, setId] = useState("");
  const account = options.length === 1 ? options[0] : options.find(a => a.id === id);
  const message = options.length ? `Pilih ${label.toLowerCase()} cabang ini.` : missing;
  const field = options.length > 1 ? (
    <label className="mb-3 block text-left text-xs font-semibold text-ink-primary">
      {label}
      <select className="mt-1 h-10 w-full rounded-control border border-pastel-lilac bg-white px-2"
        value={account?.id ?? ""} onChange={event => setId(event.target.value)}>
        <option value="">Pilih rekening</option>
        {options.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    </label>
  ) : <p className="mb-2 text-xs text-ink-primary" role="status">{account ? `${label} · ${account.name}` : message}</p>;
  return { account, field, message };
}
