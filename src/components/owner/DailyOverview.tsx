"use client";

import { useContext, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Eye, EyeOff, Target } from "lucide-react";
import Decimal from "decimal.js";
import { useOwnerFilterStore, useOwnerSession } from "@/hooks/useOwnerLiveData";
import { useDeviceList } from "@/hooks/useDeviceList";
import { lumaposApi } from "@/lib/api/client";
import { formatIDR } from "@/lib/utils";
import { DashboardPrivacy } from "./OwnerShortcuts";

const timeZone = "Asia/Jakarta";
const button = "inline-flex min-h-10 items-center justify-center gap-2 rounded-control bg-pastel-lilac px-3 text-xs font-semibold hover:bg-pastel-lavender";
const valid = /^[1-9]\d{0,13}$/;

function TargetProgress({ scope, branch }: { scope: string; branch: string }) {
  const { me } = useOwnerSession();
  const { selectedOutletId, today } = useOwnerFilterStore();
  const { ids, ready, save, temporary } = useDeviceList("lumapos:target:" + scope);
  const [draft, setDraft] = useState<string | null>(null);
  const amount = valid.test(ids[0]) ? ids[0] : "";
  // Keep the daily figure independent of historical report filters.
  const query = useQuery({
    queryKey: ["owner-overview", me?.businessId, selectedOutletId, today, today, me?.userId],
    queryFn: () => lumaposApi.getOwnerOverview({
      outletId: selectedOutletId || undefined, startDate: today, endDate: today,
    }) as Promise<{ kpis?: { net_sales?: number | string } }>,
    enabled: Boolean(amount && me?.businessId),
    refetchOnMount: "always",
  });
  if (!ready) return null;
  const sales = query.data?.kpis?.net_sales;
  const percent = amount && sales != null && !query.isError
    ? new Decimal(sales).times(100).div(amount).toDecimalPlaces(2) : null;
  return <div className="min-w-0 space-y-2 text-xs tabular-nums">
    {draft !== null ? <form className="space-y-2" onSubmit={event => {
      event.preventDefault();
      if (valid.test(draft)) { save([draft]); setDraft(null); }
    }}>
      <label className="block font-semibold" htmlFor="daily-target">Target omzet harian (Rp)</label>
      <p className="break-words text-ink-secondary">{branch} · Tersimpan di peramban ini. Masukkan 1–14 digit tanpa titik.</p>
      <div className="flex flex-wrap gap-2">
        <input id="daily-target" inputMode="numeric" value={draft} onChange={e => setDraft(e.target.value)}
          className="min-h-10 w-36 rounded-control border border-pastel-lavender bg-white px-2" />
        <button type="submit" className={button} disabled={!valid.test(draft)}>Simpan target</button>
        <button type="button" className="min-h-10 px-2" onClick={() => setDraft(null)}>Batal</button>
        {amount && <button type="button" className="min-h-10 px-2 underline" onClick={() => { save([]); setDraft(null); }}>Hapus target</button>}
      </div>
    </form> : <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 break-words">
          <p className="font-semibold">Target penjualan bersih hari ini</p>
          <p className="mt-1 text-ink-secondary">{branch} · WIB</p>
        </div>
        <button type="button" className={button} onClick={() => setDraft(amount)}>
          <Target size={16} strokeWidth={1.75} />{amount ? "Ubah target" : "Atur target"}
        </button>
      </div>
      {amount && (percent && sales != null ? <>
        <p className="break-words font-semibold">{formatIDR(Number(sales))} dari {formatIDR(Number(amount))} · {percent.toNumber().toLocaleString("id-ID")}%</p>
        <progress className="block h-2 w-full accent-accent-violet" aria-label="Progres target harian" max={100}
          value={percent.clamp(0, 100).toNumber()} />
      </> : <p role="status">{query.isFetching ? "Memuat penjualan…" : "Penjualan hari ini belum tersedia."}</p>)}
    </>}
    {temporary && <p role="status">Penyimpanan peramban tidak tersedia. Target hanya sementara.</p>}
  </div>;
}

export function DailyOverview({ updated, refreshing, branch }: { updated: number; refreshing: boolean; branch: string }) {
  const { hidden, toggle } = useContext(DashboardPrivacy);
  const { demoMode, me } = useOwnerSession();
  const { selectedOutletId } = useOwnerFilterStore();
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" }).format());
  const greeting = hour < 4 || hour >= 18 ? "malam" : hour < 11 ? "pagi" : hour < 15 ? "siang" : "sore";
  const name = me?.fullName?.trim().split(/\s+/)[0];
  const scope = !demoMode && me?.businessId && me.userId
    ? [me.businessId, me.userId, me.role, me.outletId || "central", selectedOutletId || "all"].join(":") : "";
  return <section aria-label="Ringkasan harian" className="bento-card grid items-center gap-4 p-4 text-ink-primary xl:grid-cols-2">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <h2 className="break-words font-bold">Selamat {greeting}{name && ", " + name}</h2>
        <p className="mt-1 text-xs tabular-nums text-ink-secondary">{demoMode ? "Data contoh" : refreshing ? "Memperbarui dasbor…"
          : updated ? "Diperbarui " + new Date(updated).toLocaleTimeString("id-ID", { timeZone }) + " WIB" : "Memuat dasbor…"}</p>
      </div>
      <button type="button" aria-label="Mode privasi dasbor" aria-pressed={hidden} onClick={toggle} className={button}>
        {hidden ? <Eye size={16} strokeWidth={1.75} /> : <EyeOff size={16} strokeWidth={1.75} />}
        {hidden ? "Tampilkan nominal" : "Sembunyikan nominal"}
      </button>
    </div>
    {hidden ? <p className="text-xs text-ink-secondary">Nominal, rekening dan grafik disembunyikan di dasbor ini.</p>
      : scope && <TargetProgress key={scope} scope={scope} branch={branch} />}
  </section>;
}
