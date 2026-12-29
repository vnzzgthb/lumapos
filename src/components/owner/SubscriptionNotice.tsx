"use client";

import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api/client";
import { formatIDR } from "@/lib/utils";
import { dateWIB, invoiceNumber, type Statement } from "@/lib/platform/billing";
import { DAY } from "@/lib/platform/licenses";

type Props = { businessId: string; owner: boolean; overview: boolean; adminWa: string; expiryDays: number | null };
type Subscription = { expires_at: string | null; invoices: Statement[] };

export function SubscriptionNotice({ businessId, owner, overview, adminWa, expiryDays }: Props) {
  const { data } = useQuery({
    queryKey: ["subscription", businessId, owner],
    queryFn: () => apiFetch<Subscription | null>("/api/owner/subscription"),
    enabled: owner, refetchInterval: 60000, retry: 1,
  });
  const bill = data?.invoices.find(i => i.status === "open");
  const history = data?.invoices.filter(i => i.status === "paid") ?? [];
  const left = data ? (data.expires_at ? Math.ceil((Date.parse(data.expires_at) - Date.now()) / DAY) : null) : expiryDays;
  const message = "Halo Admin LumaPOS, saya ingin memperpanjang langganan" +
    (bill ? " untuk tagihan " + invoiceNumber(bill.number) : "") + ".";
  return <>
    {(bill || (left !== null && left <= 7)) &&
      <section className="flex flex-wrap items-center justify-between gap-2 border-b border-semantic-warn/25 bg-semantic-warnBg px-5 py-3 text-xs font-semibold text-semantic-warn sm:px-7">
        <div className="tabular-nums">
          {bill ? <>
            <strong>Tagihan LumaPOS {invoiceNumber(bill.number)} · {formatIDR(bill.amount)}</strong>
            <p>{bill.plan_name || "Langganan"} · {bill.days} hari · Jatuh tempo {dateWIB(bill.due_at)}</p>
          </> : <strong>Lisensi usaha tersisa {Math.max(0, left ?? 0)} hari.</strong>}
          <p>Hubungi admin LumaPOS untuk perpanjangan sebelum akses kasir berakhir.</p>
        </div>
        {adminWa && <a href={`https://wa.me/${adminWa}?text=${encodeURIComponent(message)}`}
          target="_blank" rel="noopener noreferrer" className="rounded-full bg-white px-3 py-2 font-bold text-accent-violet shadow-sm">
          Perpanjang via WA Admin
        </a>}
      </section>}
    {owner && (overview || bill || (left!==null&&left<=7)) && <div className="px-5 py-2 text-xs">
      <a href="/renew" className="inline-flex min-h-10 items-center rounded-control bg-pastel-lilac px-4 font-bold text-accent-violet">Perpanjang langganan</a>
    </div>}
    {overview && history.length > 0 &&
      <details className="bg-pastel-lilac/50 px-5 py-3 text-xs tabular-nums text-ink-primary">
        <summary className="cursor-pointer font-bold">Riwayat langganan LumaPOS{data?.expires_at && " · Aktif hingga " + dateWIB(data.expires_at)}</summary>
        {history.map(item => <p key={item.number} className="mt-2">{invoiceNumber(item.number)} · {item.days} hari · {formatIDR(item.amount)} · Lunas {dateWIB(item.closed_at!)}</p>)}
      </details>}
  </>;
}
