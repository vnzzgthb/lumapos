'use client';

import { Term, useBeginner } from "@/components/owner/Beginner";
import { useReportPages } from "@/hooks/useReportPages";
import { useMemo, useState } from "react";
import { journalReport, shiftReport } from "@/lib/exports/periodReports";
import Decimal from "decimal.js";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  FileSpreadsheet,
  FileText,
  Download,
  BarChart3,
  Boxes,
  ShieldAlert,
  BookOpenCheck,
  Percent,
  AlertTriangle,
} from "lucide-react";
import { computeSakEmkmStatements, useFinanceStore } from "@/stores/useFinanceStore";
import { approvalRefreshDelay, lumaposApi } from "@/lib/api/client";
import {
  computeLiveSakEmkmStatements,
  useOwnerFilterStore,
  useOwnerSession,
  type LiveStaffPayload,
} from "@/hooks/useOwnerLiveData";
import {
  buildCsvString,
  buildExcelXmlString,
  triggerBrowserDownload,
  type ExportTablePayload,
} from "@/lib/exports/reportExporter";
import { formatIDR } from "@/lib/utils";
import { bentoCardVariants, bentoContainerVariants } from "@/lib/motion/presets";

type ReportGroup = "Semua" | "Penjualan" | "Inventaris" | "Anti-Fraud" | "Akuntansi" | "AP/AR & Pajak";

interface ReportCatalogEntry {
  no: number;
  group: Exclude<ReportGroup, "Semua">;
  title: string;
  desc: string;
}

const REPORT_CATALOG_23: ReportCatalogEntry[] = [
  // Penjualan (7)
  { no: 1, group: "Penjualan", title: "Ringkasan Penjualan (Sales Summary)", desc: "Gross sales, diskon, retur, pajak PB1/PPN, net sales & laba bersih" },
  { no: 2, group: "Penjualan", title: "Tren Penjualan Harian & Laba Kotor", desc: "Pergerakan omzet & laba kotor harian untuk evaluasi hari ramai" },
  { no: 3, group: "Penjualan", title: "Performa Produk & Analisis ABC", desc: "Ranking kontributor omzet, qty terjual & estimasi laba kotor" },
  { no: 4, group: "Penjualan", title: "Penjualan per Kategori & Kontribusi", desc: "Komposisi omzet & persentase kontribusi setiap kategori produk" },
  { no: 5, group: "Penjualan", title: "Metode Pembayaran & Rekonsiliasi MDR", desc: "Daftar akun Kas, Bank, QRIS, EDC, Ojol beserta tarif MDR & saldo" },
  { no: 6, group: "Penjualan", title: "Performa Kasir & Rekap Komisi Staf", desc: "Jumlah shift, gaji pokok, komisi/bonus & potongan tiap pegawai" },
  { no: 7, group: "Penjualan", title: "Efektivitas Promo, Diskon & Voucher", desc: "Daftar voucher aktif/nonaktif, jumlah klaim & total subsidi diskon" },
  // Inventaris (5)
  { no: 8, group: "Inventaris", title: "Kartu Stok & Saldo Gudang", desc: "Saldo stok fisik per produk, cabang, batas ROP & HPP rata-rata" },
  { no: 9, group: "Inventaris", title: "Valuasi Nilai Persediaan", desc: "Total aset stok berdasarkan metode biaya usaha per produk & cabang" },
  { no: 10, group: "Inventaris", title: "Stok Kritis (ROP) & Batch Kedaluwarsa", desc: "Daftar barang di bawah batas reorder & batch mendekati expired" },
  { no: 11, group: "Inventaris", title: "Riwayat Stock Opname & Selisih Stok", desc: "Rekap hasil stock opname & nilai selisih persediaan" },
  { no: 12, group: "Inventaris", title: "Rekap Pembelian Supplier (PO)", desc: "Daftar Purchase Order ke supplier, status penerimaan & nilai beli" },
  // Operasional & Anti-Fraud (2)
  { no: 13, group: "Anti-Fraud", title: "Rekap Shift & Selisih Kas (Cash Variance)", desc: "Nota, pembayaran, retur tunai, mutasi laci dan selisih per kasir" },
  { no: 14, group: "Anti-Fraud", title: "Laporan Audit & Anti-Fraud", desc: "Pengajuan void/refund & log penghapusan keranjang pra-bayar" },
  // Akuntansi SAK EMKM (7)
  { no: 15, group: "Akuntansi", title: "Jurnal Umum (General Journal)", desc: "Seluruh entri double-entry debit-kredit otomatis & manual" },
  { no: 16, group: "Akuntansi", title: "Buku Besar (General Ledger)", desc: "Ringkasan mutasi jumlah entri, debit, kredit & saldo tiap akun CoA" },
  { no: 17, group: "Akuntansi", title: "Neraca Saldo (Trial Balance)", desc: "Mutasi periode dan saldo akhir per akun serta verifikasi debit dan kredit" },
  { no: 18, group: "Akuntansi", title: "Laporan Laba Rugi (Profit & Loss)", desc: "Pendapatan, diskon, HPP, OPEX, MDR, pajak hingga Laba Bersih" },
  { no: 19, group: "Akuntansi", title: "Laporan Arus Kas (Cash Flow)", desc: "Aktivitas Operasional, Investasi aset tetap, dan Pendanaan/Prive" },
  { no: 20, group: "Akuntansi", title: "Neraca (Balance Sheet)", desc: "Posisi Aset = Kewajiban + Ekuitas kumulatif standar SAK EMKM" },
  { no: 21, group: "Akuntansi", title: "Laporan Perubahan Modal", desc: "Modal awal + laba ditahan + laba berjalan - prive = modal akhir" },
  // AP/AR & Pajak (2)
  { no: 22, group: "AP/AR & Pajak", title: "Umur Hutang & Piutang (AP/AR Aging)", desc: "Bucket jatuh tempo 0–30, 31–60, dan >60 hari" },
  { no: 23, group: "AP/AR & Pajak", title: "Rekap Pajak UMKM (PPN/PB1 & PPh 0,5%)", desc: "Rekap pajak keluaran & estimasi PPh Final PP No. 55/2022" },
];

interface LiveFinanceForReport {
  accounts?: {
    id: string;
    name: string;
    account_type: string;
    coa_code: string;
    mdr_rate_pct?: string | number;
    mdr_min_amount?: string | number;
    current_balance: string | number;
  }[];
  apArLedgers?: {
    id: string;
    ledger_type: "ap_supplier" | "ar_customer";
    party_name?: string | null;
    remaining_amount: string | number;
    due_date?: string | null;
  }[];
}

interface LiveOverviewForReport {
  balance_series?: { date: string; revenue: string | number; gross_profit: string | number }[];
  category_breakdown?: { category_name: string; amount: string | number }[];
  abc_products?: {
    id: string;
    name: string;
    qty_sold: string | number;
    revenue: string | number;
  }[];
  watchlist_products?: {
    top_selling?: {
      id: string;
      name: string;
      qty_sold: string | number;
      revenue: string | number;
    }[];
  };
}

interface LiveInventoryForReport {
  balances?: {
    id: string;
    sku: string;
    product_name: string;
    variant_name?: string | null;
    outlet_name: string;
    qty_on_hand: string | number;
    reorder_point: string | number;
    avg_cost: string | number;
    stock_value?: string;
    stock_unit_cost?: string;
  }[];
  batches?: {
    id: string;
    product_name: string;
    outlet_name: string;
    batch_no?: string | null;
    remaining_qty: string | number;
    expiry_date?: string | null;
  }[];
  opnames?: {
    id: string;
    opname_number: string;
    outlet_name: string;
    status: string;
    total_variance_value: string | number;
    created_at: string;
    items?: unknown[];
  }[];
}

interface LivePurchasesForReport {
  purchaseOrders?: {
    id: string;
    po_number: string;
    supplier_name: string;
    outlet_name: string;
    payment_type: string;
    status: string;
    total_amount: string | number;
    created_at: string;
  }[];
}

interface LiveSecurityForReport {
  approvals?: {
    expires_at: string;
    id: string;
    outlet_name?: string | null;
    request_type: string;
    requested_by_name?: string | null;
    reason?: string | null;
    status: string;
    payload?: Record<string, unknown> | null;
    created_at: string;
  }[];
  cartCancellations?: {
    id: string;
    outlet_name?: string | null;
    cashier_name?: string | null;
    product_name_snapshot: string;
    cancel_type: string;
    cancelled_qty: string | number;
    cancelled_value: string | number;
    created_at: string;
  }[];
}

interface LiveCrmForReport {
  vouchers?: {
    id: string;
    code: string;
    name?: string | null;
    discount_type: string;
    discount_value: string | number;
    usage_count: number;
    usage_limit?: number | null;
    is_active: boolean;
  }[];
}

function toWibDate(iso?: string | null): string {
  if (!iso) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return String(iso).slice(0, 10);
  return parsed.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
}

function toWibDateTime(iso?: string | null): string {
  if (!iso) return "-";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return String(iso).slice(0, 16).replace("T", " ");
  const datePart = parsed.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
  const timePart = parsed.toLocaleTimeString("en-GB", {
    timeZone: "Asia/Jakarta",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return `${datePart} ${timePart}`;
}

export default function OwnerReportsPage() {
  const beginner = useBeginner();
  const {
    journals: demoJournals,
    accounts: demoAccounts,
    payables: demoPayables,
    taxEntityType,
    priorYtdGrossRevenue,
  } = useFinanceStore();
  const { demoMode, me } = useOwnerSession();
  const { selectedOutletId, startDate, endDate } = useOwnerFilterStore();

  const [groupFilter, setGroupFilter] = useState<ReportGroup>("Semua");
  const [selectedReport, setSelectedReport] = useState<ReportCatalogEntry>(REPORT_CATALOG_23[17]); // Default #18 Laba Rugi
  const [exportError, setExportError] = useState<string | null>(null);

  const currentMonth = startDate
    ? startDate.slice(0, 7)
    : new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }).slice(0, 7);
  const canQueryLive = !demoMode && Boolean(me?.businessId);

  const scope = JSON.stringify([demoMode, me?.businessId, selectedOutletId, startDate, endDate]);
  const [bundleScope, setBundleScope] = useState("");
  const [packing, setPacking] = useState(false);
  const bulk = scope === bundleScope;
  const details = bulk || selectedReport.no === 15;
  const accountingQuery = useQuery({
    queryKey: ["owner-accounting", me?.businessId, startDate, endDate, selectedOutletId, details],
    queryFn: () =>
      lumaposApi.getFinancialStatements(
        startDate,
        endDate,
        selectedOutletId || undefined,
        details
      ),
    enabled: canQueryLive,
  });

  const financeQuery = useQuery({
    queryKey: ["owner-finance", "report", me?.businessId, selectedOutletId],
    queryFn: () =>
      lumaposApi.getOwnerFinance(selectedOutletId || undefined) as Promise<LiveFinanceForReport>,
    enabled: canQueryLive && (bulk || [5, 22].includes(selectedReport.no)),
  });

  const overviewQuery = useQuery({
    queryKey: ["owner-overview", me?.businessId, selectedOutletId, startDate, endDate],
    queryFn: () =>
      lumaposApi.getOwnerOverview({
        outletId: selectedOutletId || undefined,
        startDate,
        endDate,
      }) as Promise<LiveOverviewForReport>,
    enabled: canQueryLive && (bulk || [1, 2, 3, 4].includes(selectedReport.no)),
  });

  const inventoryQuery = useQuery({
    queryKey: ["owner-inventory", "report", me?.businessId, selectedOutletId, startDate, endDate],
    queryFn: () =>
      lumaposApi.getOwnerInventory(selectedOutletId || undefined, startDate, endDate, true) as Promise<LiveInventoryForReport>,
    enabled: canQueryLive && (bulk || [8, 9, 10, 11].includes(selectedReport.no)),
  });

  const purchasesQuery = useQuery({
    queryKey: ["owner-purchases", "report", me?.businessId, selectedOutletId, startDate, endDate],
    queryFn: () =>
      lumaposApi.getOwnerPurchases(selectedOutletId || undefined, startDate, endDate, true) as Promise<LivePurchasesForReport>,
    enabled: canQueryLive && (bulk || selectedReport.no === 12),
  });

  const staffQuery = useQuery({
    queryKey: ["owner-staff", me?.businessId, currentMonth, selectedOutletId],
    queryFn: () =>
      lumaposApi.getOwnerStaff(currentMonth, selectedOutletId || undefined) as Promise<LiveStaffPayload>,
    enabled: canQueryLive && (bulk || selectedReport.no === 6),
  });

  const shiftQuery = useQuery({
    queryKey: ["owner-staff", "shifts", me?.businessId, startDate, endDate, selectedOutletId],
    queryFn: () => lumaposApi.getShiftReport(startDate, endDate, selectedOutletId || undefined),
    enabled: canQueryLive && (bulk || selectedReport.no === 13),
  });

  const securityQuery = useQuery({
    queryKey: ["owner-security", "report", me?.businessId, selectedOutletId, startDate, endDate],
    queryFn: () =>
      lumaposApi.getOwnerSecurity(selectedOutletId || undefined, { startDate, endDate, view: "report" }) as Promise<LiveSecurityForReport>,
    refetchInterval: (q) => approvalRefreshDelay(
      q.state.data?.approvals?.filter((a) => a.status === "pending").map((a) => a.expires_at) ?? []
    ),
    enabled: canQueryLive && (bulk || selectedReport.no === 14),
  });

  const crmQuery = useQuery({
    queryKey: ["owner-crm", me?.businessId],
    queryFn: () => lumaposApi.getOwnerCrm() as Promise<LiveCrmForReport>,
    enabled: canQueryLive && (bulk || selectedReport.no === 7),
  });

  const st = useMemo(
    () =>
      demoMode
        ? computeSakEmkmStatements(demoJournals, taxEntityType, priorYtdGrossRevenue)
        : computeLiveSakEmkmStatements(accountingQuery.data),
    [demoMode, demoJournals, taxEntityType, priorYtdGrossRevenue, accountingQuery.data]
  );

  const visibleReports = REPORT_CATALOG_23.filter(
    (r) => groupFilter === "Semua" || r.group === groupFilter
  );

  const subtitleFor = (no: number) => !demoMode && [5,8,9,10,22].includes(no)
    ? `Posisi saat ini • ${selectedOutletId ? "Filter Cabang Aktif" : "Seluruh Cabang"}`
    : demoMode
    ? "Periode Simulasi • Seluruh Cabang"
    : `Periode ${startDate} s/d ${endDate} • ${selectedOutletId ? "Filter Cabang Aktif" : "Seluruh Cabang"}`;

  const activeQueryError = canQueryLive
    ? (accountingQuery.isError
        ? (accountingQuery.error as Error)?.message
        : null) ||
      ([5, 22].includes(selectedReport.no) && financeQuery.isError
        ? (financeQuery.error as Error)?.message
        : null) ||
      ([1, 2, 3, 4].includes(selectedReport.no) && overviewQuery.isError
        ? (overviewQuery.error as Error)?.message
        : null) ||
      ([8, 9, 10, 11].includes(selectedReport.no) && inventoryQuery.isError
        ? (inventoryQuery.error as Error)?.message
        : null) ||
      (selectedReport.no === 12 && purchasesQuery.isError
        ? (purchasesQuery.error as Error)?.message
        : null) ||
      (selectedReport.no === 13 && shiftQuery.isError ? shiftQuery.error.message : null) ||
      (selectedReport.no === 6 && staffQuery.isError
        ? (staffQuery.error as Error)?.message
        : null) ||
      (selectedReport.no === 14 && securityQuery.isError
        ? (securityQuery.error as Error)?.message
        : null) ||
      (selectedReport.no === 7 && crmQuery.isError
        ? (crmQuery.error as Error)?.message
        : null)
    : null;

  const buildActiveExportPayload = (report = selectedReport): ExportTablePayload => {
    const title = `#${report.no} ${report.title}`;
    const periodSubtitle = subtitleFor(report.no);

    switch (report.no) {
      case 1:
        return {
          title,
          subtitle: `${periodSubtitle} • Ringkasan Penjualan & Margin`,
          headers: ["Indikator Penjualan", "Keterangan", "Nilai (Rp)"],
          numericColumns: [2],
          skipAutoTotal: true,
          rows: [
            ["Penjualan Bruto (Gross Sales)", "CoA 4101 — Total penjualan sebelum potongan", st.pnl.grossSales],
            ["Diskon & Voucher Penjualan", "CoA 4102 — Pengurang penjualan", -st.pnl.salesDiscounts],
            ["Retur & Void Penjualan", "CoA 4103 — Pengembalian dana / pembatalan", -st.pnl.salesReturns],
            ["Penjualan Bersih (Net Sales)", "Omzet bersih yang diakui", st.pnl.netSales],
            ["Harga Pokok Penjualan (HPP)", "CoA 5101 — Modal bahan/produk terjual", -st.pnl.cogs],
            ["Laba Kotor (Gross Profit)", `Margin Kotor ${st.pnl.gpmPct}%`, st.pnl.grossProfit],
            ["Total Biaya Operasional (OPEX)", "CoA 6101–6108", -st.pnl.totalOpex],
            ["Laba Bersih (Net Profit)", `Margin Bersih ${st.pnl.npmPct}%`, st.pnl.netProfit],
          ],
        };

      case 2: {
        const series = demoMode
          ? [
              { date: toWibDate(new Date(Date.now() - 2 * 86_400_000).toISOString()), revenue: 2150000, gross_profit: 1180000 },
              { date: toWibDate(new Date(Date.now() - 86_400_000).toISOString()), revenue: 2680000, gross_profit: 1475000 },
              { date: toWibDate(new Date().toISOString()), revenue: st.pnl.netSales || 3120000, gross_profit: st.pnl.grossProfit || 1720000 },
            ]
          : overviewQuery.data?.balance_series ?? [];
        return {
          title,
          subtitle: `${periodSubtitle} • Tren Harian`,
          headers: ["Tanggal", "Omzet Harian (Rp)", "Laba Kotor (Rp)", "Margin Kotor (%)"],
          numericColumns: [1, 2],
          rows: series.map((s) => {
            const rev = Number(s.revenue ?? 0);
            const gp = Number(s.gross_profit ?? 0);
            const pct = rev > 0 ? `${((gp / rev) * 100).toFixed(1)}%` : "0%";
            return [toWibDate(String(s.date)), rev, gp, pct];
          }),
        };
      }

      case 3: {
        const abcSource = demoMode
          ? [
              { id: "d-1", name: "Kopi Susu Gula Aren", qty_sold: 145, revenue: 3625000 },
              { id: "d-2", name: "Croissant Butter Premium", qty_sold: 64, revenue: 1792000 },
              { id: "d-3", name: "Matcha Oat Latte", qty_sold: 42, revenue: 1344000 },
              { id: "d-4", name: "Air Mineral 600ml", qty_sold: 55, revenue: 440000 },
            ]
          : overviewQuery.data?.abc_products ??
            overviewQuery.data?.watchlist_products?.top_selling ??
            [];
        const totalRev = abcSource.reduce((s, p) => s.plus(p.revenue ?? 0), new Decimal(0));
        let runningRev = new Decimal(0);
        const gpmRatio = new Decimal(st.pnl.gpmPct).div(100);
        return {
          title,
          subtitle: `${periodSubtitle} • Analisis ABC (${abcSource.length} produk)`,
          headers: ["Produk", "Kelas ABC", "Qty Terjual", "Omzet (Rp)", "Laba Kotor Est. (Rp)"],
          numericColumns: [2, 3, 4],
          rows: abcSource.map((p) => {
            const rev = new Decimal(p.revenue ?? 0);
            runningRev = runningRev.plus(rev);
            const share = totalRev.gt(0) ? runningRev.div(totalRev).toNumber() : 1;
            const abcClass =
              share <= 0.7 ? "Kelas A (Bintang)" : share <= 0.9 ? "Kelas B (Stabil)" : "Kelas C (Slow)";
            return [
              p.name,
              abcClass,
              Number(p.qty_sold ?? 0),
              rev.toNumber(),
              rev.times(gpmRatio).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber(),
            ];
          }),
        };
      }

      case 4: {
        const cats = demoMode
          ? [
              { category_name: "Minuman Signature", amount: 4969000 },
              { category_name: "Pastry & Bakery", amount: 1792000 },
              { category_name: "Retail & Kemasan", amount: 440000 },
            ]
          : overviewQuery.data?.category_breakdown ?? [];
        const total = cats.reduce((s, c) => s.plus(c.amount ?? 0), new Decimal(0));
        return {
          title,
          subtitle: `${periodSubtitle} • Kontribusi Kategori`,
          headers: ["Kategori", "Total Omzet (Rp)", "Kontribusi"],
          numericColumns: [1],
          rows: cats.map((c) => {
            const amt = new Decimal(c.amount ?? 0);
            const pct = total.gt(0) ? `${amt.div(total).times(100).toFixed(1)}%` : "0%";
            return [c.category_name || "Lainnya", amt.toNumber(), pct];
          }),
        };
      }

      case 5: {
        const accs = demoMode
          ? demoAccounts.map((a) => ({
              id: a.id,
              name: a.name,
              account_type: a.accountType,
              coa_code: a.coaCode,
              mdr_rate_pct: a.mdrRatePct,
              mdr_min_amount: 0,
              current_balance: a.currentBalance,
            }))
          : financeQuery.data?.accounts ?? [];
        return {
          title,
          subtitle: `${periodSubtitle} • Akun Pembayaran & Aturan MDR`,
          headers: ["Nama Akun", "Tipe", "CoA", "Aturan MDR", "Saldo Saat Ini (Rp)"],
          numericColumns: [4],
          rows: accs.map((a) => {
            const rate = Number(a.mdr_rate_pct ?? 0);
            const minAmt = Number(a.mdr_min_amount ?? 0);
            const mdrLabel =
              rate <= 0
                ? "0% (Gratis)"
                : minAmt > 0
                ? `${rate}% (> ${formatIDR(minAmt)})`
                : `${rate}% (Semua transaksi)`;
            return [a.name, a.account_type, a.coa_code, mdrLabel, Number(a.current_balance ?? 0)];
          }),
        };
      }

      case 6: {
        const members = demoMode
          ? [
              {
                full_name: "Rina Kartika",
                email: "rina@demo.local",
                outlet_name: "Cabang Pusat",
                role: "cashier",
                shifts_this_month: 22,
                base_salary: 2800000,
                accrued_commission: 350000,
                auto_shortage_deduction: 0,
                auto_late_deduction: 25000,
                manual_deductions: 0,
              },
            ]
          : staffQuery.data?.staffMemberships ?? [];
        return {
          title,
          subtitle: `${periodSubtitle} • Rekap Staf & Payroll (${currentMonth})`,
          headers: ["Nama Staf", "Cabang", "Role", "Jumlah Shift", "Gaji Pokok (Rp)", "Komisi/Bonus (Rp)", "Potongan (Rp)"],
          numericColumns: [3, 4, 5, 6],
          rows: members.map((m) => {
            const ded = new Decimal(m.auto_shortage_deduction ?? 0)
              .plus(m.auto_late_deduction ?? 0)
              .plus(m.manual_deductions ?? 0)
              .toNumber();
            return [
              m.full_name || m.email || "Staf",
              m.outlet_name || "Pusat",
              m.role,
              Number(m.shifts_this_month ?? 0),
              Number(m.base_salary ?? 0),
              Number(m.accrued_commission ?? 0),
              -ded,
            ];
          }),
        };
      }

      case 7: {
        const vouchers = demoMode
          ? [
              {
                id: "v-1",
                code: "HEMAT10",
                name: "Promo Member 10%",
                discount_type: "percentage",
                discount_value: 10,
                usage_count: 18,
                is_active: true,
              },
            ]
          : crmQuery.data?.vouchers ?? [];
        return {
          title,
          subtitle: `${periodSubtitle} • Pemakaian kupon kumulatif • Total Diskon Periode: ${formatIDR(st.pnl.salesDiscounts)}`,
          headers: ["Kode Voucher", "Nama Promo", "Nilai Diskon", "Jumlah Klaim", "Status"],
          numericColumns: [3],
          rows: [
            ...vouchers.map((v) => [
              v.code,
              v.name || "-",
              v.discount_type === "percentage"
                ? `${Number(v.discount_value)}%`
                : formatIDR(Number(v.discount_value)),
              Number(v.usage_count ?? 0),
              v.is_active ? "Aktif" : "Nonaktif",
            ]),
          ],
        };
      }

      case 8: {
        const balances = demoMode
          ? [
              { sku: "KOP-001", product_name: "Biji Kopi Arabika 1kg", variant_name: null, outlet_name: "Cabang Pusat", qty_on_hand: 14, reorder_point: 5, avg_cost: 165000 },
              { sku: "SUS-001", product_name: "Susu UHT Full Cream 1L", variant_name: null, outlet_name: "Cabang Pusat", qty_on_hand: 8, reorder_point: 10, avg_cost: 19500 },
            ]
          : inventoryQuery.data?.balances ?? [];
        return {
          title,
          subtitle: `${periodSubtitle} • Saldo Stok Gudang`,
          headers: ["SKU", "Produk", "Cabang", "Qty Stok", "Qty ROP", "HPP Rata-Rata (Rp)"],
          numericColumns: [3, 4, 5],
          skipAutoTotal: true,
          rows: balances.map((b) => [
            b.sku,
            b.variant_name ? `${b.product_name} (${b.variant_name})` : b.product_name,
            b.outlet_name,
            Number(b.qty_on_hand ?? 0),
            Number(b.reorder_point ?? 0),
            Number(("stock_unit_cost" in b && b.stock_unit_cost != null) ? b.stock_unit_cost : b.avg_cost ?? 0),
          ]),
        };
      }

      case 9: {
        const balances = demoMode
          ? [
              { sku: "KOP-001", product_name: "Biji Kopi Arabika 1kg", variant_name: null, outlet_name: "Cabang Pusat", qty_on_hand: 14, avg_cost: 165000 },
              { sku: "SUS-001", product_name: "Susu UHT Full Cream 1L", variant_name: null, outlet_name: "Cabang Pusat", qty_on_hand: 8, avg_cost: 19500 },
            ]
          : inventoryQuery.data?.balances ?? [];
        let grandTotal = new Decimal(0);
        const rows: (string | number)[][] = balances.map((b) => {
          const qty = new Decimal(b.qty_on_hand ?? 0);
          const cost = new Decimal("stock_unit_cost" in b && b.stock_unit_cost != null ? b.stock_unit_cost : b.avg_cost ?? 0);
          const val = "stock_value" in b && b.stock_value != null
            ? new Decimal(b.stock_value) : qty.times(cost).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
          grandTotal = grandTotal.plus(val);
          return [
            b.sku,
            b.variant_name ? `${b.product_name} (${b.variant_name})` : b.product_name,
            b.outlet_name,
            qty.toNumber(),
            cost.toNumber(),
            val.toNumber(),
          ];
        });
        if (rows.length > 0) {
          rows.push(["TOTAL", "Total Valuasi Aset Persediaan", "-", 0, 0, grandTotal.toNumber()]);
        }
        return {
          title,
          subtitle: `Saldo saat ini • Metode biaya usaha`,
          headers: ["SKU", "Produk", "Cabang", "Qty Stok", "HPP Satuan (Rp)", "Total Nilai (Rp)"],
          numericColumns: [3, 4, 5],
          skipAutoTotal: true,
          rows,
        };
      }

      case 10: {
        const critical = demoMode
          ? [{ product_name: "Susu UHT Full Cream 1L", outlet_name: "Cabang Pusat", qty_on_hand: 8, reorder_point: 10 }]
          : (inventoryQuery.data?.balances ?? []).filter(
              (b) => Number(b.qty_on_hand ?? 0) <= Number(b.reorder_point ?? 0)
            );
        const batches = demoMode
          ? []
          : (inventoryQuery.data?.batches ?? []).filter((bt) => Boolean(bt.expiry_date));
        const rows: (string | number)[][] = [
          ...critical.map((b) => [
            b.product_name,
            b.outlet_name,
            Number(b.qty_on_hand ?? 0),
            `ROP min ${Number(b.reorder_point ?? 0)}`,
            Number(b.qty_on_hand ?? 0) <= 0 ? "Habis / Minus" : "Stok Kritis",
          ]),
          ...batches.map((bt) => [
            `${bt.product_name} (${bt.batch_no || "Batch"})`,
            bt.outlet_name,
            Number(bt.remaining_qty ?? 0),
            `Exp: ${toWibDate(bt.expiry_date)}`,
            "Pantau Kedaluwarsa",
          ]),
        ];
        return {
          title,
          subtitle: `${periodSubtitle} • Stok Kritis & Batch Expired`,
          headers: ["Produk / Batch", "Cabang", "Qty Sisa", "Batas / Expired", "Status"],
          numericColumns: [2],
          rows,
        };
      }

      case 11: {
        const opnames = demoMode
          ? [
              {
                opname_number: "OPN-DEMO-001",
                created_at: new Date().toISOString(),
                outlet_name: "Cabang Pusat",
                items: [{}, {}],
                total_variance_value: -39000,
                status: "posted",
              },
            ]
          : inventoryQuery.data?.opnames ?? [];
        return {
          title,
          subtitle: `${periodSubtitle} • Riwayat Stock Opname`,
          headers: ["No Opname", "Tanggal", "Cabang", "Jumlah Item", "Nilai Selisih (Rp)", "Status"],
          numericColumns: [3, 4],
          rows: opnames.map((o) => [
            o.opname_number,
            toWibDate(o.created_at),
            o.outlet_name,
            Array.isArray(o.items) ? o.items.length : 0,
            Number(o.total_variance_value ?? 0),
            o.status,
          ]),
        };
      }

      case 12: {
        const pos = demoMode
          ? [
              {
                po_number: "PO-202612-019",
                created_at: new Date().toISOString(),
                supplier_name: "PT Distribusi Bahan Kafe Nusantara",
                outlet_name: "Cabang Pusat",
                payment_type: "credit_ap",
                status: "received",
                total_amount: 2396000,
              },
            ]
          : purchasesQuery.data?.purchaseOrders ?? [];
        return {
          title,
          subtitle: `${periodSubtitle} • Rekap Purchase Order Supplier`,
          headers: ["No PO", "Tanggal", "Supplier", "Cabang", "Pembayaran", "Status", "Total (Rp)"],
          numericColumns: [6],
          rows: pos.map((po) => [
            po.po_number,
            toWibDate(po.created_at),
            po.supplier_name,
            po.outlet_name,
            po.payment_type,
            po.status,
            Number(po.total_amount ?? 0),
          ]),
        };
      }

      case 13:
        return shiftReport(title, periodSubtitle, demoMode ? [{
          id: "demo", opened_at: new Date(Date.now() - 28800000).toISOString(),
          closed_at: new Date().toISOString(), status: "closed", cashier_name: "Rina Kartika",
          outlet_name: "Cabang Pusat", orders: 25, opening_cash: 500000, cash: 2000000,
          non_cash: 250000, kasbon: 0, refund: 0, cash_in: 0, petty: 50000, cash_drop: 0,
          expected_cash: 2450000, actual_cash: 2450000, cash_variance: 0,
        }] : shiftQuery.data ?? [], toWibDateTime);

      case 14: {
        const approvals = demoMode
          ? []
          : securityQuery.data?.approvals ?? [];
        const cancels = demoMode
          ? [
              {
                created_at: new Date().toISOString(),
                cancel_type: "item_removed",
                outlet_name: "Cabang Pusat",
                cashier_name: "Rina Kartika",
                product_name_snapshot: "Kopi Susu Gula Aren",
                cancelled_qty: 1,
                cancelled_value: 25000,
              },
            ]
          : securityQuery.data?.cartCancellations ?? [];
        const rows: (string | number)[][] = [
          ...approvals.map((a) => [
            toWibDateTime(a.created_at),
            `Approval: ${a.request_type} (${a.status})`,
            a.outlet_name || "Cabang",
            a.requested_by_name || "Kasir",
            a.reason || "-",
            Number(a.payload?.amount ?? a.payload?.net_amount ?? 0),
          ]),
          ...cancels.map((c) => [
            toWibDateTime(c.created_at),
            `Hapus Keranjang (${c.cancel_type})`,
            c.outlet_name || "Cabang",
            c.cashier_name || "Kasir",
            `${c.product_name_snapshot} (${Number(c.cancelled_qty)}x)`,
            Number(c.cancelled_value ?? 0),
          ]),
        ];
        return {
          title,
          subtitle: `${periodSubtitle} • Log Void, Refund & Batal Keranjang`,
          headers: ["Waktu", "Tipe Kejadian", "Cabang", "Pelaku", "Keterangan", "Nilai (Rp)"],
          numericColumns: [5],
          rows,
        };
      }

      case 15: {
        const liveJournals = demoMode
          ? demoJournals.map((j) => ({
              entry_date: j.entryDate,
              entry_number: j.entryNumber,
              description: j.description,
              lines: j.lines,
            }))
          : accountingQuery.data?.journals ?? [];
        return journalReport(title, periodSubtitle, liveJournals);
      }

      case 16: {
        const countByCoa = new Map<string, number>();
        if (demoMode) {
          for (const je of demoJournals) {
            for (const ln of je.lines) {
              countByCoa.set(ln.accountCode, (countByCoa.get(ln.accountCode) ?? 0) + 1);
            }
          }
        } else {
          for (const row of accountingQuery.data?.trial_balance ?? []) {
            countByCoa.set(row.code, row.line_count);
          }
        }
        const active = st.trialBalance.filter(
          (r) => r.totalDebit !== 0 || r.totalCredit !== 0 || r.endingBalance !== 0
        );
        return {
          title,
          subtitle: `${periodSubtitle} • Ringkasan Buku Besar per Akun CoA`,
          headers: ["Kode CoA", "Nama Akun", "Jumlah Baris", "Debit Periode (Rp)", "Kredit Periode (Rp)", "Saldo Akhir (Rp)"],
          numericColumns: [2, 3, 4, 5],
          skipAutoTotal: true,
          rows: [
            ...active.map((r) => [
              r.code, r.name, countByCoa.get(r.code) ?? 0, r.totalDebit, r.totalCredit, r.endingBalance,
            ]),
            ["TOTAL", "Mutasi periode", active.reduce((n,r) => n + (countByCoa.get(r.code) ?? 0), 0),
              st.tbTotalDebit, st.tbTotalCredit, "-"],
          ],
        };
      }

      case 17: {
        const activeTb = st.trialBalance.filter(
          (r) => r.totalDebit !== 0 || r.totalCredit !== 0 || r.endingBalance !== 0
        );
        const sourceRows = activeTb.length > 0 ? activeTb : st.trialBalance;
        return {
          title,
          subtitle: `${periodSubtitle} • Neraca Saldo (${st.isJournalBalanced ? "SEIMBANG" : "SELISIH"})`,
          headers: ["Kode CoA", "Nama Akun", "Kategori", "Debit Periode (Rp)", "Kredit Periode (Rp)", "Saldo Akhir (Rp)"],
          numericColumns: [3, 4, 5],
          skipAutoTotal: true,
          rows: [
            ...sourceRows.map((r) => [r.code, r.name, r.category, r.totalDebit, r.totalCredit, r.endingBalance]),
            ["TOTAL", "Verifikasi Keseimbangan Debit = Kredit", "-", st.tbTotalDebit, st.tbTotalCredit, new Decimal(st.tbTotalDebit).minus(st.tbTotalCredit).toNumber()],
          ],
        };
      }

      case 18: {
        const pnlCategories = new Set([
          "revenue",
          "contra_revenue",
          "other_revenue",
          "cogs",
          "expense",
          "tax_expense",
        ]);
        const pnlRows = st.trialBalance.filter(
          (r) =>
            pnlCategories.has(r.category) &&
            (r.totalDebit !== 0 || r.totalCredit !== 0 || r.endingBalance !== 0)
        );
        return {
          title,
          subtitle: `${periodSubtitle} • Laporan Laba Rugi (SAK EMKM)`,
          headers: ["Kode CoA", "Nama Akun Laba Rugi", "Kategori", "Saldo (Rp)"],
          numericColumns: [3],
          skipAutoTotal: true,
          rows: [
            ...pnlRows.map((r) => [
              r.code,
              r.name,
              r.category,
              r.category === "revenue" || r.category === "other_revenue"
                ? r.endingBalance
                : -r.endingBalance,
            ]),
            ["TOTAL", "Laba Kotor (Gross Profit)", `GPM ${st.pnl.gpmPct}%`, st.pnl.grossProfit],
            ["TOTAL", "Laba Bersih (Net Profit)", `NPM ${st.pnl.npmPct}%`, st.pnl.netProfit],
          ],
        };
      }

      case 19:
        return {
          title,
          subtitle: `${periodSubtitle} • Laporan Arus Kas (SAK EMKM)`,
          headers: ["Aktivitas Arus Kas", "Keterangan", "Nilai (Rp)"],
          numericColumns: [2],
          skipAutoTotal: true,
          rows: [
            ["Arus Kas Masuk Operasional", "Kas, bank dan pelunasan piutang", st.cashFlow.operatingIn],
            ["Arus Kas Keluar Operasional", "Pembelian dibayar, beban dan pengembalian dana", -st.cashFlow.operatingOut],
            ["Arus Kas Neto Aktivitas Operasional", "Masuk - Keluar Operasional", st.cashFlow.netOperating],
            ["Arus Kas Aktivitas Investasi", "Pembelian aset tetap / peralatan usaha", st.cashFlow.netInvesting],
            ["Arus Kas Aktivitas Pendanaan", "Setoran modal dan penarikan pemilik", st.cashFlow.netFinancing],
            ["Kenaikan / (Penurunan) Kas Bersih", "Total perubahan kas periode ini", st.cashFlow.netChange],
          ],
        };

      case 20:
        return {
          title,
          subtitle: `${periodSubtitle} • Neraca Kumulatif s/d ${endDate} (${st.balanceSheet.isBalanced ? "SEIMBANG" : "SELISIH"})`,
          headers: ["Kelompok Neraca", "Pos Akun", "Saldo (Rp)"],
          numericColumns: [2],
          skipAutoTotal: true,
          rows: [
            ["ASET LANCAR", "Kas & Bank (1101–1103)", st.balanceSheet.cashAndBank],
            ["ASET LANCAR", "Piutang Settlement QRIS/EDC/Ojol (1104)", st.balanceSheet.settlementReceivable],
            ["ASET LANCAR", "Piutang Pelanggan / Kasbon (1105)", st.balanceSheet.customerReceivable],
            ["ASET LANCAR", "Persediaan Barang & Bahan (1201)", st.balanceSheet.inventory],
            ["ASET TETAP", "Aset Tetap Bruto (1301)", st.balanceSheet.fixedAssetsGross],
            ["ASET TETAP", "Akumulasi Penyusutan (1309)", -st.balanceSheet.accumDep],
            ["TOTAL ASET", "Total Aset Lancar + Aset Tetap Neto", st.balanceSheet.totalAssets],
            ["KEWAJIBAN", "Hutang Supplier (2101)", st.balanceSheet.apSupplier],
            ["KEWAJIBAN", "Hutang Pajak PPN/PB1 & PPh (2102, 2104)", st.balanceSheet.taxPayable],
            ["KEWAJIBAN", "Hutang Service Charge & Komisi (2103)", st.balanceSheet.otherPayable],
            ["TOTAL KEWAJIBAN", "Jumlah Kewajiban", st.balanceSheet.totalLiabilities],
            ["EKUITAS", "Modal Disetor Pemilik (3101)", st.balanceSheet.paidInCapital],
            ["EKUITAS", "Laba Ditahan (3103)", st.balanceSheet.retainedEarnings],
            ["EKUITAS", "Laba Bersih Periode Berjalan", st.balanceSheet.currentNetProfit],
            ["EKUITAS", "Prive Pemilik (3102)", -st.balanceSheet.prive],
            ["TOTAL KEWAJIBAN + EKUITAS", "Verifikasi Neraca", st.balanceSheet.totalLiabilitiesAndEquity],
          ],
        };

      case 21:
        return {
          title,
          subtitle: `${periodSubtitle} • Laporan Perubahan Modal (SAK EMKM)`,
          headers: ["Komponen Ekuitas", "Keterangan", "Nilai (Rp)"],
          numericColumns: [2],
          skipAutoTotal: true,
          rows: [
            ["Modal Disetor (CoA 3101)", "Modal awal & tambahan setoran pemilik", st.balanceSheet.paidInCapital],
            ["Laba Ditahan (CoA 3103)", "Akumulasi laba periode sebelumnya", st.balanceSheet.retainedEarnings],
            ["(+) Laba Bersih Periode Berjalan", `Periode ${startDate} s/d ${endDate}`, st.balanceSheet.currentNetProfit],
            ["(-) Prive Pemilik (CoA 3102)", "Pengambilan dana pribadi pemilik", -st.balanceSheet.prive],
            ["(=) Modal Akhir Pemilik", "Total Ekuitas Akhir", st.balanceSheet.endingEquity],
          ],
        };

      case 22: {
        const liveLedgers = demoMode
          ? demoPayables.map((p) => ({
              id: p.id,
              ledger_type: "ap_supplier" as const,
              party_name: `${p.supplierName} (${p.poNumber})`,
              remaining_amount: Math.max(0, p.originalAmount - p.paidAmount),
              due_date: p.dueDate,
            }))
          : (financeQuery.data?.apArLedgers ?? []).filter((l) =>
              new Decimal(l.remaining_amount ?? 0).gt(0)
            );
        return {
          title,
          subtitle: periodSubtitle,
          headers: ["Pihak", "Tipe", "0–30 Hari (Rp)", "31–60 Hari (Rp)", ">60 Hari (Rp)", "Total Sisa (Rp)"],
          numericColumns: [2, 3, 4, 5],
          rows: liveLedgers.map((l) => {
            const rem = new Decimal(l.remaining_amount ?? 0).toNumber();
            const ageDays = l.due_date
              ? Math.max(
                  0,
                  Math.floor(
                    (Date.now() - new Date(`${toWibDate(l.due_date)}T00:00:00+07:00`).getTime()) /
                      86_400_000
                  )
                )
              : 0;
            return [
              l.party_name || "Pihak Terkait",
              l.ledger_type === "ap_supplier" ? "Hutang (AP)" : "Piutang (AR)",
              ageDays <= 30 ? rem : 0,
              ageDays > 30 && ageDays <= 60 ? rem : 0,
              ageDays > 60 ? rem : 0,
              rem,
            ];
          }),
        };
      }

      case 23:
      default: {
        const ppnPayable = st.trialBalance.find((r) => r.code === "2102")?.endingBalance ?? 0;
        return {
          title,
          subtitle: `${periodSubtitle} • Rekap Pajak UMKM PP No. 55/2022`,
          headers: ["Komponen Pajak", "Status WP", "Nilai Dasar (Rp)", "Pajak Terutang (Rp)"],
          numericColumns: [2, 3],
          skipAutoTotal: true,
          rows: [
            [
              "Omzet Bruto Kumulatif YTD",
              st.taxEstimate.taxEntityType === "individual" ? "OP (Threshold 500jt)" : "Badan Usaha",
              st.taxEstimate.ytdGrossRevenue,
              0,
            ],
            [
              "Omzet Kena Pajak Periode Ini (PPh Final 0,5%)",
              st.taxEstimate.taxEntityType === "individual" ? "OP (PP 55/2022)" : "Badan (PP 55/2022)",
              st.taxEstimate.taxablePeriodRevenue,
              st.taxEstimate.estimatedPphFinal,
            ],
            [
              "Saldo Hutang PPN / PB1 Keluaran (CoA 2102)",
              "Pajak Daerah / PPN",
              st.pnl.grossSales,
              ppnPayable,
            ],
          ],
        };
      }
    }
  };

  const sources = [accountingQuery, financeQuery, overviewQuery, inventoryQuery, purchasesQuery,
    staffQuery, shiftQuery, securityQuery, crmQuery];
  const bundleFailed = bulk && !demoMode && sources.some(q => q.isError);
  const ready = demoMode || (canQueryLive && sources.every(q => q.isSuccess && !q.isFetching && q.data != null));
  const exportBundle = async () => {
    setExportError(null);
    if (!bulk || bundleFailed) {
      setBundleScope(scope);
      if (bundleFailed) sources.forEach(q => { if (q.isError) void q.refetch(); });
      return;
    }
    if (!ready || packing) return;
    setPacking(true);
    try {
      const { downloadReportBundle } = await import("@/lib/exports/reportBundle");
      await downloadReportBundle(REPORT_CATALOG_23.map(buildActiveExportPayload),
        demoMode ? "simulasi" : `${startDate}-${endDate}-${selectedOutletId || "semua"}`);
      setBundleScope("");
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "Gagal membuat ZIP.");
    } finally {
      setPacking(false);
    }
  };

  const handleExportCsv = () => {
    const payload = activePayload;
    const csv = buildCsvString(payload);
    triggerBrowserDownload(csv, `lumapos-laporan-${selectedReport.no}.csv`, "text/csv;charset=utf-8");
  };

  const handleExportExcel = async () => {
    const payload = activePayload;
    try {
      const res = await fetch("/api/exports/excel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const xml = await res.text();
        triggerBrowserDownload(
          xml,
          `lumapos-laporan-${selectedReport.no}.xls`,
          "application/vnd.ms-excel;charset=utf-8"
        );
        return;
      }
    } catch {
      // Fallback ke generator XML lokal bila jaringan terputus.
    }
    const xml = buildExcelXmlString(payload);
    triggerBrowserDownload(
      xml,
      `lumapos-laporan-${selectedReport.no}.xls`,
      "application/vnd.ms-excel;charset=utf-8"
    );
  };

  const handleExportPdf = async () => {
    setExportError(null);
    const payload = activePayload;
    try {
      const res = await fetch("/api/exports/pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errJson = (await res.json().catch(() => null)) as { error?: string } | null;
        setExportError(errJson?.error || "Gagal menyiapkan dokumen cetak PDF.");
        return;
      }
      const html = await res.text();
      // Cetak via hidden iframe agar tidak pernah diblokir popup blocker browser setelah await fetch()
      const iframe = document.createElement("iframe");
      iframe.style.position = "fixed";
      iframe.style.right = "0";
      iframe.style.bottom = "0";
      iframe.style.width = "0";
      iframe.style.height = "0";
      iframe.style.border = "0";
      document.body.appendChild(iframe);
      const cleanup = () => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      };
      iframe.onload = () => {
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
        } finally {
          window.setTimeout(cleanup, 2000);
        }
      };
      const doc = iframe.contentDocument;
      if (doc) {
        doc.open();
        doc.write(html);
        doc.close();
      } else {
        cleanup();
        setExportError("Browser tidak mendukung cetak iframe; silakan coba ekspor Excel/CSV.");
      }
    } catch {
      setExportError("Koneksi terputus saat merender dokumen PDF.");
    }
  };

  const activePayload = buildActiveExportPayload();
  const periodDetail = [13, 15].includes(selectedReport.no);
  const preview = useReportPages(activePayload.rows,
    [me?.businessId, selectedReport.no, selectedOutletId, startDate, endDate].join("/"), periodDetail);
  const no = selectedReport.no;
  const loadingPeriod = !demoMode && (!canQueryLive || accountingQuery.isPending ||
    (no <= 4 && overviewQuery.isPending) || ([5, 22].includes(no) && financeQuery.isPending) ||
    (no === 6 && staffQuery.isPending) || (no === 7 && crmQuery.isPending) ||
    (no >= 8 && no <= 11 && inventoryQuery.isPending) || (no === 12 && purchasesQuery.isPending) ||
    (no === 13 && shiftQuery.isPending) || (no === 14 && securityQuery.isPending));
  const exportDisabled = Boolean(activeQueryError) || loadingPeriod;

  if (beginner) {
    if (!demoMode && accountingQuery.isError) return <div role="alert" className="bento-card p-5 text-sm">
      Laporan belum bisa dimuat. Periksa koneksi dan periode.
      <button type="button" onClick={() => void accountingQuery.refetch()} className="ml-2 py-2 font-bold underline">Coba lagi</button>
    </div>;
    if (!demoMode && (!canQueryLive || accountingQuery.isPending)) return <p role="status">Memuat laporan…</p>;
    const rows: [string, number][] = [
      ["Penjualan bersih setelah diskon dan retur", st.pnl.netSales],
      ["Biaya barang terjual", -st.pnl.cogs],
      ["Laba kotor", st.pnl.grossProfit],
      ["Pendapatan lain", st.pnl.otherRevenue],
      ["Biaya usaha", -st.pnl.totalOpex],
      ["Pajak yang tercatat", -st.pnl.taxExpense],
    ];
    return <section className="bento-card mx-auto max-w-3xl p-5 text-ink-primary">
      <h2 className="text-lg font-bold">Keuntungan usaha</h2>
      <p className="my-2 text-xs text-ink-secondary tabular-nums">{startDate} hingga {endDate}</p>
      <dl>
        {rows.map(([label, amount]) => <div key={label} className="flex flex-wrap justify-between gap-2 border-b border-pastel-lilac py-3 text-sm">
          <dt>{label}</dt><dd className="font-semibold tabular-nums">{formatIDR(amount || 0)}</dd>
        </div>)}
        <div className="mt-3 flex flex-wrap justify-between gap-2 rounded-xl bg-pastel-lilac p-4 font-bold">
          <dt>{st.pnl.netProfit < 0 ? "Rugi bersih" : "Laba bersih"}</dt><dd className="tabular-nums">{formatIDR(st.pnl.netProfit)}</dd>
        </div>
      </dl>
      <div className="my-3 flex flex-wrap gap-x-5"><Term name="HPP" /><Term name="Laba bersih" /></div>
      <p className="text-xs text-ink-secondary">Pilih mode Lanjutan untuk membuka 23 laporan dan mengunduh rinciannya.</p>
    </section>;
  }

  return (
    <motion.div
      variants={bentoContainerVariants}
      initial="hidden"
      animate="visible"
      className="grid grid-cols-1 gap-4 lg:grid-cols-12"
    >
      {/* Left Column: Katalog 23 Laporan */}
      <motion.section
        variants={bentoCardVariants}
        className="bento-card flex flex-col p-4 lg:col-span-4 lg:h-[calc(100vh-185px)] lg:min-h-[540px] lg:max-h-[740px]"
      >
        <div className="mb-2.5 flex items-center justify-between">
          <h2 className="text-sm font-bold text-ink-primary">Katalog 23 Laporan Lengkap</h2>
          <span className="rounded-full bg-pastel-lilac px-2.5 py-0.5 text-[11px] font-bold text-accent-violet">
            {visibleReports.length} Laporan
          </span>
        </div>

        <button type="button" onClick={exportBundle}
          disabled={packing || (!demoMode && !canQueryLive) || (bulk && !bundleFailed && !ready)}
          className="mb-3 rounded-control bg-pastel-lilac px-3 py-2 text-xs font-bold text-ink-primary disabled:opacity-60">
          {packing ? "Membuat ZIP…" : !bulk ? "Siapkan ZIP 23 laporan" : bundleFailed ? "Data gagal dimuat · Coba lagi"
            : ready ? "Unduh ZIP (23 CSV + 23 Excel)" : "Memuat 23 laporan…"}
        </button>
        <div className="mb-3 flex flex-wrap gap-1.5">
          {(["Semua", "Penjualan", "Inventaris", "Anti-Fraud", "Akuntansi", "AP/AR & Pajak"] as ReportGroup[]).map(
            (g) => (
              <button
                key={g}
                onClick={() => setGroupFilter(g)}
                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                  groupFilter === g
                    ? "bg-pastel-lilac text-accent-violet"
                    : "bg-white/80 text-ink-secondary hover:bg-white"
                }`}
              >
                {g}
              </button>
            )
          )}
        </div>

        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
          {visibleReports.map((rep) => {
            const active = selectedReport.no === rep.no;
            return (
              <button
                key={rep.no}
                onClick={() => setSelectedReport(rep)}
                className={`flex w-full items-start gap-3 rounded-2xl border p-3 text-left transition ${
                  active
                    ? "border-accent-violet bg-pastel-lilac/65 shadow-bento"
                    : "border-pastel-lilac/80 bg-white/85 hover:border-pastel-lavender"
                }`}
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white font-mono text-[11px] font-bold text-accent-violet shadow-sm">
                  {String(rep.no).padStart(2, "0")}
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-ink-primary">{rep.title}</p>
                  <p className="mt-0.5 line-clamp-2 text-[11px] text-ink-secondary">{rep.desc}</p>
                </div>
              </button>
            );
          })}
        </div>
      </motion.section>

      {/* Right Column: Live Preview & 1-Click Export */}
      <motion.section
        variants={bentoCardVariants}
        className="bento-card flex flex-col p-5 lg:col-span-8 lg:h-[calc(100vh-185px)] lg:min-h-[540px] lg:max-h-[740px]"
      >
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-pastel-lilac pb-3.5">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-pastel-lilac text-accent-violet">
                {selectedReport.group === "Akuntansi" ? (
                  <BookOpenCheck className="h-5 w-5" strokeWidth={1.75} />
                ) : selectedReport.group === "Inventaris" ? (
                  <Boxes className="h-5 w-5" strokeWidth={1.75} />
                ) : selectedReport.group === "Anti-Fraud" ? (
                  <ShieldAlert className="h-5 w-5" strokeWidth={1.75} />
                ) : selectedReport.group === "AP/AR & Pajak" ? (
                  <Percent className="h-5 w-5" strokeWidth={1.75} />
                ) : (
                  <BarChart3 className="h-5 w-5" strokeWidth={1.75} />
                )}
              </span>
              <div>
                <span className="rounded-full bg-pastel-periwinkle/35 px-2.5 py-0.5 text-[10px] font-bold text-accent-periwinkle">
                  Laporan #{selectedReport.no} • {selectedReport.group}
                </span>
                <h2 className="mt-1 text-base font-bold text-ink-primary">{selectedReport.title}</h2>
                <p className="text-xs text-ink-secondary">{selectedReport.desc}</p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 [&>button:disabled]:opacity-50">
              <button
                disabled={exportDisabled}
                onClick={handleExportCsv}
                className="inline-flex h-9 items-center gap-1.5 rounded-control border border-pastel-lilac bg-white px-3 text-xs font-semibold text-ink-primary hover:border-pastel-lavender"
              >
                <Download className="h-3.5 w-3.5 text-accent-violet" strokeWidth={1.75} />
                <span>CSV</span>
              </button>
              <button
                disabled={exportDisabled}
                onClick={handleExportExcel}
                className="inline-flex h-9 items-center gap-1.5 rounded-control border border-semantic-up/30 bg-semantic-upBg px-3 text-xs font-semibold text-semantic-up"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Excel Formula</span>
              </button>
              <button
                disabled={exportDisabled}
                onClick={handleExportPdf}
                className="cta-pastel-gradient inline-flex h-9 items-center gap-1.5 rounded-control px-3.5 text-xs font-bold"
              >
                <FileText className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Cetak / PDF Bank</span>
              </button>
            </div>
          </div>

          {/* Error Alert jika API/Ekspor Gagal */}
          {(activeQueryError || exportError) && (
            <div className="mt-3 flex items-center justify-between gap-2 rounded-2xl border border-semantic-down/30 bg-semantic-downBg px-3.5 py-2.5 text-xs font-semibold text-semantic-down">
              <span className="inline-flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={2} />
                <span>{exportError || `Gagal memuat data laporan: ${activeQueryError}`}</span>
              </span>
              {exportError && (
                <button
                  type="button"
                  onClick={() => setExportError(null)}
                  className="text-[11px] underline"
                >
                  Tutup
                </button>
              )}
            </div>
          )}

          {/* Live Data Preview Table */}
          {periodDetail && !exportDisabled && (
            <p className="mt-3 text-xs text-ink-secondary">{activePayload.subtitle} Total dan ekspor mencakup seluruh periode.</p>
          )}
          {preview.controls}
          <div key={preview.page} role="region" aria-label="Pratinjau laporan" tabIndex={0} className="mt-4 min-h-0 min-w-0 flex-1 overflow-auto">
            {activeQueryError ? null : loadingPeriod ? (
              <p className="text-xs text-ink-secondary">Memuat periode laporan…</p>
            ) : activePayload.rows.length === 0 ? (
              <div className="flex h-48 flex-col items-center justify-center rounded-2xl border border-dashed border-pastel-lavender/70 bg-white/60 px-4 text-center">
                <p className="text-xs font-bold text-ink-primary">
                  Belum ada data untuk Laporan #{selectedReport.no} pada periode/cabang ini.
                </p>
                <p className="mt-1 text-[11px] text-ink-secondary">
                  Ubah rentang tanggal atau cabang di header atas, atau mulai catat transaksi terkait.
                </p>
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 z-10 border-b border-pastel-lilac bg-pastel-lilac/90 backdrop-blur-sm text-[11px] font-bold uppercase text-ink-secondary">
                  <tr>
                    {activePayload.headers.map((h, i) => (
                      <th
                        key={h}
                        className={`px-3 py-2.5 whitespace-nowrap ${
                          activePayload.numericColumns?.includes(i) ? "text-right" : "text-left"
                        }`}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-pastel-lilac/70">
                  {preview.visible.map((row, rIdx) => (
                    <tr key={rIdx} className="hover:bg-pastel-lilac/20">
                      {row.map((cell, cIdx) => {
                        const isNum = activePayload.numericColumns?.includes(cIdx);
                        const colHeader = (activePayload.headers[cIdx] ?? "").toLowerCase();
                        const isCountCol =
                          colHeader.includes("qty") || colHeader.includes("jumlah");
                        return (
                          <td
                            key={cIdx}
                            className={`px-3 py-2.5 ${
                              isNum
                                ? "whitespace-nowrap text-right font-semibold tabular-nums text-ink-primary"
                                : "font-medium text-ink-primary"
                            }`}
                          >
                            {isNum && typeof cell === "number"
                              ? isCountCol
                                ? cell.toLocaleString("id-ID")
                                : formatIDR(cell)
                              : cell}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        <div className="mt-5 rounded-2xl border border-pastel-lilac bg-pastel-lilac/30 p-3.5 text-[11px] text-ink-secondary">
          <strong>Siap Pengajuan Bank &amp; KUR:</strong> Ekspor PDF &amp; Excel menggunakan data jurnal double-entry real-time (Laba Bersih periode ini:{" "}
          <strong className="text-ink-primary tabular-nums">{formatIDR(st.pnl.netProfit)}</strong> • Estimasi PPh Final 0,5%:{" "}
          <strong className="text-accent-violet tabular-nums">
            {formatIDR(st.taxEstimate.estimatedPphFinal)}
          </strong>
          ).
        </div>
      </motion.section>
    </motion.div>
  );
}
