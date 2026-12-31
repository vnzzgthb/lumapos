"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import type { PaidBill } from "@/components/Subscription";
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api/client";
import { formatIDR } from "@/lib/utils";
import { dateWIB, invoiceNumber, type Statement } from "@/lib/platform/billing";
import { DAY } from "@/lib/platform/licenses";

const PaymentHistory = dynamic(() => import("@/components/Subscription").then(m => m.PaymentHistory));

type Props = { hidden?: boolean; businessId: string; owner: boolean; overview: boolean; data?: Subscription | null; expiryDays: number | null };
type Subscription = { adminWa: string | null; expires_at: string | null; invoices: Statement[] };

export function useOwnerSubscription(businessId: string | null | undefined, owner: boolean) {
  return useQuery({
    queryKey: ["subscription", businessId, owner],
    queryFn: () => apiFetch<Subscription | null>("/api/owner/subscription"),
    enabled: !!businessId && owner, refetchInterval: 60000, retry: 1, gcTime: 0,
  });
}

export function SubscriptionNotice({ businessId, owner, overview, data, expiryDays, hidden = false }: Props) {
  const adminWa = owner && data?.adminWa;
  const bill = data?.invoices.find(i => i.status === "open");
  const [expanded, setExpanded] = useState(false);
  const history = useQuery({
    queryKey: ["owner-payments", businessId],
    enabled: owner && overview && !hidden && expanded,
    queryFn: async () => (await apiFetch<{ history: PaidBill[] }>("/api/renew", { cache: "no-store" })).history,
    retry: false,
    gcTime: 0,
    staleTime: 0,
  });
  const left = data ? (data.expires_at ? Math.ceil((Date.parse(data.expires_at) - Date.now()) / DAY) : null) : expiryDays;
  const message = "Halo Admin LumaPOS, saya ingin memperpanjang langganan" +
    (bill ? " untuk tagihan " + invoiceNumber(bill.number) : "") + ".";
  return <>
    {(bill || (left !== null && left <= 7)) &&
      <section className="flex flex-wrap items-center justify-between gap-2 border-b border-semantic-warn/25 bg-semantic-warnBg px-5 py-3 text-xs font-semibold text-semantic-warn sm:px-7">
        <div className="tabular-nums">
          {bill ? <>
            <strong>Tagihan LumaPOS {invoiceNumber(bill.number)} · {hidden ? "••••" : formatIDR(bill.amount)}</strong>
            <p>{bill.plan_name || "Langganan"} · {bill.days} hari · Jatuh tempo {dateWIB(bill.due_at)}</p>
          </> : <strong>Lisensi usaha tersisa {Math.max(0, left ?? 0)} hari.</strong>}
          <p>{owner ? "Perpanjang sebelum akses kasir berakhir. Hubungi admin jika perlu bantuan." : "Hubungi pemilik usaha untuk perpanjangan."}</p>
        </div>
        {adminWa && <a href={`https://wa.me/${adminWa}?text=${encodeURIComponent(message)}`}
          target="_blank" rel="noopener noreferrer" className="rounded-full bg-white px-3 py-2 font-bold text-accent-violet shadow-sm">
          Perpanjang via WA Admin
        </a>}
      </section>}
    {owner && (overview || bill || (left!==null&&left<=7)) && <div className="flex flex-wrap items-center gap-x-4 px-5 py-2 text-xs">
      <a href="/renew" className="inline-flex min-h-10 items-center rounded-control bg-pastel-lilac px-4 font-bold text-accent-violet">Perpanjang langganan</a>
      {overview && !hidden && <EmailPreference businessId={businessId} />}
    </div>}
    {owner && overview && !hidden && data?.invoices.some(i => i.status === "paid") &&
      <details onToggle={event => setExpanded(event.currentTarget.open)} className="bg-pastel-lilac/50 px-5 py-3 text-xs tabular-nums text-ink-primary">
        <summary className="cursor-pointer font-bold">Riwayat langganan LumaPOS{data?.expires_at && " · Aktif hingga " + dateWIB(data.expires_at)}</summary>
        {expanded && (history.isError ? <a href="/renew" className="block py-3 underline">Buka riwayat di halaman langganan</a>
          : history.data ? <PaymentHistory history={history.data}/> : <p role="status">Memuat bukti pembayaran…</p>)}
      </details>}
  </>;
}

function EmailPreference({ businessId }: { businessId: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const endpoint = "/api/owner/email";
  const query = useQuery({
    queryKey: ["owner-email", businessId], queryFn: () => apiFetch<{ enabled: boolean } | null>(endpoint),
    retry: 1, gcTime: 0, refetchOnMount: "always",
  });
  if (!query.data) return null;
  const enabled = query.data.enabled;
  async function change() {
    setBusy(true);
    setError(false);
    try {
      await apiFetch(endpoint, { method: "POST", body: JSON.stringify({ enabled: !enabled }) });
      if ((await query.refetch()).isError) setError(true);
    } catch { setError(true); }
    finally { setBusy(false); }
  }
  return <div>
    <label className="flex min-h-11 cursor-pointer items-center gap-2">
      <input type="checkbox" className="size-4 accent-accent-violet" checked={enabled} disabled={busy} onChange={change} />
      Terima promo LumaPOS melalui email
    </label>
    {error && <p role="alert">Pilihan belum dapat dikonfirmasi. Muat ulang dan coba lagi.</p>}
  </div>;
}
