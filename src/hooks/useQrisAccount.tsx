"use client";

import { useState } from "react";

type Account = { id: string; name: string; account_type: string; coa_code: string };

// The operations endpoint returns active accounts for the requested outlet only.
export function useQrisAccount<T extends Account>(accounts?: T[]) {
  const [id, setId] = useState("");
  const options = accounts?.filter(a => a.account_type === "qris_settlement" && a.coa_code === "1104") ?? [];
  const account = options.length === 1 ? options[0] : options.find(a => a.id === id);
  const message = options.length
    ? "Pilih rekening settlement QRIS cabang ini."
    : "Minta pemilik menambahkan Settlement QRIS (1104) untuk cabang ini di menu Keuangan.";
  const field = options.length > 1 ? (
    <label className="mb-3 block text-left text-xs font-semibold text-ink-primary">
      Rekening settlement QRIS
      <select className="mt-1 h-10 w-full rounded-control border border-pastel-lilac bg-white px-2"
        value={account?.id ?? ""} onChange={event => setId(event.target.value)}>
        <option value="">Pilih rekening</option>
        {options.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    </label>
  ) : <p className="mb-2 text-xs text-ink-primary" role="status">{account ? `Settlement QRIS · ${account.name}` : message}</p>;
  return { account, field, message };
}
