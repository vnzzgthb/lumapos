'use client';

import { useEffect, useMemo, useState } from "react";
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
  CheckCircle2,
  Rocket,
  X,
} from "lucide-react";
import { DEMO_OWNER_OVERVIEW } from "@/lib/demoData";
import { lumaposApi } from "@/lib/api/client";
import { useOwnerFilterStore, useOwnerSession } from "@/hooks/useOwnerLiveData";
import { formatIDR } from "@/lib/utils";
import { bentoCardVariants, bentoContainerVariants } from "@/lib/motion/presets";
import { AnimatedNumber } from "@/components/motion/AnimatedNumber";
import {
  PastelSplineChart,
  PastelDonutChart,
  PastelCashFlowBars,
} from "@/components/charts/OwnerCharts";

const DONUT_SWATCHES = ["#7C5CBF", "#C8A8E9", "#C3C7F4", "#E3AADD", "#F6BCBA"];
const WATCHLIST_SWATCHES = ["#C8A8E9", "#E3AADD", "#C3C7F4", "#F6BCBA", "#F2DDDC"];

interface RawOverviewResponse {
  has_transactions?: boolean;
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

  const { demoMode, me } = useOwnerSession();
  const { selectedOutletId, startDate, endDate } = useOwnerFilterStore();

  const overviewQuery = useQuery({
    queryKey: ["owner-overview", me?.businessId, selectedOutletId, startDate, endDate],
    queryFn: () =>
      lumaposApi.getOwnerOverview({
        outletId: selectedOutletId || undefined,
        startDate,
        endDate,
      }) as Promise<RawOverviewResponse>,
    enabled: !demoMode && Boolean(me?.businessId),
  });

  const [quickStartDismissed, setQuickStartDismissed] = useState(true);

  useEffect(() => {
    try {
      setQuickStartDismissed(window.localStorage.getItem("lumapos_quickstart_dismissed") === "1");
    } catch {
      setQuickStartDismissed(false);
    }
  }, []);

  const dismissQuickStart = () => {
    setQuickStartDismissed(true);
    try {
      window.localStorage.setItem("lumapos_quickstart_dismissed", "1");
    } catch {
      // ignore storage errors
    }
  };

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

  if (!demoMode && overviewQuery.isLoading) {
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

  return (
    <motion.div
      variants={bentoContainerVariants}
      initial="hidden"
      animate="visible"
      className="flex flex-col gap-3.5"
    >
      {!demoMode && overviewQuery.isError && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-control border border-semantic-down/30 bg-semantic-downBg px-3.5 py-2.5 text-xs font-semibold text-semantic-down"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
          <span>
            {(overviewQuery.error as Error)?.message || "Gagal memuat ringkasan dashboard dari server."}
          </span>
        </div>
      )}
      {/* Panduan Mulai Cepat untuk UMKM baru yang belum memiliki transaksi */}
      {!demoMode && !quickStartDismissed && overviewQuery.data?.has_transactions === false && (
        <motion.div
          variants={bentoCardVariants}
          className="bento-card border border-pastel-lavender/80 bg-gradient-to-r from-pastel-lilac/65 via-white/90 to-pastel-rose/50 p-4"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-pastel-lavender/50 text-accent-violet">
                <Rocket className="h-4 w-4" strokeWidth={1.85} />
              </div>
              <div>
                <h2 className="text-sm font-bold text-ink-primary">
                  Mulai Cepat LumaPOS — 4 Langkah Siap Jualan
                </h2>
                <p className="text-[11px] text-ink-secondary">
                  Ikuti urutan ini agar kasir, stok, dan laporan keuangan langsung sinkron otomatis.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={dismissQuickStart}
              title="Sembunyikan panduan"
              className="flex h-7 w-7 items-center justify-center rounded-full bg-white/80 text-ink-muted hover:text-ink-primary"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {[
              {
                step: "1",
                title: "Tambah Produk & Stok",
                desc: "Input barang/menu, kategori & stok awal",
                href: "/owner/products",
                done: data.top_products.length > 0 || data.low_stock.length > 0,
              },
              {
                step: "2",
                title: "Atur Kas & MDR QRIS",
                desc: "Cek saldo laci, rekening & aturan QRIS",
                href: "/owner/finance",
                done: data.financial_accounts.length > 0,
              },
              {
                step: "3",
                title: "Buat Akun Kasir",
                desc: "Tambahkan akun & PIN 6 digit kasir",
                href: "/owner/staff",
                done: (overviewQuery.data?.active_shifts?.length ?? 0) > 0,
              },
              {
                step: "4",
                title: "Buka Shift & Jualan",
                desc: "Input modal laci lalu proses struk pertama",
                href: "/pos/shift",
                done: data.recent_transactions.length > 0,
              },
            ].map((item) => (
              <Link
                key={item.step}
                href={item.href}
                className="flex items-start gap-2.5 rounded-tile border border-white/90 bg-white/80 p-3 transition hover:border-accent-violet/40 hover:bg-white"
              >
                <div
                  className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                    item.done
                      ? "bg-semantic-upBg text-semantic-up"
                      : "bg-pastel-lilac text-accent-violet"
                  }`}
                >
                  {item.done ? <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2} /> : item.step}
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-ink-primary">{item.title}</p>
                  <p className="mt-0.5 text-[11px] leading-snug text-ink-secondary">{item.desc}</p>
                </div>
              </Link>
            ))}
          </div>
        </motion.div>
      )}

      {/* ROW 1: 5 KPI Summary Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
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
                  <p className="mt-1 whitespace-nowrap text-[14px] xl:text-[15px] font-bold tracking-tight text-ink-primary tabular-nums">
                    <AnimatedNumber value={kpi.value} />
                  </p>
                </div>
              </div>
              <div className="mt-3.5 flex items-center gap-1.5 text-[11px] font-semibold">
                <span
                  className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 tabular-nums ${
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
              </div>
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
                  {formatIDR(chartTotal.toNumber())}
                </span>
                {!showingProfit && (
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
          <PastelSplineChart data={data.balance_series} metric={chartMetric} />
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
            {data.category_breakdown.length === 0 ? (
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
                    <p className="truncate text-xs font-semibold text-ink-primary">{tx.title}</p>
                    <p className="truncate text-[11px] text-ink-muted">{tx.date}</p>
                  </div>
                  <span
                    className={`shrink-0 text-xs font-bold tabular-nums ${
                      tx.direction === "in" ? "text-semantic-up" : "text-semantic-down"
                    }`}
                  >
                    {tx.direction === "in" ? "+" : "-"} {formatIDR(tx.amount)}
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
                <span className="text-xs font-semibold opacity-95">{activeAccount.name}</span>
                <CreditCard className="h-4 w-4 opacity-90" strokeWidth={1.75} />
              </div>
              <div className="my-3">
                <p className="font-mono text-[11px] opacity-85">{activeAccount.number}</p>
                <p className="mt-1 text-xl font-bold tracking-tight tabular-nums">
                  {formatIDR(activeAccount.balance)}
                </p>
              </div>
              <div className="flex items-center justify-between text-[11px] opacity-90">
                <span>{activeAccount.holder}</span>
                <span>{activeAccount.type}</span>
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
                aria-label={acc.name}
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
                        <p className="text-xs font-bold text-ink-primary">{formatIDR(item.value)}</p>
                        {item.delta !== 0 && (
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
                  {formatIDR(data.kpis.net_cash_flow)}
                </span>
                <span className="rounded-full bg-semantic-upBg px-2 py-0.5 text-[11px] font-semibold text-semantic-up tabular-nums">
                  {data.kpis.cash_flow_delta >= 0 ? "+" : ""}
                  {data.kpis.cash_flow_delta}%
                </span>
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
          <PastelCashFlowBars data={data.cash_flow_bars} />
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
                    {formatIDR(Number(sh.estimated_drawer_cash ?? 0))}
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
