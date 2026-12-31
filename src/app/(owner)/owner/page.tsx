'use client';

import { useContext, useMemo, useState } from "react";
import { DailyOverview } from "@/components/owner/DailyOverview";
import { DashboardPrivacy } from "@/components/owner/OwnerShortcuts";
import { Term, useBeginner } from "@/components/owner/Beginner";
import { useActiveOutlets } from "@/components/owner/FilterScope";
import { StartGuide, type SetupStatus } from "@/components/owner/StartGuide";
import Decimal from "decimal.js";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  Wallet,
  TrendingUp,
  ArrowDownCircle,
  LineChart,
  Activity,
  ArrowUpRight,
  ArrowDownRight,
  Plus,
  CreditCard,
  AlertTriangle,
  PackageCheck,
  ShoppingCart,
  Package,
  WalletCards,
  ChartColumn,
} from "lucide-react";
import { DEMO_OWNER_OVERVIEW } from "@/lib/demoData";
import { lumaposApi } from "@/lib/api/client";
import { useOwnerFilterStore, useOwnerSession } from "@/hooks/useOwnerLiveData";
import { formatIDR } from "@/lib/utils";
import { bentoCardVariants, bentoContainerVariants } from "@/lib/motion/presets";
import { AnimatedNumber } from "@/components/motion/AnimatedNumber";
import dynamic from "next/dynamic";

// Beginner mode does not render charts. Load the chart bundle only on demand.
const loadCharts = () => import("@/components/charts/OwnerCharts");
const PastelSplineChart = dynamic(() => loadCharts().then(m => m.PastelSplineChart),
  { ssr: false, loading: () => <div className="h-[220px]" aria-busy="true" /> });
const PastelDonutChart = dynamic(() => loadCharts().then(m => m.PastelDonutChart),
  { ssr: false, loading: () => <div className="h-[176px]" aria-busy="true" /> });
const PastelCashFlowBars = dynamic(() => loadCharts().then(m => m.PastelCashFlowBars),
  { ssr: false, loading: () => <div className="h-[184px]" aria-busy="true" /> });

const DONUT_SWATCHES = ["#7C5CBF", "#C8A8E9", "#C3C7F4", "#E3AADD", "#F6BCBA"];
const WATCHLIST_SWATCHES = ["#C8A8E9", "#E3AADD", "#C3C7F4", "#F6BCBA", "#F2DDDC"];

interface RawOverviewResponse {
  health?: { discrepancies: number; reversals: number; repeated: number };
  setup?: SetupStatus | null;
  kpis?: {
    total_balance?: number | string;
    net_sales?: number | string;
    net_sales_delta_pct?: number | string;
    total_cost_opex?: number | string;
    opex_delta_pct?: number | string;
    net_profit?: number | string;
    net_profit_delta_pct?: number | string;
    net_cash_flow?: number | string;
    cash_flow_delta_pct?: number | string;
  };
  balance_series?: { date: string; revenue: number | string; gross_profit: number | string }[];
  category_breakdown?: {
    category_name: string;
    color_token?: string | null;
    amount: number | string;
  }[];
  recent_transactions?: {
    id: string;
    title: string;
    amount: number | string;
    direction: "in" | "out";
    order_type?: string;
    created_at?: string;
  }[];
  financial_accounts?: {
    id: string;
    name: string;
    account_type: string;
    account_number?: string | null;
    current_balance: number | string;
  }[];
  watchlist_products?: {
    top_selling?: { id: string; name: string; qty_sold: number | string; revenue: number | string }[];
    low_stock?: {
      id: string;
      balance_id?: string;
      outlet_name?: string | null;
      name: string;
      qty_on_hand: number | string;
      reorder_point: number | string;
    }[];
  };
  cash_flow_bars?: { date: string; inflow: number | string; outflow: number | string }[];
  active_shifts?: {
    id: string;
    outlet_id: string;
    outlet_name: string;
    cashier_name: string;
    opening_cash: string | number;
    cash_sales: string | number;
    cash_in: string | number;
    cash_out: string | number;
    estimated_drawer_cash: string | number;
    orders_count: number;
    opened_at: string;
  }[];
  live_operations?: {
    kds_pending_count: number;
    jobs_pending_count: number;
    kds_orders: {
      id: string;
      invoice_number: string;
      order_type: string;
      table_number: string | null;
      kds_status: string;
      created_at: string;
      items_summary: string | null;
    }[];
    service_jobs: {
      id: string;
      job_number: string;
      object_label: string;
      status: string;
      created_at: string;
    }[];
  };
}

function shortDateLabel(dateStr: string): string {
  const parsed = new Date(`${String(dateStr).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return String(dateStr);
  return parsed.toLocaleDateString("id-ID", { day: "2-digit", month: "short" });
}

export default function OwnerOverviewPage() {
  const [chartMetric, setChartMetric] = useState<"revenue" | "gross_profit">("revenue");
  const [watchlistTab, setWatchlistTab] = useState<"top" | "low" | "ops">("top");
  const [activeCardIdx, setActiveCardIdx] = useState(0);
  const { hidden } = useContext(DashboardPrivacy);
  const mask = "••••";
  const money = (amount: number) => hidden ? mask : formatIDR(amount);
  const { demoMode, me, meLoading } = useOwnerSession();
  const { selectedOutletId, startDate, endDate, setSelectedOutletId } = useOwnerFilterStore();
  const outlets = useActiveOutlets();

  const overviewQuery = useQuery({
    queryKey: ["owner-overview", me?.businessId, selectedOutletId, startDate, endDate, me?.userId],
    refetchOnMount: "always",
    queryFn: () =>
      lumaposApi.getOwnerOverview({
        outletId: selectedOutletId || undefined,
        startDate,
        endDate,
      }) as Promise<RawOverviewResponse>,
    enabled: !demoMode && Boolean(me?.businessId),
  });

  const beginner = useBeginner();
  const setup = overviewQuery.data?.setup;
  const guide = !demoMode && me?.role === "owner" && (setup
    ? <StartGuide key={setup.outlet_id} status={setup} scope={me.businessId + ":" + me.userId} />
    : !selectedOutletId && overviewQuery.isSuccess && beginner && outlets.length > 1
      ? <details className="rounded-2xl border border-pastel-lilac bg-white/70 px-4 text-sm">
          <summary className="cursor-pointer py-3 font-semibold">Panduan awal per cabang</summary>
          <p className="pb-2 text-xs leading-relaxed">Pilih cabang untuk melihat progres dan memfilter dasbor. Panduan selesai setelah penjualan pertama.</p>
          <div className="flex flex-wrap gap-2 pb-3">
            {outlets.map(o => <button key={o.id} type="button" onClick={() => setSelectedOutletId(o.id)}
              className="min-h-11 max-w-full break-words rounded-xl bg-pastel-lilac px-3 font-semibold">{o.name}</button>)}
          </div>
        </details>
      : null);

  const data = useMemo(() => {
    if (demoMode) return DEMO_OWNER_OVERVIEW;
    const raw = overviewQuery.data;
    if (!raw) {
      return {
        kpis: {
          total_balance: 0,
          total_balance_delta: 0,
          net_sales: 0,
          net_sales_delta: 0,
          total_cost_opex: 0,
          opex_delta: 0,
          net_profit: 0,
          net_profit_delta: 0,
          net_cash_flow: 0,
          cash_flow_delta: 0,
        },
        balance_series: [],
        category_breakdown: [],
        recent_transactions: [],
        financial_accounts: [],
        top_products: [],
        low_stock: [],
        cash_flow_bars: [],
      };
    }

    const catRows = raw.category_breakdown ?? [];
    const catTotal = catRows.reduce((s, c) => s + Number(c.amount ?? 0), 0);
    const salesDelta = Number(raw.kpis?.net_sales_delta_pct ?? 0);
    const opexDelta = Number(raw.kpis?.opex_delta_pct ?? 0);
    const profitDelta = Number(raw.kpis?.net_profit_delta_pct ?? 0);
    const cashFlowDelta = Number(raw.kpis?.cash_flow_delta_pct ?? 0);

    return {
      kpis: {
        total_balance: Number(raw.kpis?.total_balance ?? 0),
        total_balance_delta: cashFlowDelta,
        net_sales: Number(raw.kpis?.net_sales ?? 0),
        net_sales_delta: salesDelta,
        total_cost_opex: Number(raw.kpis?.total_cost_opex ?? 0),
        opex_delta: opexDelta,
        net_profit: Number(raw.kpis?.net_profit ?? 0),
        net_profit_delta: profitDelta,
        net_cash_flow: Number(raw.kpis?.net_cash_flow ?? 0),
        cash_flow_delta: cashFlowDelta,
      },
      balance_series: (raw.balance_series ?? []).map((b) => ({
        label: shortDateLabel(b.date),
        revenue: Number(b.revenue ?? 0),
        gross_profit: Number(b.gross_profit ?? 0),
      })),
      category_breakdown: catRows.map((c, idx) => {
        const amt = Number(c.amount ?? 0);
        return {
          name: c.category_name,
          amount: amt,
          pct: catTotal > 0 ? Number(((amt / catTotal) * 100).toFixed(1)) : 0,
          color: c.color_token || DONUT_SWATCHES[idx % DONUT_SWATCHES.length],
        };
      }),
      recent_transactions: (raw.recent_transactions ?? []).map((tx) => ({
        id: tx.id,
        title: tx.title,
        date: tx.created_at
          ? `${new Date(tx.created_at).toLocaleTimeString("id-ID", {
              hour: "2-digit",
              minute: "2-digit",
            })} • ${(tx.order_type ?? "POS").toUpperCase()}`
          : (tx.order_type ?? "POS").toUpperCase(),
        amount: Number(tx.amount ?? 0),
        direction: tx.direction,
        tag: tx.order_type ?? "POS",
      })),
      financial_accounts: (raw.financial_accounts ?? []).map((acc) => ({
        id: acc.id,
        name: acc.name,
        type: acc.account_type.replace(/_/g, " ").toUpperCase(),
        number: acc.account_number || "Rekening Terhubung",
        balance: Number(acc.current_balance ?? 0),
        holder: me?.fullName ?? "Pemilik Usaha",
        exp: "Aktif",
      })),
      top_products: (raw.watchlist_products?.top_selling ?? []).map((p, idx) => ({
        id: p.id,
        name: p.name,
        sub: `${Number(p.qty_sold)} terjual`,
        value: Number(p.revenue ?? 0),
        delta: 0,
        badgeColor: WATCHLIST_SWATCHES[idx % WATCHLIST_SWATCHES.length],
      })),
      low_stock: (raw.watchlist_products?.low_stock ?? []).map((s, idx) => ({
        id: s.balance_id || `${s.id}-${idx}`,
        name: s.name,
        sub: `${s.outlet_name ? `${s.outlet_name} • ` : ""}Sisa ${Number(s.qty_on_hand)} (Min: ${Number(s.reorder_point)})`,
        value: Number(s.qty_on_hand),
        delta: 0,
        badgeColor: WATCHLIST_SWATCHES[idx % WATCHLIST_SWATCHES.length],
      })),
      cash_flow_bars: (raw.cash_flow_bars ?? []).map((bar) => ({
        day: shortDateLabel(bar.date),
        inflow: Number(bar.inflow ?? 0),
        outflow: -Math.abs(Number(bar.outflow ?? 0)),
      })),
    };
  }, [demoMode, overviewQuery.data, me?.fullName]);

  const showingProfit = chartMetric === "gross_profit";
  const chartTotal = useMemo(
    () => data.balance_series.reduce((sum, day) => sum.plus(day[chartMetric]), new Decimal(0)),
    [data.balance_series, chartMetric]
  );

  const safeCardIdx =
    data.financial_accounts.length > 0
      ? Math.min(activeCardIdx, data.financial_accounts.length - 1)
      : 0;
  const activeAccount = data.financial_accounts[safeCardIdx] ?? {
    id: "empty",
    name: "Belum Ada Akun Kas",
    type: "KAS/BANK",
    number: "Tambahkan di Kas & Keuangan",
    balance: 0,
    holder: me?.fullName ?? "Pemilik Usaha",
    exp: "Baru",
  };

  const kpiCards = [
    {
      label: "Total Saldo Kas & Bank",
      value: data.kpis.total_balance,
      delta: data.kpis.total_balance_delta,
      icon: Wallet,
      iconBg: "#C3C7F4",
      iconInk: "#5B6AD0",
    },
    {
      label: "Total Omzet Bersih",
      value: data.kpis.net_sales,
      delta: data.kpis.net_sales_delta,
      icon: TrendingUp,
      iconBg: "#F4E7F8",
      iconInk: "#7C5CBF",
    },
    {
      label: "Total HPP & OPEX",
      value: data.kpis.total_cost_opex,
      delta: data.kpis.opex_delta,
      icon: ArrowDownCircle,
      iconBg: "#E3AADD",
      iconInk: "#7C5CBF",
    },
    {
      label: "Laba Bersih (Net)",
      value: data.kpis.net_profit,
      delta: data.kpis.net_profit_delta,
      icon: LineChart,
      iconBg: "#C8A8E9",
      iconInk: "#5B4099",
    },
    {
      label: "Arus Kas Bersih",
      value: data.kpis.net_cash_flow,
      delta: data.kpis.cash_flow_delta,
      icon: Activity,
      iconBg: "#F2DDDC",
      iconInk: "#A65D2E",
    },
  ];

  const donutTotal = demoMode
    ? data.kpis.total_cost_opex
    : data.category_breakdown.reduce((s, c) => s + c.amount, 0);

  if (!demoMode && !meLoading && !me?.businessId) return (
    <p role="alert" className="p-4 text-sm">Sesi tidak tersedia. <Link className="underline" href="/login">Masuk kembali</Link></p>
  );
  if (!demoMode && (meLoading || overviewQuery.isLoading)) {
    return (
      <div className="flex flex-col gap-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="pastel-skeleton h-28 rounded-card" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          <div className="pastel-skeleton h-72 rounded-card xl:col-span-5" />
          <div className="pastel-skeleton h-72 rounded-card xl:col-span-4" />
          <div className="pastel-skeleton h-72 rounded-card xl:col-span-3" />
        </div>
      </div>
    );
  }

  if (!demoMode && overviewQuery.isError) return (
      <div role="alert" className="bento-card p-5 text-sm">
        Ringkasan belum bisa dimuat. Periksa koneksi dan cabang.
        <button type="button" className="ml-2 min-h-10 font-bold underline" onClick={() => void overviewQuery.refetch()}>Coba lagi</button>
      </div>
    );
  const daily = <DailyOverview updated={overviewQuery.dataUpdatedAt} refreshing={overviewQuery.isFetching}
    branch={selectedOutletId ? outlets.find(o => o.id === selectedOutletId)?.name || "Cabang terpilih" : "Semua cabang"} />;
  const privateChart = <p className="py-10 text-center text-xs text-ink-secondary">Grafik disembunyikan</p>;
  const indicators = !demoMode && overviewQuery.data?.health;
  const low = data.low_stock[0];
  const sales = data.kpis.net_sales_delta;
  const health = indicators && (
    <section className="bento-card space-y-3 p-4 text-ink-primary" aria-labelledby="health-title">
      <h2 className="flex items-center gap-2 text-sm font-bold" id="health-title">
        <Activity size={18} strokeWidth={1.75} /> Kesehatan bisnis
      </h2>
      <div className="grid gap-2 text-xs tabular-nums sm:grid-cols-2 xl:grid-cols-4" aria-live="polite">
        {[
          { href: "/owner/reports", flag: !hidden && sales < 0,
            label: !hidden && sales ? `Penjualan ${sales < 0 ? "turun" : "naik"} ${Math.abs(sales).toLocaleString("id-ID")}%` : "Penjualan bersih",
            advice: hidden ? "Buka laporan untuk meninjau penjualan." : sales < 0 ? "Bandingkan produk terlaris dan diskon dengan periode sebelumnya."
              : sales > 0 ? "Cek margin dan ketersediaan produk terlaris dibanding periode sebelumnya."
              : data.kpis.net_sales > 0 ? "Lihat kontribusi tiap produk di laporan penjualan." : "Cek periode, cabang dan nota yang selesai." },
          { href: "/owner/inventory", flag: !!low, label: low ? "Stok menipis" : "Stok saat ini",
            advice: low ? `${low.name} · ${low.sub}. Cek pesanan masuk sebelum restok.` : "Belum ada stok tercatat di batas pemesanan ulang." },
          { href: "/owner/staff", flag: indicators.discrepancies>0, label: `${indicators.discrepancies} shift berselisih`,
            advice: indicators.discrepancies ? "Cocokkan hitungan laci dengan riwayat shift sebelum menyelesaikan selisih." : "Tidak ada selisih shift yang masih perlu ditinjau." },
          { href: "/owner/reports", flag: indicators.repeated>0, label: `${indicators.reversals} nota batal atau retur`,
            advice: indicators.repeated ? `${indicators.repeated} shift dengan lebih dari satu kejadian. Tinjau alasan di Laporan Audit & Anti-Fraud.`
              : indicators.reversals ? "Periksa alasan dan bukti pengembalian di Laporan Audit & Anti-Fraud." : "Tidak ada pembatalan atau retur pada nota periode ini." },
        ].map(item => <Link key={item.label} href={item.href} prefetch={false}
          className={`min-w-0 rounded-xl p-3 leading-relaxed transition-colors hover:bg-pastel-lavender/40 ${item.flag ? "bg-pastel-peach/30" : "bg-pastel-periwinkle/20"}`}>
          <strong className="flex items-center justify-between gap-2">{item.label}<ArrowUpRight size={15} strokeWidth={1.75}/></strong>
          <span className="mt-1 block break-words">{item.advice}</span>
        </Link>)}
      </div>
      <p className="text-xs text-ink-secondary">Mengikuti filter cabang dan periode WIB. Stok memakai saldo terbaru.</p>
    </section>
  );
  if (beginner) {
    return <div className="flex flex-col gap-4 text-ink-primary">
      {daily}
      {guide}
      {health}
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { label: "Penjualan bersih", value: data.kpis.net_sales, hint: "Penjualan setelah diskon dan retur" },
          { label: "Laba bersih", value: data.kpis.net_profit, hint: "" },
          { label: "Saldo usaha", value: data.kpis.total_balance, hint: "Saldo kas dan rekening saat ini" },
        ].map(item => <section key={item.label} className="bento-card min-w-0 p-4">
          <h2 className="text-sm font-semibold">{item.label}</h2>
          <p className="mt-2 break-words text-xl font-bold tracking-tight tabular-nums">{money(item.value)}</p>
          {item.hint ? <p className="mt-2 text-xs text-ink-secondary">{item.hint}</p> : <Term name="Laba bersih" />}
        </section>)}
      </div>
      <nav aria-label="Aksi cepat" className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {[
          { label: "Buka kasir", href: "/pos", Icon: ShoppingCart },
          { label: "Kelola produk", href: "/owner/products", Icon: Package },
          { label: "Catat uang", href: "/owner/finance", Icon: WalletCards },
          { label: "Lihat keuntungan", href: "/owner/reports", Icon: ChartColumn },
        ].map(({ label, href, Icon }) => <Link key={href} href={href} className="flex min-h-12 items-center justify-center gap-2 rounded-control bg-pastel-lilac/90 px-2 text-center text-xs font-bold hover:bg-pastel-lavender/60">
          <Icon size={17} strokeWidth={1.75} />{label}
        </Link>)}
      </nav>
      <div className="grid gap-3 lg:grid-cols-2">
        <section className="bento-card p-4">
          <h2 className="mb-3 text-sm font-bold">Transaksi terbaru</h2>
          {!data.recent_transactions.length && <p className="text-sm text-ink-secondary">Belum ada transaksi pada periode ini. Periksa tanggal atau buka kasir untuk berjualan.</p>}
          {data.recent_transactions.slice(0, 5).map(tx => <div key={tx.id} className="flex justify-between gap-2 border-t border-pastel-lilac py-3 text-xs">
            <span className="min-w-0 break-words">{hidden ? mask : tx.title}<span className="mt-1 block text-ink-secondary">{tx.date}</span></span>
            <strong className="shrink-0 tabular-nums">{hidden ? "" : tx.direction === "in" ? "+" : "−"}{money(tx.amount)}</strong>
          </div>)}
        </section>
        <section className="bento-card p-4">
          <h2 className="mb-3 text-sm font-bold">Stok menipis</h2>
          {!data.low_stock.length && <p className="text-sm text-ink-secondary">Belum ada peringatan stok.</p>}
          {data.low_stock.slice(0, 5).map(item => <p key={item.id} className="break-words border-t border-pastel-lilac py-2 text-xs font-semibold">{item.name}<span className="mt-1 block font-normal text-ink-secondary tabular-nums">{item.sub}</span></p>)}
          <Link href="/owner/inventory" className="mt-2 inline-block py-3 text-xs font-bold underline">Periksa stok</Link>
        </section>
      </div>
    </div>;
  }

  return (
    <motion.div
      variants={bentoContainerVariants}
      initial="hidden"
      animate="visible"
      className="flex flex-col gap-3.5"
    >
      {/* Panduan Mulai Cepat untuk UMKM baru yang belum memiliki transaksi */}
      {daily}
      {guide}
      {health}

      {/* ROW 1: 5 KPI Summary Cards */}
      <div className="owner-metrics grid min-w-0 grid-cols-1 gap-3 min-[440px]:grid-cols-2 lg:grid-cols-6 xl:grid-cols-5">
        {kpiCards.map((kpi) => {
          const Icon = kpi.icon;
          const isExpenseCard = kpi.label === "Total HPP & OPEX";
          const isPositive = isExpenseCard ? kpi.delta <= 0 : kpi.delta >= 0 && kpi.value >= 0;
          const isUpArrow = kpi.delta >= 0;
          return (
            <motion.div
              key={kpi.label}
              variants={bentoCardVariants}
              className="bento-card bento-card-interactive p-3.5"
            >
              <div className="flex items-start gap-2.5">
                <div
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                  style={{ backgroundColor: `${kpi.iconBg}66`, color: kpi.iconInk }}
                >
                  <Icon className="h-4 w-4" strokeWidth={1.75} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[11px] font-medium leading-tight text-ink-secondary">
                    {kpi.label}
                  </p>
                  <p className="mt-1 break-words text-[14px] xl:text-[15px] font-bold tracking-tight text-ink-primary tabular-nums">
                    {hidden ? mask : <AnimatedNumber value={kpi.value} />}
                  </p>
                </div>
              </div>
              {!hidden && <div className="mt-3.5 flex items-center gap-1.5 text-[11px] font-semibold">
                <span
                  className={`inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full px-2 py-0.5 tabular-nums ${
                    isPositive
                      ? "bg-semantic-upBg text-semantic-up"
                      : "bg-semantic-downBg text-semantic-down"
                  }`}
                >
                  {isUpArrow ? (
                    <ArrowUpRight className="h-3 w-3" strokeWidth={2} />
                  ) : (
                    <ArrowDownRight className="h-3 w-3" strokeWidth={2} />
                  )}
                  {Math.abs(kpi.delta)}%
                </span>
                <span className="font-normal text-ink-muted">vs periode sebelumnya</span>
              </div>}
            </motion.div>
          );
        })}
      </div>

      {/* ROW 2: Spline Area Chart (5) + Pastel Donut Chart (4) + Live Transactions (3) */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Spline Area Chart */}
        <motion.section variants={bentoCardVariants} className="bento-card p-5 xl:col-span-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-ink-primary">Omzet &amp; Laba Overview</h2>
              <div className="mt-1 flex flex-wrap items-center gap-2" aria-live="polite" aria-atomic="true">
                <span className="text-xl font-bold tracking-tight text-ink-primary tabular-nums">
                  <span className="sr-only">{showingProfit ? "Laba kotor" : "Omzet"} </span>
                  {money(chartTotal.toNumber())}
                </span>
                {!hidden && !showingProfit && (
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                    data.kpis.net_sales_delta < 0 ? "bg-semantic-downBg text-semantic-down" : "bg-semantic-upBg text-semantic-up"
                  }`}>
                    {data.kpis.net_sales_delta >= 0 ? "+" : ""}{data.kpis.net_sales_delta}%
                  </span>
                )}
              </div>
            </div>
            <div className="flex rounded-full border border-pastel-lilac bg-pastel-lilac/40 p-0.5 text-[11px] font-semibold">
              <button
                aria-pressed={chartMetric === "revenue"}
                onClick={() => setChartMetric("revenue")}
                className={`rounded-full px-3 py-1 transition ${
                  chartMetric === "revenue"
                    ? "bg-white text-accent-violet shadow-sm"
                    : "text-ink-secondary"
                }`}
              >
                Omzet
              </button>
              <button
                aria-pressed={chartMetric === "gross_profit"}
                onClick={() => setChartMetric("gross_profit")}
                className={`rounded-full px-3 py-1 transition ${
                  chartMetric === "gross_profit"
                    ? "bg-white text-accent-violet shadow-sm"
                    : "text-ink-secondary"
                }`}
              >
                Laba Kotor
              </button>
            </div>
          </div>
          {hidden ? privateChart : <PastelSplineChart data={data.balance_series} metric={chartMetric} />}
        </motion.section>

        {/* Donut Chart */}
        <motion.section variants={bentoCardVariants} className="bento-card flex flex-col p-4 xl:col-span-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-bold text-ink-primary">Komposisi Biaya &amp; Kategori</h2>
            <span className="rounded-full bg-pastel-lilac px-2.5 py-1 text-[11px] font-semibold text-accent-violet">
              {demoMode ? "Minggu Ini" : "Periode Aktif"}
            </span>
          </div>
          <div className="my-auto flex flex-1 items-center justify-center">
            {hidden ? privateChart : data.category_breakdown.length === 0 ? (
              <p className="py-10 text-center text-xs text-ink-muted">
                Belum ada komposisi penjualan pada periode terpilih.
              </p>
            ) : (
              <PastelDonutChart data={data.category_breakdown} total={donutTotal} />
            )}
          </div>
        </motion.section>

        {/* Recent Live Transactions */}
        <motion.section
          id="transactions"
          variants={bentoCardVariants}
          className="bento-card flex flex-col p-4 xl:col-span-3"
        >
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-ink-primary">Transaksi Live</h2>
              <span className="h-2 w-2 rounded-full bg-semantic-up" />
            </div>
            <Link href="/owner/reports" className="text-xs font-semibold text-accent-periwinkle">
              Lihat Semua
            </Link>
          </div>
          <div className="flex max-h-[250px] flex-col gap-2 overflow-y-auto pr-1">
            {data.recent_transactions.length === 0 ? (
              <p className="py-8 text-center text-xs text-ink-muted">
                Belum ada transaksi selesai pada periode ini.
              </p>
            ) : (
              data.recent_transactions.map((tx) => (
                <div
                  key={tx.id}
                  className="flex items-center justify-between gap-2 rounded-xl px-2 py-1.5 transition hover:bg-pastel-lilac/40"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-ink-primary">{hidden ? mask : tx.title}</p>
                    <p className="truncate text-[11px] text-ink-muted">{tx.date}</p>
                  </div>
                  <span
                    className={`shrink-0 text-xs font-bold tabular-nums ${
                      tx.direction === "in" ? "text-semantic-up" : "text-semantic-down"
                    }`}
                  >
                    {hidden ? "" : tx.direction === "in" ? "+" : "-"} {money(tx.amount)}
                  </span>
                </div>
              ))
            )}
          </div>
        </motion.section>
      </div>

      {/* ROW 3: Account Cards Carousel (4) + Top Products & Low Stock (4) + Cash Flow Bars (4) */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Account Cards Carousel */}
        <motion.section
          id="accounts"
          variants={bentoCardVariants}
          className="bento-card flex flex-col justify-between p-4 xl:col-span-4"
        >
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-bold text-ink-primary">Rekening &amp; Kas</h2>
            <Link href="/owner/finance" className="text-xs font-semibold text-accent-periwinkle">
              Kelola Akun
            </Link>
          </div>

          <div className="flex gap-3">
            <div className="account-card-pastel relative flex flex-1 flex-col justify-between overflow-hidden rounded-2xl p-4 text-white shadow-bento min-h-[158px]">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold opacity-95">{hidden ? mask : activeAccount.name}</span>
                <CreditCard className="h-4 w-4 opacity-90" strokeWidth={1.75} />
              </div>
              <div className="my-3">
                <p className="font-mono text-[11px] opacity-85">{hidden ? mask : activeAccount.number}</p>
                <p className="mt-1 text-xl font-bold tracking-tight tabular-nums">
                  {money(activeAccount.balance)}
                </p>
              </div>
              <div className="flex items-center justify-between text-[11px] opacity-90">
                <span>{hidden ? mask : activeAccount.holder}</span>
                <span>{hidden ? mask : activeAccount.type}</span>
              </div>
            </div>

            <Link
              href="/owner/finance"
              className="flex w-24 shrink-0 flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-pastel-lavender bg-pastel-lilac/35 text-xs font-semibold text-accent-violet transition hover:bg-pastel-lilac/70"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white shadow-sm">
                <Plus className="h-4 w-4" strokeWidth={2} />
              </span>
              <span>Tambah</span>
            </Link>
          </div>

          <div className="mt-4 flex items-center justify-center gap-1.5">
            {data.financial_accounts.map((acc, idx) => (
              <button
                key={acc.id}
                onClick={() => setActiveCardIdx(idx)}
                aria-label={hidden ? "Rekening " + (idx + 1) : acc.name}
                className={`h-2 rounded-full transition-all ${
                  idx === safeCardIdx ? "w-6 bg-accent-violet" : "w-2 bg-pastel-lavender/60"
                }`}
              />
            ))}
          </div>
        </motion.section>

        {/* Top Products, Low Stock & Live KDS/Jobs Queue */}
        <motion.section
          id="products"
          variants={bentoCardVariants}
          className="bento-card flex flex-col p-4 xl:col-span-4"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-ink-primary">Watchlist &amp; Antrean Live</h2>
            <div className="flex rounded-full border border-pastel-lilac bg-pastel-lilac/40 p-0.5 text-[11px] font-semibold">
              <button
                onClick={() => setWatchlistTab("top")}
                className={`rounded-full px-2 py-1 transition ${
                  watchlistTab === "top"
                    ? "bg-white text-accent-violet shadow-sm"
                    : "text-ink-secondary"
                }`}
              >
                Terlaris
              </button>
              <button
                onClick={() => setWatchlistTab("low")}
                className={`rounded-full px-2 py-1 transition ${
                  watchlistTab === "low"
                    ? "bg-white text-semantic-warn shadow-sm"
                    : "text-ink-secondary"
                }`}
              >
                Kritis
              </button>
              <button
                onClick={() => setWatchlistTab("ops")}
                className={`inline-flex items-center gap-1 rounded-full px-2 py-1 transition ${
                  watchlistTab === "ops"
                    ? "bg-white text-accent-periwinkle shadow-sm"
                    : "text-ink-secondary"
                }`}
              >
                <span>Dapur/Jasa</span>
                {((overviewQuery.data?.live_operations?.kds_pending_count ?? 0) +
                  (overviewQuery.data?.live_operations?.jobs_pending_count ?? 0)) > 0 && (
                  <span className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-semantic-down px-1 text-[9px] font-bold text-white tabular-nums">
                    {(overviewQuery.data?.live_operations?.kds_pending_count ?? 0) +
                      (overviewQuery.data?.live_operations?.jobs_pending_count ?? 0)}
                  </span>
                )}
              </button>
            </div>
          </div>

          <div className="flex max-h-[155px] flex-1 flex-col gap-2 overflow-y-auto pr-1">
            {watchlistTab === "ops" ? (
              (() => {
                const kdsList = overviewQuery.data?.live_operations?.kds_orders ?? [];
                const jobsList = overviewQuery.data?.live_operations?.service_jobs ?? [];
                if (kdsList.length === 0 && jobsList.length === 0) {
                  return (
                    <p className="my-auto py-8 text-center text-xs text-ink-muted">
                      Belum ada antrean dapur (KDS) atau job jasa tercatat.
                    </p>
                  );
                }
                return (
                  <>
                    {kdsList.map((k) => {
                      const done = k.kds_status === "served";
                      return (
                        <div key={k.id} className="flex items-center justify-between gap-2 rounded-xl border border-pastel-lilac/80 bg-white/80 px-2.5 py-2">
                          <div className="min-w-0">
                            <p className="truncate text-xs font-bold text-ink-primary">
                              {k.invoice_number} {k.table_number ? `• Meja ${k.table_number}` : ""}
                            </p>
                            <p className="truncate text-[10px] text-ink-secondary">
                              {(k.items_summary || k.order_type.toUpperCase()).replace(/(\d+)\.0+x\b/g, "$1x")}
                            </p>
                          </div>
                          <span
                            className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                              done
                                ? "bg-semantic-upBg text-semantic-up"
                                : "bg-semantic-warnBg text-semantic-warn"
                            }`}
                          >
                            {done ? "Selesai" : k.kds_status}
                          </span>
                        </div>
                      );
                    })}
                    {jobsList.map((j) => {
                      const done = j.status === "completed" || j.status === "picked_up";
                      return (
                        <div key={j.id} className="flex items-center justify-between gap-2 rounded-xl border border-pastel-lilac/80 bg-white/80 px-2.5 py-2">
                          <div className="min-w-0">
                            <p className="truncate text-xs font-bold text-ink-primary">{j.job_number}</p>
                            <p className="truncate text-[10px] text-ink-secondary">{j.object_label}</p>
                          </div>
                          <span
                            className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                              done
                                ? "bg-semantic-upBg text-semantic-up"
                                : "bg-pastel-periwinkle/35 text-accent-periwinkle"
                            }`}
                          >
                            {done ? "Selesai" : j.status}
                          </span>
                        </div>
                      );
                    })}
                  </>
                );
              })()
            ) : (watchlistTab === "top" ? data.top_products : data.low_stock).length === 0 ? (
              <p className="my-auto py-8 text-center text-xs text-ink-muted">
                {watchlistTab === "top"
                  ? "Belum ada data produk terlaris di periode ini."
                  : "Seluruh stok berada di atas batas minimum ROP."}
              </p>
            ) : (
              (watchlistTab === "top" ? data.top_products : data.low_stock).map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-primary"
                      style={{ backgroundColor: `${item.badgeColor}66` }}
                    >
                      {watchlistTab === "top" ? (
                        <PackageCheck className="h-4 w-4 text-accent-violet" strokeWidth={1.75} />
                      ) : (
                        <AlertTriangle className="h-4 w-4 text-semantic-warn" strokeWidth={1.75} />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-ink-primary">{item.name}</p>
                      <p className="truncate text-[11px] text-ink-muted">{item.sub}</p>
                    </div>
                  </div>
                  <div className="text-right tabular-nums shrink-0">
                    {watchlistTab === "top" ? (
                      <>
                        <p className="text-xs font-bold text-ink-primary">{money(item.value)}</p>
                        {!hidden && item.delta !== 0 && (
                          <p className="text-[11px] font-semibold text-semantic-up">
                            +{item.delta}%
                          </p>
                        )}
                      </>
                    ) : (
                      <Link
                        href="/owner/purchases"
                        className="rounded-full bg-semantic-warnBg px-2.5 py-1 text-[11px] font-semibold text-semantic-warn"
                      >
                        Reorder
                      </Link>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </motion.section>

        {/* Diverging Cash Flow Bar Chart */}
        <motion.section variants={bentoCardVariants} className="bento-card p-4 xl:col-span-4">
          <div className="mb-2 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-ink-primary">Arus Kas (Cash Flow)</h2>
              <div className="mt-1 flex items-center gap-2">
                <span className="text-lg font-bold text-ink-primary tabular-nums">
                  {money(data.kpis.net_cash_flow)}
                </span>
                {!hidden && <span className="rounded-full bg-semantic-upBg px-2 py-0.5 text-[11px] font-semibold text-semantic-up tabular-nums">
                  {data.kpis.cash_flow_delta >= 0 ? "+" : ""}
                  {data.kpis.cash_flow_delta}%
                </span>}
              </div>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-ink-secondary">
              <span className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-[#9E7BE0]" /> Masuk
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-pastel-peach" /> Keluar
              </span>
            </div>
          </div>
          {hidden ? privateChart : <PastelCashFlowBars data={data.cash_flow_bars} />}
        </motion.section>
      </div>

      {/* Live Cash Drawer & Shift Aktif Monitor (Khusus Owner) */}
      {!demoMode && (overviewQuery.data?.active_shifts?.length ?? 0) > 0 && (
        <motion.section variants={bentoCardVariants} className="bento-card p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-ink-primary">
                Monitor Shift Aktif &amp; Estimasi Uang Tunai di Laci (Live)
              </h2>
              <p className="text-[11px] text-ink-secondary">
                Terhitung otomatis dari Modal Awal + Penjualan Tunai + Kas Masuk - Petty Cash/Cash Drop (tersembunyi dari kasir)
              </p>
            </div>
            <Link
              href="/owner/staff"
              className="rounded-full bg-pastel-lilac px-3 py-1 text-[11px] font-bold text-accent-violet hover:bg-pastel-lavender/50"
            >
              Audit Semua Shift
            </Link>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {(overviewQuery.data?.active_shifts ?? []).map((sh) => (
              <div
                key={sh.id}
                className="flex items-center justify-between gap-3 rounded-2xl border border-pastel-lilac bg-white/85 px-4 py-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-semantic-up" />
                    <p className="truncate text-xs font-bold text-ink-primary">
                      {sh.cashier_name}
                    </p>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-ink-secondary">
                    {sh.outlet_name} • {sh.orders_count} struk • Buka{" "}
                    {new Date(sh.opened_at).toLocaleTimeString("id-ID", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </p>
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  <p className="text-[10px] font-medium text-ink-muted">Estimasi Laci</p>
                  <p className="text-sm font-bold text-accent-violet">
                    {money(Number(sh.estimated_drawer_cash ?? 0))}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </motion.section>
      )}
    </motion.div>
  );
}
