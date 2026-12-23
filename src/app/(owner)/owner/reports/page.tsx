'use client';

import { useMemo, useState } from "react";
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
} from "lucide-react";
import { computeSakEmkmStatements, useFinanceStore } from "@/stores/useFinanceStore";
import { lumaposApi } from "@/lib/api/client";
import {
  computeLiveSakEmkmStatements,
  useOwnerFilterStore,
  useOwnerSession,
  type LiveAccountingResponse,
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
  previewKey: "sales" | "peak" | "abc" | "aging" | "pnl" | "tax";
}

const REPORT_CATALOG_23: ReportCatalogEntry[] = [
  // Penjualan (7)
  { no: 1, group: "Penjualan", title: "Ringkasan Penjualan (Sales Summary)", desc: "Gross sales, diskon, retur, pajak PB1/PPN, net sales & basket size", previewKey: "sales" },
  { no: 2, group: "Penjualan", title: "Heatmap Jam & Hari Ramai (Peak Hour)", desc: "Matriks penjualan per jam (08:00–22:00) vs hari untuk jadwal shift", previewKey: "peak" },
  { no: 3, group: "Penjualan", title: "Performa Produk & Analisis ABC", desc: "Ranking kontributor omzet, laba kotor tertinggi & deteksi dead stock", previewKey: "abc" },
  { no: 4, group: "Penjualan", title: "Penjualan Kategori, Varian & Channel", desc: "Komparasi Ritel vs Dine-In vs Takeaway vs Ojol", previewKey: "sales" },
  { no: 5, group: "Penjualan", title: "Metode Pembayaran & Rekonsiliasi MDR", desc: "Tunai, QRIS, Transfer, EDC, Kasbon beserta potongan MDR & dana cair", previewKey: "sales" },
  { no: 6, group: "Penjualan", title: "Performa Kasir & Rekap Komisi Staf", desc: "Total transaksi, upselling, dan komisi mekanik/kapster/terapis", previewKey: "abc" },
  { no: 7, group: "Penjualan", title: "Efektivitas Promo, Diskon & Voucher", desc: "Jumlah klaim voucher, subsidi diskon, dan dampak margin", previewKey: "sales" },
  // Inventaris (5)
  { no: 8, group: "Inventaris", title: "Kartu Stok (Stock Movement Ledger)", desc: "Saldo awal, masuk PO, transfer, keluar POS/BOM, opname, saldo akhir", previewKey: "abc" },
  { no: 9, group: "Inventaris", title: "Valuasi Nilai Persediaan", desc: "Total aset stok berdasarkan HPP Moving Average / FIFO per batch", previewKey: "abc" },
  { no: 10, group: "Inventaris", title: "Stok Kritis (ROP) & Batch Kedaluwarsa", desc: "Rekomendasi pembelian & peringatan H-30/H-7 expired", previewKey: "abc" },
  { no: 11, group: "Inventaris", title: "Pemakaian Bahan Baku (BOM Variance)", desc: "Pemakaian teoretis resep terjual vs pemakaian aktual opname", previewKey: "abc" },
  { no: 12, group: "Inventaris", title: "Rekap Pembelian Supplier & Selisih Opname", desc: "Tren fluktuasi harga beli supplier & nilai kerugian opname", previewKey: "abc" },
  // Operasional & Anti-Fraud (2)
  { no: 13, group: "Anti-Fraud", title: "Rekap Shift & Selisih Kas (Cash Variance)", desc: "Modal awal, petty cash, ekspektasi sistem vs fisik & selisih kasir", previewKey: "sales" },
  { no: 14, group: "Anti-Fraud", title: "Laporan Audit & Anti-Fraud", desc: "Void, refund, cetak ulang struk, diskon besar & pre-payment cart cancel", previewKey: "sales" },
  // Akuntansi SAK EMKM (7)
  { no: 15, group: "Akuntansi", title: "Jurnal Umum (General Journal)", desc: "Seluruh entri double-entry debit-kredit otomatis & manual", previewKey: "pnl" },
  { no: 16, group: "Akuntansi", title: "Buku Besar (General Ledger)", desc: "Mutasi rinci dan running balance untuk setiap akun CoA", previewKey: "pnl" },
  { no: 17, group: "Akuntansi", title: "Neraca Saldo (Trial Balance)", desc: "Ringkasan saldo 29 akun CoA verifikasi keseimbangan", previewKey: "pnl" },
  { no: 18, group: "Akuntansi", title: "Laporan Laba Rugi (Profit & Loss)", desc: "Pendapatan, HPP, Laba Kotor, OPEX, MDR, Penyusutan hingga Laba Bersih", previewKey: "pnl" },
  { no: 19, group: "Akuntansi", title: "Laporan Arus Kas (Cash Flow)", desc: "Aktivitas Operasional, Investasi aset tetap, dan Pendanaan/Prive", previewKey: "pnl" },
  { no: 20, group: "Akuntansi", title: "Neraca (Balance Sheet)", desc: "Posisi Aset = Kewajiban + Ekuitas standar SAK EMKM siap bank/KUR", previewKey: "pnl" },
  { no: 21, group: "Akuntansi", title: "Laporan Perubahan Modal", desc: "Modal awal + suntikan modal + laba berjalan - prive = modal akhir", previewKey: "pnl" },
  // AP/AR & Pajak (2)
  { no: 22, group: "AP/AR & Pajak", title: "Umur Hutang & Piutang (AP/AR Aging)", desc: "Bucket jatuh tempo 0–30, 31–60, 61–90, dan >90 hari", previewKey: "aging" },
  { no: 23, group: "AP/AR & Pajak", title: "Rekap Pajak UMKM (PPN/PB1 & PPh 0,5%)", desc: "Rekap pajak keluaran & estimasi PPh Final PP No. 55/2022", previewKey: "tax" },
];

interface LiveFinanceForReport {
  apArLedgers?: {
    id: string;
    ledger_type: "ap_supplier" | "ar_customer";
    party_name?: string | null;
    remaining_amount: string | number;
    due_date?: string | null;
  }[];
}

interface LiveOverviewForReport {
  watchlist_products?: {
    top_selling?: {
      id: string;
      name: string;
      qty_sold: string | number;
      revenue: string | number;
    }[];
  };
}

export default function OwnerReportsPage() {
  const { journals, taxEntityType, priorYtdGrossRevenue } = useFinanceStore();
  const { demoMode, me } = useOwnerSession();
  const { selectedOutletId, startDate, endDate } = useOwnerFilterStore();

  const [groupFilter, setGroupFilter] = useState<ReportGroup>("Semua");
  const [selectedReport, setSelectedReport] = useState<ReportCatalogEntry>(REPORT_CATALOG_23[17]); // Default #18 Laba Rugi

  const accountingQuery = useQuery({
    queryKey: ["owner-accounting", startDate, endDate, selectedOutletId],
    queryFn: () =>
      lumaposApi.getFinancialStatements(
        startDate,
        endDate,
        selectedOutletId || undefined
      ) as Promise<LiveAccountingResponse>,
    enabled: !demoMode && Boolean(me?.businessId),
  });

  const financeQuery = useQuery({
    queryKey: ["owner-finance", selectedOutletId],
    queryFn: () =>
      lumaposApi.getOwnerFinance(selectedOutletId || undefined) as Promise<LiveFinanceForReport>,
    enabled: !demoMode && Boolean(me?.businessId),
  });

  const overviewQuery = useQuery({
    queryKey: ["owner-overview", me?.businessId, selectedOutletId, startDate, endDate],
    queryFn: () =>
      lumaposApi.getOwnerOverview({
        outletId: selectedOutletId || undefined,
        startDate,
        endDate,
      }) as Promise<LiveOverviewForReport>,
    enabled: !demoMode && Boolean(me?.businessId),
  });

  const st = useMemo(
    () =>
      demoMode
        ? computeSakEmkmStatements(journals, taxEntityType, priorYtdGrossRevenue)
        : computeLiveSakEmkmStatements(accountingQuery.data),
    [demoMode, journals, taxEntityType, priorYtdGrossRevenue, accountingQuery.data]
  );

  const visibleReports = REPORT_CATALOG_23.filter(
    (r) => groupFilter === "Semua" || r.group === groupFilter
  );

  const periodSubtitle = demoMode
    ? "Periode Desember 2026 • Seluruh Cabang"
    : `Periode ${startDate} s/d ${endDate} • ${selectedOutletId ? "Filter Cabang Aktif" : "Seluruh Cabang"}`;

  const buildActiveExportPayload = (): ExportTablePayload => {
    if (selectedReport.previewKey === "aging") {
      if (demoMode) {
        return {
          title: `#${selectedReport.no} ${selectedReport.title}`,
          subtitle: periodSubtitle,
          headers: ["Pihak", "Tipe", "0–30 Hari", "31–60 Hari", ">60 Hari", "Total Sisa"],
          numericColumns: [2, 3, 4, 5],
          rows: [
            ["Warung Berkah Jaya", "Piutang (AR)", 0, 1450000, 0, 1450000],
            ["Kafe Kopi Senja", "Piutang (AR)", 1000000, 0, 0, 1000000],
            ["PT Distribusi Bahan Kafe", "Hutang (AP)", 2396000, 0, 0, 2396000],
            ["CV Kemasan Pastel", "Hutang (AP)", 0, 1200000, 0, 1200000],
          ],
        };
      }

      const liveLedgers = (financeQuery.data?.apArLedgers ?? []).filter((l) =>
        new Decimal(l.remaining_amount ?? 0).gt(0)
      );
      const agingRows: (string | number)[][] = liveLedgers.map((l) => {
        const rem = new Decimal(l.remaining_amount ?? 0).toNumber();
        const ageDays = l.due_date
          ? Math.max(
              0,
              Math.floor((Date.now() - new Date(`${String(l.due_date).slice(0, 10)}T00:00:00`).getTime()) / 86_400_000)
            )
          : 0;
        const b0_30 = ageDays <= 30 ? rem : 0;
        const b31_60 = ageDays > 30 && ageDays <= 60 ? rem : 0;
        const bOver60 = ageDays > 60 ? rem : 0;
        return [
          l.party_name || "Pihak Terkait",
          l.ledger_type === "ap_supplier" ? "Hutang (AP)" : "Piutang (AR)",
          b0_30,
          b31_60,
          bOver60,
          rem,
        ];
      });

      return {
        title: `#${selectedReport.no} ${selectedReport.title}`,
        subtitle: periodSubtitle,
        headers: ["Pihak", "Tipe", "0–30 Hari", "31–60 Hari", ">60 Hari", "Total Sisa"],
        numericColumns: [2, 3, 4, 5],
        rows: agingRows,
      };
    }

    if (selectedReport.previewKey === "abc") {
      if (demoMode) {
        return {
          title: `#${selectedReport.no} ${selectedReport.title}`,
          subtitle: `${periodSubtitle} • Analisis Margin & Kontribusi`,
          headers: ["Produk", "Kelas ABC", "Qty Terjual", "Omzet (Rp)", "Laba Kotor (Rp)"],
          numericColumns: [2, 3, 4],
          rows: [
            ["Iced Matcha Oat Latte", "Kelas A (Bintang)", 142, 4544000, 2683800],
            ["Kopi Susu Gula Aren", "Kelas A (Bintang)", 116, 2552000, 1566000],
            ["Butter Croissant Artisan", "Kelas B (Stabil)", 98, 2352000, 1176000],
            ["Hampers Pastel Gift Box", "Kelas C (Slow)", 8, 920000, 320000],
          ],
        };
      }

      const topSelling = overviewQuery.data?.watchlist_products?.top_selling ?? [];
      const totalRev = topSelling.reduce((s, p) => s.plus(p.revenue ?? 0), new Decimal(0));
      let runningRev = new Decimal(0);
      const gpmRatio = new Decimal(st.pnl.gpmPct).div(100);

      const abcRows: (string | number)[][] = topSelling.map((p) => {
        const rev = new Decimal(p.revenue ?? 0);
        runningRev = runningRev.plus(rev);
        const share = totalRev.gt(0) ? runningRev.div(totalRev).toNumber() : 1;
        const abcClass =
          share <= 0.7
            ? "Kelas A (Bintang)"
            : share <= 0.9
            ? "Kelas B (Stabil)"
            : "Kelas C (Slow)";
        const estGross = rev.times(gpmRatio).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
        return [
          p.name,
          abcClass,
          Number(p.qty_sold ?? 0),
          rev.toNumber(),
          estGross,
        ];
      });

      return {
        title: `#${selectedReport.no} ${selectedReport.title}`,
        subtitle: `${periodSubtitle} • Analisis Margin & Kontribusi`,
        headers: ["Produk", "Kelas ABC", "Qty Terjual", "Omzet (Rp)", "Laba Kotor Est. (Rp)"],
        numericColumns: [2, 3, 4],
        rows: abcRows,
      };
    }

    if (!demoMode && selectedReport.previewKey === "tax") {
      const ppnPayable =
        st.trialBalance.find((r) => r.code === "2102")?.endingBalance ?? 0;
      return {
        title: `#${selectedReport.no} ${selectedReport.title}`,
        subtitle: `${periodSubtitle} • Rekap Pajak UMKM PP No. 55/2022`,
        headers: ["Komponen Pajak", "Status WP", "Nilai Dasar (Rp)", "Pajak Terutang (Rp)"],
        numericColumns: [2, 3],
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

    if (selectedReport.previewKey === "sales") {
      return {
        title: `#${selectedReport.no} ${selectedReport.title}`,
        subtitle: `${periodSubtitle} • Ringkasan Penjualan & Margin`,
        headers: ["Indikator Penjualan", "Keterangan", "Nilai (Rp)"],
        numericColumns: [2],
        rows: [
          ["Penjualan Bruto (Gross Sales)", "CoA 4101 — Total transaksi sebelum potongan", st.pnl.grossSales],
          ["Diskon & Voucher Penjualan", "CoA 4102 — Pengurang penjualan", -Math.abs(st.pnl.salesDiscounts)],
          ["Retur & Void Penjualan", "CoA 4103 — Pengembalian dana / pembatalan", -Math.abs(st.pnl.salesReturns)],
          ["Penjualan Bersih (Net Sales)", "Omzet bersih yang diakui", st.pnl.netSales],
          ["Harga Pokok Penjualan (HPP)", "CoA 5101 — Modal bahan/produk terjual", -Math.abs(st.pnl.cogs)],
          ["Laba Kotor (Gross Profit)", `Margin Kotor ${st.pnl.gpmPct}%`, st.pnl.grossProfit],
          ["Laba Bersih (Net Profit)", `Margin Bersih ${st.pnl.npmPct}%`, st.pnl.netProfit],
        ],
      };
    }

    if (selectedReport.previewKey === "pnl") {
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
          (r.totalDebit > 0 || r.totalCredit > 0 || r.endingBalance !== 0)
      );
      return {
        title: `#${selectedReport.no} ${selectedReport.title}`,
        subtitle: `${periodSubtitle} • Laporan Laba Rugi (SAK EMKM)`,
        headers: ["Kode CoA", "Nama Akun Laba Rugi", "Kategori", "Saldo (Rp)"],
        numericColumns: [3],
        rows: [
          ...pnlRows.map((r) => [
            r.code,
            r.name,
            r.category,
            r.category === "revenue" || r.category === "other_revenue"
              ? r.endingBalance
              : -Math.abs(r.endingBalance),
          ]),
          ["TOTAL", "Laba Kotor (Gross Profit)", `GPM ${st.pnl.gpmPct}%`, st.pnl.grossProfit],
          ["TOTAL", "Laba Bersih (Net Profit)", `NPM ${st.pnl.npmPct}%`, st.pnl.netProfit],
        ],
      };
    }

    // Default SAK EMKM Trial Balance Export
    const activeTb = st.trialBalance.filter((r) => r.totalDebit > 0 || r.totalCredit > 0);
    const sourceRows = activeTb.length > 0 ? activeTb : st.trialBalance;
    return {
      title: `#${selectedReport.no} ${selectedReport.title}`,
      subtitle: `${periodSubtitle} • Standar SAK EMKM LumaPOS`,
      headers: ["Kode CoA", "Nama Akun", "Kategori", "Total Debit (Rp)", "Total Kredit (Rp)", "Saldo Akhir (Rp)"],
      numericColumns: [3, 4, 5],
      rows: sourceRows.map((r) => [r.code, r.name, r.category, r.totalDebit, r.totalCredit, r.endingBalance]),
    };
  };

  const handleExportCsv = () => {
    const payload = buildActiveExportPayload();
    const csv = buildCsvString(payload);
    triggerBrowserDownload(csv, `lumapos-laporan-${selectedReport.no}.csv`, "text/csv;charset=utf-8");
  };

  const handleExportExcel = async () => {
    const payload = buildActiveExportPayload();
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
    const payload = buildActiveExportPayload();
    const res = await fetch("/api/exports/pdf", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return;
    const html = await res.text();
    const win = window.open("", "_blank");
    if (win) {
      win.document.open();
      win.document.write(html);
      win.document.close();
    }
  };

  const activePayload = buildActiveExportPayload();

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

            <div className="flex flex-wrap gap-2">
              <button
                onClick={handleExportCsv}
                className="inline-flex h-9 items-center gap-1.5 rounded-control border border-pastel-lilac bg-white px-3 text-xs font-semibold text-ink-primary hover:border-pastel-lavender"
              >
                <Download className="h-3.5 w-3.5 text-accent-violet" strokeWidth={1.75} />
                <span>CSV</span>
              </button>
              <button
                onClick={handleExportExcel}
                className="inline-flex h-9 items-center gap-1.5 rounded-control border border-semantic-up/30 bg-semantic-upBg px-3 text-xs font-semibold text-semantic-up"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Excel Formula</span>
              </button>
              <button
                onClick={handleExportPdf}
                className="cta-pastel-gradient inline-flex h-9 items-center gap-1.5 rounded-control px-3.5 text-xs font-bold"
              >
                <FileText className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Cetak / PDF Bank</span>
              </button>
            </div>
          </div>

          {/* Live Data Preview Table */}
          <div className="mt-4 min-h-0 flex-1 overflow-auto">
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
                {activePayload.rows.map((row, rIdx) => (
                  <tr key={rIdx} className="hover:bg-pastel-lilac/20">
                    {row.map((cell, cIdx) => {
                      const isNum = activePayload.numericColumns?.includes(cIdx);
                      const colHeader = (activePayload.headers[cIdx] ?? "").toLowerCase();
                      const isQtyCol = colHeader.includes("qty") || colHeader.includes("jumlah");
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
                            ? isQtyCol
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
