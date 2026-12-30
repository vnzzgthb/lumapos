'use client';

import Decimal from "decimal.js";
import { useReportPages } from "@/hooks/useReportPages";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  BookOpenCheck,
  Scale,
  Plus,
  CheckCircle2,
  AlertTriangle,
  Percent,
  X,
} from "lucide-react";
import {
  SAK_EMKM_COA,
  computeSakEmkmStatements,
  useFinanceStore,
  type JournalEntry,
  type JournalLine,
} from "@/stores/useFinanceStore";
import { lumaposApi } from "@/lib/api/client";
import {
  computeLiveSakEmkmStatements,
  useOwnerFilterStore,
  useOwnerSession,
} from "@/hooks/useOwnerLiveData";
import { formatIDR } from "@/lib/utils";
import { bentoCardVariants, bentoContainerVariants, modalVariants, MOTION_SPRINGS } from "@/lib/motion/presets";

type JournalAccount = { id: string; name: string; coa_code: string; outlet_id: string | null; outlet_name: string | null };
type ManualLine = JournalLine & { financialAccountId?: string };
const emptyJournal: ManualLine[] = [
  { accountCode: "6104", debit: 0, credit: 0 },
  { accountCode: "1103", debit: 0, credit: 0 },
];

type AccTab = "pnl" | "balance" | "cashflow" | "trial" | "journals" | "tax";
const wibTodayStr = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());

export default function OwnerAccountingPage() {
  const {
    journals: demoJournals,
    taxEntityType: demoTaxEntityType,
    priorYtdGrossRevenue,
    setTaxEntityType,
    setPriorYtdGrossRevenue,
    addManualJournal,
  } = useFinanceStore();

  const { demoMode, me } = useOwnerSession();
  const { selectedOutletId, startDate, endDate } = useOwnerFilterStore();
  const queryClient = useQueryClient();

  const [liveTaxOverride, setLiveTaxOverride] = useState<"individual" | "corporate" | undefined>(
    undefined
  );
  const [livePriorYtdExtra, setLivePriorYtdExtra] = useState<number>(0);

  const [tab, setTab] = useState<AccTab>("pnl");
  const details = tab === "journals";
  const accountingQuery = useQuery({
    queryKey: ["owner-accounting", me?.businessId, startDate, endDate, selectedOutletId, details],
    queryFn: () =>
      lumaposApi.getFinancialStatements(
        startDate,
        endDate,
        selectedOutletId || undefined,
        details,
        true
      ),
    enabled: !demoMode && Boolean(me?.businessId),
  });

  const [manualOpen, setManualOpen] = useState(false);
  const [manualDesc, setManualDesc] = useState("");
  const [manualLines, setManualLines] = useState(emptyJournal);
  const finance = useQuery({
    queryKey: ["owner-finance", me?.businessId, startDate, endDate, selectedOutletId],
    queryFn: () => lumaposApi.getOwnerFinance(selectedOutletId || undefined, startDate, endDate) as Promise<{ accounts: JournalAccount[] }>,
    enabled: manualOpen && !demoMode && Boolean(me?.businessId),
  });
  const [manualError, setManualError] = useState<string | null>(null);
  const [savingJournal, setSavingJournal] = useState(false);

  const journals: JournalEntry[] = useMemo(() => {
    if (demoMode) return demoJournals;
    return (accountingQuery.data?.journals ?? []).map((je) => ({
      id: je.id,
      entryNumber: je.entry_number,
      entryDate: String(je.entry_date ?? "").slice(0, 10),
      referenceType: je.reference_type,
      description: je.description,
      lines: (je.lines ?? []).map((ln) => ({
        accountCode: ln.accountCode,
        debit: Number(ln.debit ?? 0),
        credit: Number(ln.credit ?? 0),
        memo: ln.memo ?? undefined,
      })),
    }));
  }, [demoMode, demoJournals, accountingQuery.data?.journals]);

  const review = accountingQuery.isError ? undefined : accountingQuery.data?.integrity;
  const preview = useReportPages(journals, [me?.businessId, selectedOutletId, startDate, endDate].join("/"));
  const journalCount = demoMode ? journals.length : accountingQuery.data?.journal_count ?? 0;
  const st = useMemo(
    () =>
      demoMode
        ? computeSakEmkmStatements(demoJournals, demoTaxEntityType, priorYtdGrossRevenue)
        : computeLiveSakEmkmStatements(accountingQuery.data, liveTaxOverride, livePriorYtdExtra),
    [
      demoMode,
      demoJournals,
      demoTaxEntityType,
      priorYtdGrossRevenue,
      accountingQuery.data,
      liveTaxOverride,
      livePriorYtdExtra,
    ]
  );

  const reportsMatch = st.isJournalBalanced && st.balanceSheet.isBalanced &&
    (!review || new Decimal(review.profit).eq(st.pnl.netProfit));
  const attention = !reportsMatch || Boolean(review && (review.saleIssues + review.missingMoves +
    review.stockIssues + review.cashIssues + review.journalIssues + review.unallocated > 0));
  const ReviewIcon = attention ? AlertTriangle : CheckCircle2;
  const hasActivity = Boolean(journalCount || review?.sales);

  const effectiveTaxType = demoMode ? demoTaxEntityType : st.taxEstimate.taxEntityType;
  const effectivePriorYtd = demoMode ? priorYtdGrossRevenue : livePriorYtdExtra;

  const handleSaveManualJournal = async (e: React.FormEvent) => {
    e.preventDefault();
    setManualError(null);
    const todayStr = wibTodayStr();
    if (demoMode) {
      const res = addManualJournal(
        todayStr,
        manualDesc.trim() || "Jurnal Penyesuaian Manual",
        manualLines
      );
      if (!res.ok) {
        setManualError(res.error ?? "Jurnal tidak valid.");
        return;
      }
      setManualOpen(false);
      setManualDesc("");
      setManualLines(emptyJournal);
      return;
    }

    try {
      setSavingJournal(true);
      await lumaposApi.createManualJournal({
        entryDate: todayStr,
        description: manualDesc.trim() || "Jurnal Penyesuaian Manual",
        outletId: selectedOutletId || undefined,
        lines: manualLines,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["owner-accounting"] }),
        queryClient.invalidateQueries({ queryKey: ["owner-overview"] }),
        queryClient.invalidateQueries({ queryKey: ["owner-finance"] }),
        queryClient.invalidateQueries({ queryKey: ["pos-operations"] }),
      ]);
      setManualOpen(false);
      setManualDesc("");
      setManualLines(emptyJournal);
    } catch (err) {
      setManualError((err as Error).message);
    } finally {
      setSavingJournal(false);
    }
  };

  return (
    <motion.div
      variants={bentoContainerVariants}
      initial="hidden"
      animate="visible"
      className="flex flex-col gap-5"
    >
      {!demoMode && accountingQuery.isError && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-control border border-semantic-down/30 bg-semantic-downBg px-3.5 py-2.5 text-xs font-semibold text-semantic-down"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={2} />
          <span>
            {(accountingQuery.error as Error)?.message || "Gagal memuat laporan akuntansi dari PostgreSQL."}
          </span>
        </div>
      )}

      {/* Integrity Banner + Action */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {!demoMode && !review ? (
          <span role="status" className="text-sm text-ink-secondary">
            {accountingQuery.isError ? "Rekonsiliasi belum tersedia" : "Memeriksa catatan…"}
          </span>
        ) : (
          <span role="status" className={`inline-flex items-center gap-2 rounded-full px-3 py-2 text-xs font-bold ${
            attention ? "bg-semantic-downBg text-semantic-down" : "bg-pastel-lilac text-ink-primary"
          }`}>
            <ReviewIcon className="size-4 shrink-0" strokeWidth={1.75} />
            {attention ? "Ada catatan yang perlu diperiksa" : !hasActivity
              ? "Belum ada transaksi pada periode ini" : "Jurnal dan neraca seimbang"}
          </span>
        )}

        <button
          onClick={() => {
            setManualError(null);
            setManualOpen(true);
          }}
          className="cta-pastel-gradient inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-xs font-bold shadow-bento"
        >
          <Plus className="h-4 w-4" strokeWidth={2} />
          <span>Input Jurnal Penyesuaian</span>
        </button>
      </div>

      {!demoMode && review && (
        <section aria-label="Rekonsiliasi otomatis" className="space-y-3 rounded-2xl bg-white p-4 text-sm shadow-bento">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-bold tabular-nums">Rekonsiliasi otomatis · {review.sales} nota selesai</h2>
            <button type="button" disabled={accountingQuery.isFetching} onClick={() => void accountingQuery.refetch()}
              className="rounded-full bg-pastel-lilac px-4 py-2 text-xs font-bold disabled:opacity-60">
              {accountingQuery.isFetching ? "Memeriksa…" : "Periksa lagi"}
            </button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {([
              ["Nota dan pembayaran", review.saleIssues, review.sales, "Cocokkan pembayaran, biaya dan laba kotor dengan jurnal penjualan."],
              ["Mutasi penjualan", review.missingMoves, review.sales, "Periksa nota dengan HPP tanpa mutasi keluar."],
              ["Jurnal", review.journalIssues, journalCount, "Tinjau jurnal kosong atau debit dan kredit yang berbeda."],
              ["Laba rugi dan neraca", Number(!reportsMatch), hasActivity, "Cek saldo awal, akun pendapatan dan beban."],
              ["Stok saat ini", review.stockIssues, true, "Periksa stok negatif atau selisih dengan mutasi terakhir."],
              ["Kas dan bank saat ini", review.cashIssues + review.unallocated, true, "Cek saldo per cabang dan kode akun serta pemetaan rekening."],
            ] as const).map(([title, count, available, hint]) => (
              <div key={title} className={`rounded-xl p-3 ${count ? "bg-pastel-rose" : "bg-pastel-lilac/30"}`}>
                <h3 className="font-medium">{title}</h3>
                <p className="text-xs tabular-nums">{count ? `${count} perlu ditinjau. ${hint}` :
                  !available ? "Belum ada data" : "Tidak ada selisih terdeteksi"}</p>
              </div>
            ))}
          </div>
          {review.example && <p className="break-all font-medium">Periksa nota {review.example}</p>}
          {review.unallocated > 0 && <p className="tabular-nums">{review.unallocated} kelompok rekening perlu dicocokkan manual karena jurnal lama belum menunjuk rekening.</p>}
          <p className="text-xs text-ink-secondary">Nota dan jurnal mengikuti periode terpilih. Stok dan saldo rekening memakai data terkini. Pemeriksaan ini tidak mengubah data.</p>
        </section>
      )}

      {/* Tab Navigation */}
      <div className="flex flex-wrap gap-1 rounded-full border border-pastel-lilac bg-white/80 p-1 w-fit">
        {[
          { id: "pnl" as const, label: "Laba Rugi (P&L)" },
          { id: "balance" as const, label: "Neraca & Modal" },
          { id: "cashflow" as const, label: "Arus Kas" },
          { id: "trial" as const, label: "Neraca Saldo (29 CoA)" },
          { id: "journals" as const, label: `Jurnal Umum (${journalCount})` },
          { id: "tax" as const, label: "PPh Final 0,5%" },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`relative rounded-full px-3.5 py-2 text-xs font-semibold transition ${
              tab === t.id ? "text-accent-violet" : "text-ink-secondary"
            }`}
          >
            {tab === t.id && (
              <motion.span
                layoutId="accountingTabPill"
                transition={MOTION_SPRINGS.navPill}
                className="absolute inset-0 rounded-full bg-pastel-lilac"
              />
            )}
            <span className="relative z-10">{t.label}</span>
          </button>
        ))}
      </div>

      {/* TAB 1: LAPORAN LABA RUGI (SAK EMKM) */}
      {tab === "pnl" && (
        <motion.div variants={bentoCardVariants} className="bento-card p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between border-b border-pastel-lilac pb-4">
            <div>
              <h2 className="text-base font-bold text-ink-primary">
                Laporan Laba Rugi Komprehensif (Standar SAK EMKM)
              </h2>
              <p className="text-xs text-ink-secondary">
                {demoMode
                  ? "Periode Desember 2026 • Seluruh Cabang"
                  : `Periode ${startDate} s/d ${endDate} • Seluruh Cabang`}
              </p>
            </div>
            <div className="flex gap-2">
              <span className="rounded-full bg-pastel-lilac px-3 py-1 text-xs font-bold text-accent-violet tabular-nums">
                GPM: {st.pnl.gpmPct}%
              </span>
              <span className="rounded-full bg-semantic-upBg px-3 py-1 text-xs font-bold text-semantic-up tabular-nums">
                NPM: {st.pnl.npmPct}%
              </span>
            </div>
          </div>

          <div className="space-y-2 text-xs">
            <p className="font-bold uppercase tracking-wider text-accent-violet">Pendapatan Usaha</p>
            <div className="flex justify-between py-1">
              <span>[4101] Pendapatan Penjualan Bruto</span>
              <span className="font-semibold tabular-nums">{formatIDR(st.pnl.grossSales)}</span>
            </div>
            <div className="flex justify-between py-1 text-semantic-down">
              <span>[4102] Diskon &amp; Potongan Penjualan</span>
              <span className="tabular-nums">({formatIDR(st.pnl.salesDiscounts)})</span>
            </div>
            {"salesReturns" in st.pnl && Number(st.pnl.salesReturns ?? 0) !== 0 && (
              <div className="flex justify-between py-1 text-semantic-down">
                <span>[4103] Retur &amp; Pembatalan Penjualan (Void)</span>
                <span className="tabular-nums">({formatIDR(Number(st.pnl.salesReturns ?? 0))})</span>
              </div>
            )}
            <div className="flex justify-between border-t border-pastel-lilac pt-2 font-bold text-ink-primary">
              <span>Penjualan Bersih (Net Sales)</span>
              <span className="tabular-nums">{formatIDR(st.pnl.netSales)}</span>
            </div>

            <div className="flex justify-between py-1.5 text-semantic-down">
              <span>[5101] Harga Pokok Penjualan (HPP / COGS)</span>
              <span className="tabular-nums">({formatIDR(st.pnl.cogs)})</span>
            </div>

            <div className="flex justify-between rounded-xl bg-pastel-lilac/55 px-3.5 py-2.5 text-sm font-bold text-ink-primary">
              <span>Laba Kotor (Gross Profit)</span>
              <span className="tabular-nums">{formatIDR(st.pnl.grossProfit)}</span>
            </div>

            {"otherRevenue" in st.pnl && Number(st.pnl.otherRevenue ?? 0) !== 0 && (
              <div className="flex justify-between py-1 text-semantic-up">
                <span>[4201] Pendapatan Lain-lain / Surplus</span>
                <span className="tabular-nums">+{formatIDR(Number(st.pnl.otherRevenue ?? 0))}</span>
              </div>
            )}

            <p className="pt-3 font-bold uppercase tracking-wider text-accent-violet">
              Beban Operasional (OPEX, MDR &amp; Penyusutan)
            </p>
            {st.pnl.opexAccounts.map((ex) => (
              <div key={ex.code} className="flex justify-between py-1 text-ink-secondary">
                <span>
                  [{ex.code}] {ex.name}
                </span>
                <span className="tabular-nums">({formatIDR(ex.endingBalance)})</span>
              </div>
            ))}
            <div className="flex justify-between border-t border-pastel-lilac pt-2 font-semibold text-semantic-down">
              <span>Total Beban Operasional</span>
              <span className="tabular-nums">({formatIDR(st.pnl.totalOpex)})</span>
            </div>

            {"taxExpense" in st.pnl && Number(st.pnl.taxExpense ?? 0) !== 0 && (
              <div className="flex justify-between py-1 text-semantic-down">
                <span>[6201] Beban Pajak Penghasilan (PPh)</span>
                <span className="tabular-nums">({formatIDR(Number(st.pnl.taxExpense ?? 0))})</span>
              </div>
            )}

            <div
              className={`mt-3 flex justify-between rounded-2xl px-4 py-3.5 text-base font-bold ${
                st.pnl.netProfit >= 0
                  ? "bg-semantic-upBg text-semantic-up"
                  : "bg-semantic-downBg text-semantic-down"
              }`}
            >
              <span>Laba Bersih Usaha (Net Profit)</span>
              <span className="tabular-nums">{formatIDR(st.pnl.netProfit)}</span>
            </div>
          </div>
        </motion.div>
      )}

      {/* TAB 2: NERACA (BALANCE SHEET) & PERUBAHAN MODAL */}
      {tab === "balance" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <motion.section variants={bentoCardVariants} className="bento-card p-6 space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-pastel-lilac pb-3">
              <h2 className="text-sm font-bold text-ink-primary">ASET (ASSETS)</h2>
              <Scale className="h-4 w-4 text-accent-violet" strokeWidth={1.75} />
            </div>
            <p className="font-bold text-accent-violet">Aset Lancar</p>
            <div className="flex justify-between"><span>Kas &amp; Bank (1101–1103)</span><span className="tabular-nums">{formatIDR(st.balanceSheet.cashAndBank)}</span></div>
            <div className="flex justify-between"><span>Piutang Settlement QRIS/Ojol (1104)</span><span className="tabular-nums">{formatIDR(st.balanceSheet.settlementReceivable)}</span></div>
            <div className="flex justify-between"><span>Piutang Kasbon Pelanggan (1105)</span><span className="tabular-nums">{formatIDR(st.balanceSheet.customerReceivable)}</span></div>
            <div className="flex justify-between"><span>Persediaan Barang &amp; Bahan (1201)</span><span className="tabular-nums">{formatIDR(st.balanceSheet.inventory)}</span></div>
            <div className="flex justify-between border-t border-pastel-lilac pt-2 font-bold">
              <span>Total Aset Lancar</span>
              <span className="tabular-nums">{formatIDR(st.balanceSheet.currentAssets)}</span>
            </div>

            <p className="pt-2 font-bold text-accent-violet">Aset Tetap</p>
            <div className="flex justify-between"><span>Harga Perolehan Aset Tetap (1301)</span><span className="tabular-nums">{formatIDR(st.balanceSheet.fixedAssetsGross)}</span></div>
            <div className="flex justify-between text-semantic-down"><span>Akumulasi Penyusutan (1309)</span><span className="tabular-nums">({formatIDR(st.balanceSheet.accumDep)})</span></div>
            <div className="flex justify-between border-t border-pastel-lilac pt-2 font-bold">
              <span>Total Aset Tetap Bersih</span>
              <span className="tabular-nums">{formatIDR(st.balanceSheet.fixedAssetsNet)}</span>
            </div>

            <div className="mt-3 flex justify-between rounded-xl bg-pastel-lilac px-4 py-3 text-sm font-bold text-ink-primary">
              <span>TOTAL ASET</span>
              <span className="tabular-nums">{formatIDR(st.balanceSheet.totalAssets)}</span>
            </div>
          </motion.section>

          <motion.section variants={bentoCardVariants} className="bento-card p-6 space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-pastel-lilac pb-3">
              <h2 className="text-sm font-bold text-ink-primary">KEWAJIBAN &amp; EKUITAS (PERUBAHAN MODAL)</h2>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                  st.balanceSheet.isBalanced
                    ? "bg-semantic-upBg text-semantic-up"
                    : "bg-semantic-downBg text-semantic-down"
                }`}
              >
                Selisih: {formatIDR(st.balanceSheet.diff)}
              </span>
            </div>
            <p className="font-bold text-accent-violet">Kewajiban Lancar</p>
            <div className="flex justify-between"><span>Hutang Usaha Supplier (2101)</span><span className="tabular-nums">{formatIDR(st.balanceSheet.apSupplier)}</span></div>
            <div className="flex justify-between"><span>Hutang Pajak PPN/PB1 &amp; PPh (2102/2104)</span><span className="tabular-nums">{formatIDR(st.balanceSheet.taxPayable)}</span></div>
            {"otherPayable" in st.balanceSheet && Number(st.balanceSheet.otherPayable ?? 0) !== 0 && (
              <div className="flex justify-between">
                <span>Titipan Service Charge / Hutang Lain (2103)</span>
                <span className="tabular-nums">{formatIDR(Number(st.balanceSheet.otherPayable ?? 0))}</span>
              </div>
            )}
            <div className="flex justify-between border-t border-pastel-lilac pt-2 font-bold">
              <span>Total Kewajiban</span>
              <span className="tabular-nums">{formatIDR(st.balanceSheet.totalLiabilities)}</span>
            </div>

            <p className="pt-2 font-bold text-accent-violet">Ekuitas &amp; Laporan Perubahan Modal</p>
            <div className="flex justify-between"><span>Modal Disetor Pemilik (3101)</span><span className="tabular-nums">{formatIDR(st.balanceSheet.paidInCapital)}</span></div>
            <div className="flex justify-between"><span>Laba Ditahan Awal (3103)</span><span className="tabular-nums">{formatIDR(st.balanceSheet.retainedEarnings)}</span></div>
            <div className="flex justify-between text-semantic-up"><span>Laba Bersih Periode Berjalan</span><span className="tabular-nums">+{formatIDR(st.balanceSheet.currentNetProfit)}</span></div>
            <div className="flex justify-between text-semantic-down"><span>Prive / Pengambilan Pemilik (3102)</span><span className="tabular-nums">({formatIDR(st.balanceSheet.prive)})</span></div>
            <div className="flex justify-between border-t border-pastel-lilac pt-2 font-bold">
              <span>Modal Akhir (Ekuitas)</span>
              <span className="tabular-nums">{formatIDR(st.balanceSheet.endingEquity)}</span>
            </div>

            <div className="mt-3 flex justify-between rounded-xl bg-pastel-lilac px-4 py-3 text-sm font-bold text-ink-primary">
              <span>TOTAL KEWAJIBAN + EKUITAS</span>
              <span className="tabular-nums">{formatIDR(st.balanceSheet.totalLiabilitiesAndEquity)}</span>
            </div>
          </motion.section>
        </div>
      )}

      {/* TAB 3: ARUS KAS (CASH FLOW) */}
      {tab === "cashflow" && (
        <motion.div variants={bentoCardVariants} className="bento-card p-6 space-y-4 text-xs">
          <h2 className="text-base font-bold text-ink-primary">
            Laporan Arus Kas (3 Aktivitas — Standar SAK EMKM)
          </h2>
          <div className="space-y-2.5">
            <div className="rounded-2xl border border-pastel-lilac bg-white/90 p-4">
              <p className="font-bold text-accent-violet">1. Arus Kas dari Aktivitas Operasional</p>
              <div className="mt-2 flex justify-between"><span>Penerimaan kas, bank dan pelunasan piutang</span><span className="font-semibold text-semantic-up tabular-nums">+{formatIDR(st.cashFlow.operatingIn)}</span></div>
              <div className="mt-1 flex justify-between"><span>Pembayaran pembelian, beban dan pengembalian dana</span><span className="font-semibold text-semantic-down tabular-nums">({formatIDR(st.cashFlow.operatingOut)})</span></div>
              <div className="mt-2 flex justify-between border-t border-pastel-lilac pt-2 font-bold"><span>Arus Kas Bersih Operasional</span><span className="tabular-nums">{formatIDR(st.cashFlow.netOperating)}</span></div>
            </div>

            <div className="rounded-2xl border border-pastel-lilac bg-white/90 p-4">
              <p className="font-bold text-accent-violet">2. Arus Kas dari Aktivitas Investasi</p>
              <div className="mt-2 flex justify-between"><span>Pembelian / Penjualan Aset Tetap Periode Berjalan</span><span className="tabular-nums">{formatIDR(st.cashFlow.netInvesting)}</span></div>
            </div>

            <div className="rounded-2xl border border-pastel-lilac bg-white/90 p-4">
              <p className="font-bold text-accent-violet">3. Arus Kas dari Aktivitas Pendanaan</p>
              <div className="mt-2 flex justify-between text-ink-primary"><span>Setoran modal dan penarikan pemilik</span><span className="tabular-nums">{formatIDR(st.cashFlow.netFinancing)}</span></div>
            </div>

            <div className="flex justify-between rounded-2xl bg-semantic-upBg px-4 py-3.5 text-sm font-bold text-semantic-up">
              <span>Kenaikan / (Penurunan) Bersih Kas Periode Berjalan</span>
              <span className="tabular-nums">{formatIDR(st.cashFlow.netChange)}</span>
            </div>
          </div>
        </motion.div>
      )}

      {/* TAB 4: NERACA SALDO (29 COA) */}
      {tab === "trial" && (
        <motion.div variants={bentoCardVariants} className="bento-card overflow-hidden">
          <div className="max-h-[calc(100vh-320px)] overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-pastel-lilac bg-pastel-lilac/90 backdrop-blur-sm text-[11px] font-bold uppercase text-ink-secondary">
                <tr>
                  <th className="px-5 py-3.5">Kode</th>
                  <th className="px-4 py-3.5">Nama Akun (SAK EMKM)</th>
                  <th className="px-4 py-3.5 text-right">Total Debit</th>
                  <th className="px-4 py-3.5 text-right">Total Kredit</th>
                  <th className="px-5 py-3.5 text-right">Saldo Akhir</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pastel-lilac/70">
                {st.trialBalance.map((row) => (
                  <tr key={row.code} className="hover:bg-pastel-lilac/25">
                    <td className="px-5 py-3 font-mono font-bold text-accent-violet">{row.code}</td>
                    <td className="px-4 py-3 font-medium text-ink-primary">{row.name}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-ink-secondary">{formatIDR(row.totalDebit)}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-ink-secondary">{formatIDR(row.totalCredit)}</td>
                    <td className="px-5 py-3 text-right font-bold tabular-nums text-ink-primary">{formatIDR(row.endingBalance)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t-2 border-pastel-lavender bg-pastel-lilac/50 font-bold">
                <tr>
                  <td colSpan={2} className="px-5 py-3.5">TOTAL NERACA SALDO</td>
                  <td className="px-4 py-3.5 text-right tabular-nums">{formatIDR(st.tbTotalDebit)}</td>
                  <td className="px-4 py-3.5 text-right tabular-nums">{formatIDR(st.tbTotalCredit)}</td>
                  <td
                    className={`px-5 py-3.5 text-right ${
                      st.isJournalBalanced ? "text-semantic-up" : "text-semantic-down"
                    }`}
                  >
                    {st.isJournalBalanced ? "SEIMBANG" : "TIDAK SEIMBANG"}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </motion.div>
      )}

      {/* TAB 5: JURNAL UMUM */}
      {tab === "journals" && (
        <div className="max-h-[calc(100vh-310px)] space-y-3.5 overflow-y-auto pr-1">
          <div className="sticky top-0 z-10 bg-white px-2">{preview.controls}</div>
          {!demoMode && accountingQuery.isPending ? (
            <p className="text-xs text-ink-secondary">Memuat jurnal…</p>
          ) : !accountingQuery.isError && journals.length === 0 && (
            <div className="bento-card p-6 text-center text-xs text-ink-muted">
              Belum ada entri jurnal pada rentang tanggal ini.
            </div>
          )}
          {preview.visible.map((je) => (
            <motion.div key={je.id} variants={bentoCardVariants} className="bento-card p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-pastel-lilac pb-2.5">
                <div className="flex items-center gap-2">
                  <BookOpenCheck className="h-4 w-4 text-accent-violet" strokeWidth={1.75} />
                  <span className="font-mono text-xs font-bold text-accent-violet">{je.entryNumber}</span>
                  <span className="text-xs font-bold text-ink-primary">{je.description}</span>
                </div>
                <span className="rounded-full bg-pastel-lilac px-2.5 py-0.5 text-[10px] font-semibold text-ink-secondary">
                  {je.entryDate} • {je.referenceType}
                </span>
              </div>
              <div className="space-y-1.5 text-xs">
                {je.lines.map((ln, idx) => {
                  const coaName = SAK_EMKM_COA.find((c) => c.code === ln.accountCode)?.name ?? ln.accountCode;
                  return (
                    <div key={idx} className="grid grid-cols-12 items-center">
                      <span className={`col-span-6 ${ln.credit > 0 ? "pl-5 text-ink-secondary" : "font-semibold text-ink-primary"}`}>
                        [{ln.accountCode}] {coaName}
                      </span>
                      <span className="col-span-3 text-right font-semibold tabular-nums text-ink-primary">
                        {ln.debit > 0 ? formatIDR(ln.debit) : "—"}
                      </span>
                      <span className="col-span-3 text-right font-semibold tabular-nums text-ink-secondary">
                        {ln.credit > 0 ? formatIDR(ln.credit) : "—"}
                      </span>
                    </div>
                  );
                })}
              </div>
            </motion.div>
          ))}
        </div>
      )}

      {/* TAB 6: KALKULATOR PPH FINAL UMKM 0,5% (PP 55/2022) */}
      {tab === "tax" && (
        <motion.div variants={bentoCardVariants} className="bento-card p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-pastel-lilac pb-4">
            <div className="flex items-center gap-2.5">
              <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-pastel-lilac text-accent-violet">
                <Percent className="h-5 w-5" strokeWidth={1.75} />
              </span>
              <div>
                <h2 className="text-base font-bold text-ink-primary">
                  Kartu Hitung PPh Final UMKM 0,5% (PP No. 55 Tahun 2022)
                </h2>
                <p className="text-xs text-ink-secondary">
                  Otomatis memperhitungkan batas bebas pajak Rp500.000.000/tahun untuk Wajib Pajak Orang Pribadi
                </p>
              </div>
            </div>

            <div className="flex rounded-full border border-pastel-lilac bg-pastel-lilac/40 p-1 text-xs font-semibold">
              <button
                onClick={() =>
                  demoMode ? setTaxEntityType("individual") : setLiveTaxOverride("individual")
                }
                className={`rounded-full px-3.5 py-1.5 transition ${
                  effectiveTaxType === "individual"
                    ? "bg-white text-accent-violet shadow-sm"
                    : "text-ink-secondary"
                }`}
              >
                Orang Pribadi (Threshold 500jt)
              </button>
              <button
                onClick={() =>
                  demoMode ? setTaxEntityType("corporate") : setLiveTaxOverride("corporate")
                }
                className={`rounded-full px-3.5 py-1.5 transition ${
                  effectiveTaxType === "corporate"
                    ? "bg-white text-accent-violet shadow-sm"
                    : "text-ink-secondary"
                }`}
              >
                Badan (CV / PT Perorangan)
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-pastel-lilac bg-white p-4">
              <label className="text-[11px] font-semibold text-ink-secondary">
                {demoMode ? "Omzet Kumulatif Jan–Nov (Rp)" : "Tambahan Omzet Sebelumnya YTD (Rp)"}
              </label>
              <input
                type="number"
                min={0}
                value={effectivePriorYtd}
                onChange={(e) => {
                  const val = Math.max(0, Number(e.target.value) || 0);
                  if (demoMode) setPriorYtdGrossRevenue(val);
                  else setLivePriorYtdExtra(val);
                }}
                className="mt-1.5 h-9 w-full rounded-lg border border-pastel-lavender px-2.5 text-sm font-bold tabular-nums"
              />
            </div>
            <div className="rounded-2xl border border-pastel-lilac bg-pastel-lilac/35 p-4">
              <p className="text-[11px] text-ink-secondary">Total Omzet Bruto YTD</p>
              <p className="mt-1.5 text-lg font-bold text-ink-primary tabular-nums">
                {formatIDR(st.taxEstimate.ytdGrossRevenue)}
              </p>
            </div>
            <div className="rounded-2xl border border-pastel-lilac bg-pastel-periwinkle/25 p-4">
              <p className="text-[11px] text-ink-secondary">Omzet Kena Pajak Bulan Ini</p>
              <p className="mt-1.5 text-lg font-bold text-accent-periwinkle tabular-nums">
                {formatIDR(st.taxEstimate.taxablePeriodRevenue)}
              </p>
            </div>
            <div className="rounded-2xl border border-accent-violet/30 bg-pastel-lilac p-4">
              <p className="text-[11px] font-semibold text-accent-violet">Estimasi PPh Final 0,5% Terutang</p>
              <p className="mt-1.5 text-xl font-bold text-ink-primary tabular-nums">
                {formatIDR(st.taxEstimate.estimatedPphFinal)}
              </p>
            </div>
          </div>
        </motion.div>
      )}

      {/* Modal Input Jurnal Manual (Validasi Dr = Cr) */}
      <AnimatePresence>
        {manualOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
          >
            <motion.form
              onSubmit={handleSaveManualJournal}
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell max-h-[90dvh] w-full max-w-xl space-y-4 overflow-y-auto p-6"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-ink-primary">Input Jurnal Manual (Double-Entry)</h3>
                <button aria-label="Tutup jurnal manual" type="button" onClick={() => setManualOpen(false)} className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-ink-secondary">
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>

              {manualError && (
                <div className="rounded-xl bg-semantic-downBg px-3.5 py-2.5 text-xs font-semibold text-semantic-down">
                  {manualError}
                </div>
              )}

              <input
                required
                value={manualDesc}
                onChange={(e) => setManualDesc(e.target.value)}
                placeholder="Keterangan jurnal penyesuaian..."
                className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3.5 text-xs"
              />

              <div className="space-y-2">
                {manualLines.map((ln, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2">
                    <select
                      aria-label={`Kode akun baris ${idx + 1}`}
                      value={ln.accountCode}
                      onChange={(e) => {
                        const next = [...manualLines];
                        next[idx] = { ...ln, accountCode: e.target.value, financialAccountId: undefined };
                        setManualLines(next);
                      }}
                      className="col-span-6 h-10 rounded-control border border-pastel-lilac bg-white px-2 text-xs"
                    >
                      {SAK_EMKM_COA.map((c) => (
                        <option key={c.code} value={c.code}>
                          [{c.code}] {c.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      aria-label={`Debit baris ${idx + 1}`}
                      placeholder="Debit"
                      value={ln.debit || ""}
                      onChange={(e) => {
                        const next = [...manualLines];
                        next[idx] = { ...ln, debit: Number(e.target.value), credit: 0 };
                        setManualLines(next);
                      }}
                      className="col-span-3 h-10 rounded-control border border-pastel-lilac bg-white px-2.5 text-right text-xs font-bold tabular-nums"
                    />
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      aria-label={`Kredit baris ${idx + 1}`}
                      placeholder="Kredit"
                      value={ln.credit || ""}
                      onChange={(e) => {
                        const next = [...manualLines];
                        next[idx] = { ...ln, credit: Number(e.target.value), debit: 0 };
                        setManualLines(next);
                      }}
                      className="col-span-3 h-10 rounded-control border border-pastel-lilac bg-white px-2.5 text-right text-xs font-bold tabular-nums"
                    />
                    {!demoMode && /^110[1-4]$/.test(ln.accountCode) && (
                      <select
                        required
                        aria-label={`Rekening baris ${idx + 1}`}
                        value={ln.financialAccountId ?? ""}
                        onChange={e => {
                          const next = [...manualLines];
                          next[idx] = { ...ln, financialAccountId: e.target.value };
                          setManualLines(next);
                        }}
                        className="col-span-12 h-10 rounded-control border border-pastel-lilac bg-white px-2 text-xs"
                      >
                        <option value="">{finance.isError ? "Gagal memuat rekening" : finance.isPending
                          ? "Memuat rekening…" : "Pilih rekening cabang yang saldonya berubah"}</option>
                        {finance.data?.accounts.filter(a => a.outlet_id && a.coa_code === ln.accountCode).map(a => (
                          <option key={a.id} value={a.id}>{a.outlet_name} · {a.name}</option>
                        ))}
                      </select>
                    )}
                  </div>
                ))}
              </div>

              <button
                type="submit"
                disabled={savingJournal}
                className="cta-pastel-gradient h-11 w-full rounded-control text-xs font-bold disabled:opacity-60"
              >
                {savingJournal ? "Menyimpan Jurnal..." : "Validasi & Posting Jurnal Seimbang"}
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
