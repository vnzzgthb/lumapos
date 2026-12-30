'use client';

import { useBeginner, Term } from "@/components/owner/Beginner";
import { RecordAction } from "@/components/owner/RecordAction";
import { useMemo, useState } from "react";
import Decimal from "decimal.js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  Wallet,
  ArrowLeftRight,
  Receipt,
  Building2,
  Landmark,
  Repeat,
  CheckCircle2,
  AlertTriangle,
  Calculator,
  CreditCard,
  Plus,
  X,
} from "lucide-react";
import {
  useFinanceStore,
  type ExpenseRecord,
  type FinancialAccount,
  type FixedAssetRecord,
  type SupplierPayable,
} from "@/stores/useFinanceStore";
import { lumaposApi } from "@/lib/api/client";
import Link from "next/link";
import { useOwnerFilterStore, useOwnerSession } from "@/hooks/useOwnerLiveData";
import { formatIDR, formatSettlementIDR } from "@/lib/utils";
import {
  bentoCardVariants,
  bentoContainerVariants,
  modalVariants,
  MOTION_SPRINGS,
} from "@/lib/motion/presets";

const OPEX_COA_OPTIONS = [
  { code: "6101", label: "[6101] Beban Gaji & Komisi Staf" },
  { code: "6102", label: "[6102] Beban Sewa Tempat" },
  { code: "6103", label: "[6103] Beban Listrik, Air & Internet" },
  { code: "6104", label: "[6104] Beban Pemasaran & Iklan" },
  { code: "6105", label: "[6105] Beban MDR & Komisi Platform" },
];

interface LiveFinanceResponse {
  accounts?: {
    id: string;
    outlet_id?: string | null;
    outlet_name?: string | null;
    coa_code: string;
    name: string;
    account_type: FinancialAccount["accountType"];
    account_number?: string | null;
    bank_or_provider?: string | null;
    mdr_rate_pct?: string | number;
    allow_pos_qris_mdr?: boolean;
    mdr_min_amount?: string | number | null;
    current_balance: string | number;
  }[];
  expenses?: {
    id: string;
    coa_code: string;
    financial_account_id: string;
    entry_kind: "opex" | "prive" | "capital_injection" | "other_income";
    amount: string | number;
    expense_date: string;
    description: string;
    is_recurring: boolean;
    recurring_day_of_month?: number | null;
  }[];
  fixedAssets?: {
    id: string;
    outlet_id?: string | null;
    asset_code?: string | null;
    asset_name: string;
    purchase_date: string;
    acquisition_cost: string | number;
    salvage_value: string | number;
    useful_life_months: number;
    accumulated_depreciation: string | number;
    last_depreciated_month?: string | null;
    status?: "active" | "fully_depreciated" | "disposed";
  }[];
  apArLedgers?: {
    id: string;
    outlet_id?: string | null;
    ledger_type: "ap_supplier" | "ar_customer";
    party_name?: string | null;
    reference_id?: string | null;
    original_amount: string | number;
    paid_amount: string | number;
    remaining_amount: string | number;
    due_date?: string | null;
    status: string;
  }[];
}

type AccountWithOutlet = FinancialAccount & { allowPosQrisMdr?: boolean; outletId?: string | null; outletName?: string | null };
type ExpenseWithKind = Omit<ExpenseRecord, "entryKind"> & {
  entryKind: "opex" | "prive" | "capital_injection" | "other_income";
};
type AssetWithStatus = FixedAssetRecord & { status?: "active" | "fully_depreciated" | "disposed" };
type PayableWithOutlet = SupplierPayable & { outletId?: string | null };

const wibTodayStr = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());

const entryLabels = {
  opex: "Bayar biaya",
  other_income: "Pemasukan lain",
  capital_injection: "Tambah modal",
  prive: "Ambil uang pribadi",
};
const entryHints = {
  opex: "Pilih keperluan, lalu masukkan jumlah yang sudah dibayar. Untuk pembelian barang dagangan, gunakan Pembelian di mode Lanjutan.",
  other_income: "Untuk pendapatan di luar penjualan, misalnya bunga bank. Penjualan kasir sudah tercatat otomatis.",
  capital_injection: "Uang pemilik yang disetor ke usaha. Saldo bertambah tanpa menaikkan laba.",
  prive: "Uang usaha untuk kebutuhan pribadi. Saldo berkurang tanpa mengurangi laba.",
};

export default function OwnerFinancePage() {
  const beginner = useBeginner();
  const demoStore = useFinanceStore();
  const { demoMode, me } = useOwnerSession();
  const { selectedOutletId, startDate, endDate } = useOwnerFilterStore();
  const queryClient = useQueryClient();

  const financeQuery = useQuery({
    queryKey: ["owner-finance", me?.businessId, startDate, endDate, selectedOutletId],
    queryFn: () =>
      lumaposApi.getOwnerFinance(selectedOutletId || undefined, startDate, endDate) as Promise<LiveFinanceResponse>,
    enabled: !demoMode && Boolean(me?.businessId),
  });

  const accounts: AccountWithOutlet[] = useMemo(() => {
    if (demoMode) return demoStore.accounts;
    return (financeQuery.data?.accounts ?? []).map((r) => ({
      id: r.id,
      outletId: r.outlet_id ?? null,
      outletName: r.outlet_name ?? null,
      coaCode: r.coa_code,
      name: r.name,
      accountType: r.account_type,
      accountNumber:
        r.account_number ||
        r.bank_or_provider ||
        (r.account_type === "cash_drawer"
          ? "Kas Laci"
          : r.account_type === "bank"
          ? "Rekening Bank"
          : "Settlement E-Wallet"),
      mdrRatePct: Number(r.mdr_rate_pct ?? 0),
      allowPosQrisMdr: r.allow_pos_qris_mdr,
      mdrMinAmount: Number(r.mdr_min_amount ?? 0),
      currentBalance: Number(r.current_balance ?? 0),
    }));
  }, [demoMode, demoStore.accounts, financeQuery.data?.accounts]);

  const expenses: ExpenseWithKind[] = useMemo(() => {
    if (demoMode) return demoStore.expenses;
    return (financeQuery.data?.expenses ?? []).map((r) => ({
      id: r.id,
      coaCode: r.coa_code,
      accountId: r.financial_account_id,
      entryKind: r.entry_kind,
      amount: Number(r.amount ?? 0),
      expenseDate: String(r.expense_date ?? "").slice(0, 10),
      description: r.description,
      isRecurring: Boolean(r.is_recurring),
      recurringDay: r.recurring_day_of_month ?? undefined,
    }));
  }, [demoMode, demoStore.expenses, financeQuery.data?.expenses]);

  const assets: AssetWithStatus[] = useMemo(() => {
    if (demoMode) return demoStore.assets;
    return (financeQuery.data?.fixedAssets ?? []).map((r) => ({
      id: r.id,
      assetCode: r.asset_code || "AST",
      assetName: r.asset_name,
      purchaseDate: String(r.purchase_date ?? "").slice(0, 10),
      acquisitionCost: Number(r.acquisition_cost ?? 0),
      salvageValue: Number(r.salvage_value ?? 0),
      usefulLifeMonths: Math.max(1, Number(r.useful_life_months ?? 12)),
      accumulatedDepreciation: Number(r.accumulated_depreciation ?? 0),
      lastDepreciatedMonth: r.last_depreciated_month
        ? String(r.last_depreciated_month).slice(0, 7)
        : undefined,
      status: r.status ?? "active",
    }));
  }, [demoMode, demoStore.assets, financeQuery.data?.fixedAssets]);

  const payables: PayableWithOutlet[] = useMemo(() => {
    if (demoMode) return demoStore.payables;
    return (financeQuery.data?.apArLedgers ?? [])
      .filter((l) => l.ledger_type === "ap_supplier")
      .map((l) => {
        const orig = new Decimal(l.original_amount ?? 0);
        const paid = new Decimal(l.paid_amount ?? 0);
        const dueStr = l.due_date ? String(l.due_date).slice(0, 10) : "-";
        const daysPastDue =
          l.due_date && orig.gt(paid)
            ? Math.max(
                0,
                Math.floor((Date.now() - new Date(`${dueStr}T00:00:00`).getTime()) / 86_400_000)
              )
            : 0;
        return {
          id: l.id,
          outletId: l.outlet_id ?? null,
          supplierName: l.party_name || "Supplier",
          poNumber: l.reference_id
            ? `PO-${String(l.reference_id).slice(0, 8).toUpperCase()}`
            : `AP-${String(l.id).slice(0, 6).toUpperCase()}`,
          originalAmount: orig.toNumber(),
          paidAmount: paid.toNumber(),
          dueDate: dueStr,
          daysPastDue,
        };
      });
  }, [demoMode, demoStore.payables, financeQuery.data?.apArLedgers]);

  const [chosenTab, setTab] = useState<"accounts" | "opex" | "assets" | "payables">();
  const tab = beginner ? (chosenTab === "accounts" ? "accounts" : "opex") : chosenTab ?? "accounts";
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Modal Tambah Akun & Aset Tetap (Live Mode)
  const [accModalOpen, setAccModalOpen] = useState(false);
  const [newAccName, setNewAccName] = useState("");
  const [newAccType, setNewAccType] = useState<
    "bank" | "cash_drawer" | "cash_vault" | "qris_settlement" | "edc_settlement" | "ojol_settlement" | "ewallet"
  >("bank");
  const [newAccNumber, setNewAccNumber] = useState("");
  const [newAccOpening, setNewAccOpening] = useState(0);
  const [newAccMdrPct, setNewAccMdrPct] = useState(0);
  const [newAccMdrMin, setNewAccMdrMin] = useState(0);
  const [mdrEditTarget, setMdrEditTarget] = useState<{
    id: string;
    name: string;
    mdrRatePct: number;
    allowPosQrisMdr?: boolean;
    mdrMinAmount: number;
  } | null>(null);

  const [assetModalOpen, setAssetModalOpen] = useState(false);
  const [newAssetName, setNewAssetName] = useState("");
  const [newAssetCost, setNewAssetCost] = useState(5000000);
  const [newAssetSalvage, setNewAssetSalvage] = useState(500000);
  const [newAssetMonths, setNewAssetMonths] = useState(36);
  const [newAssetPayAccId, setNewAssetPayAccId] = useState("");

  // Transfer / Pencairan QRIS State
  const [fromAccId, setFromAccId] = useState("");
  const [toAccId, setToAccId] = useState("");
  const [transferAmt, setTransferAmt] = useState<number>(0);
  const [transferNote, setTransferNote] = useState("");

  // OPEX / Prive / Modal State
  const [entryKind, setEntryKind] = useState<ExpenseRecord["entryKind"]>("opex");
  const inflow = entryKind === "capital_injection" || entryKind === "other_income";
  const [expCoa, setExpCoa] = useState("6103");
  const [expAccId, setExpAccId] = useState("");
  const [expAmount, setExpAmount] = useState<number>(0);
  const [expDesc, setExpDesc] = useState("");
  const [expRecurring, setExpRecurring] = useState(false);

  const activeFromAccId = accounts.some((a) => a.id === fromAccId)
    ? fromAccId
    : accounts[1]?.id ?? accounts[0]?.id ?? "";
  const activeToAccId = accounts.some((a) => a.id === toAccId)
    ? toAccId
    : accounts[0]?.id ?? "";
  const activeExpAccId = accounts.some((a) => a.id === expAccId)
    ? expAccId
    : accounts.length > 1 ? "" : accounts[0]?.id ?? "";

  const fromQris = accounts.find(a => a.id === activeFromAccId && a.accountType === "qris_settlement");
  const pendingQris = accounts.filter(a => a.accountType === "qris_settlement")
    .reduce((sum, a) => sum.plus(a.currentBalance), new Decimal(0)).toNumber();
  const totalLiquidCash = useMemo(
    () =>
      accounts.filter(a => ["1101", "1102", "1103"].includes(a.coaCode))
        .reduce((s, a) => s.plus(a.currentBalance), new Decimal(0))
        .toNumber(),
    [accounts]
  );
  const totalNetAssetBook = useMemo(
    () =>
      assets
        .reduce(
          (s, a) => s.plus(new Decimal(a.acquisitionCost).minus(a.accumulatedDepreciation)),
          new Decimal(0)
        )
        .toNumber(),
    [assets]
  );
  const totalUnpaidAp = useMemo(
    () =>
      payables
        .reduce(
          (s, p) => s.plus(Decimal.max(0, new Decimal(p.originalAmount).minus(p.paidAmount))),
          new Decimal(0)
        )
        .toNumber(),
    [payables]
  );

  const invalidateFinance = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["owner-finance"] }),
      queryClient.invalidateQueries({ queryKey: ["owner-accounting"] }),
      queryClient.invalidateQueries({ queryKey: ["owner-overview"] }),
      queryClient.invalidateQueries({ queryKey: ["pos-operations"] }),
      queryClient.invalidateQueries({ queryKey: ["owner-native-qris"] }),
    ]);
  };

  const handleTransferSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !activeFromAccId || !activeToAccId || transferAmt <= 0) return;
    setFeedback(null);
    if (activeFromAccId === activeToAccId) return setErrorMsg("Pilih rekening tujuan yang berbeda dari rekening asal.");
    setErrorMsg(null);
    if (demoMode) {
      setTransferAmt(0);
      demoStore.transferBetweenAccounts(activeFromAccId, activeToAccId, transferAmt, transferNote);
      setFeedback(
        `Transfer ${formatSettlementIDR(transferAmt)} berhasil diproses dan jurnal pemindahan kas otomatis tercatat di Akuntansi.`
      );
      return;
    }
    try {
      setBusy(true);
      await lumaposApi.mutateOwnerFinance({
        action: "transfer",
        fromAccountId: activeFromAccId,
        toAccountId: activeToAccId,
        amount: transferAmt,
        description: transferNote,
      });
      setTransferAmt(0);
      await invalidateFinance();
      setFeedback(
        `Transfer ${formatSettlementIDR(transferAmt)} berhasil dicatat. Saldo kedua rekening sudah diperbarui.`
      );
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleRecordOpex = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || expAmount <= 0 || !activeExpAccId) return;
    if (!expDesc.trim()) return setErrorMsg("Isi deskripsi singkat, misalnya listrik bulan ini.");
    setFeedback(null);
    setErrorMsg(null);
    const resolvedCoa =
      entryKind === "prive" ? "3102" : entryKind === "capital_injection" ? "3101" : entryKind === "other_income" ? "4201" : expCoa;
    const saved = entryLabels[entryKind] + " sebesar " + formatIDR(expAmount) + " berhasil dicatat.";
    const todayStr = wibTodayStr();

    if (demoMode) {
      demoStore.recordExpenseOrEquity({
        entryKind,
        coaCode: resolvedCoa,
        accountId: activeExpAccId,
        amount: expAmount,
        expenseDate: todayStr,
        description: expDesc.trim(),
        isRecurring: entryKind === "opex" ? expRecurring : false,
        recurringDay: entryKind === "opex" && expRecurring ? 10 : undefined,
      });
      setFeedback(saved);
      setExpRecurring(false);
      setExpAmount(0);
      setExpDesc("");
      return;
    }

    try {
      setBusy(true);
      await lumaposApi.mutateOwnerFinance({
        action: "create_expense",
        entryKind,
        coaCode: resolvedCoa,
        financialAccountId: activeExpAccId,
        outletId: selectedOutletId || undefined,
        amount: expAmount,
        expenseDate: todayStr,
        description: expDesc.trim(),
        isRecurring: entryKind === "opex" ? expRecurring : false,
        recurringDayOfMonth: entryKind === "opex" && expRecurring ? 10 : undefined,
      });
      await invalidateFinance();
      setFeedback(saved);
      setExpRecurring(false);
      setExpAmount(0);
      setExpDesc("");
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAccName.trim() || demoMode) return;
    setErrorMsg(null);
    try {
      setBusy(true);
      await lumaposApi.mutateOwnerFinance({
        action: "create_account",
        name: newAccName.trim(),
        accountType: newAccType,
        accountNumber: newAccNumber.trim() || undefined,
        openingBalance: newAccOpening,
        mdrRatePct: newAccMdrPct,
        mdrMinAmount: newAccMdrMin,
        outletId: selectedOutletId || undefined,
      });
      await invalidateFinance();
      setAccModalOpen(false);
      setNewAccName("");
      setNewAccNumber("");
      setNewAccOpening(0);
      setNewAccMdrPct(0);
      setNewAccMdrMin(0);
      setFeedback("Akun kas/bank baru berhasil ditambahkan.");
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAccountMdr = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mdrEditTarget) return;
    setErrorMsg(null);
    if (demoMode) {
      setMdrEditTarget(null);
      return;
    }
    try {
      setBusy(true);
      await lumaposApi.mutateOwnerFinance({
        action: "update_account_mdr",
        accountId: mdrEditTarget.id,
        allowPosQrisMdr: mdrEditTarget.allowPosQrisMdr,
        mdrRatePct: Math.max(0, mdrEditTarget.mdrRatePct),
        mdrMinAmount: Math.max(0, mdrEditTarget.mdrMinAmount),
      });
      await invalidateFinance();
      setFeedback(
        `Aturan MDR "${mdrEditTarget.name}" diperbarui (${mdrEditTarget.mdrRatePct}% untuk transaksi > ${formatIDR(
          mdrEditTarget.mdrMinAmount
        )}).`
      );
      setMdrEditTarget(null);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAssetName.trim() || demoMode) return;
    setErrorMsg(null);
    try {
      setBusy(true);
      const payAcc = accounts.find(a => a.id === newAssetPayAccId && a.outletId);
      if (!payAcc) {
        setErrorMsg("Pilih rekening aktif cabang untuk membayar aset.");
        return;
      }
      await lumaposApi.mutateOwnerFinance({
        action: "create_asset",
        assetName: newAssetName.trim(),
        purchaseDate: wibTodayStr(),
        acquisitionCost: newAssetCost,
        salvageValue: newAssetSalvage,
        usefulLifeMonths: newAssetMonths,
        financialAccountId: payAcc.id,
        outletId: payAcc.outletId,
      });
      await invalidateFinance();
      setAssetModalOpen(false);
      setNewAssetName("");
      setFeedback("Aset tetap baru berhasil dicatat & dijurnal ke CoA 1301.");
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleRunDep = async () => {
    setErrorMsg(null);
    if (demoMode) {
      const res = demoStore.runMonthlyDepreciation();
      if (res.count === 0) {
        setFeedback("Seluruh aset tetap sudah disusutkan untuk bulan Desember 2026.");
      } else {
        setFeedback(
          `Penyusutan otomatis berhasil untuk ${res.count} aset! Total ${formatIDR(
            res.totalDepreciation
          )} dijurnal ke Dr 6106 Beban Penyusutan / Cr 1309 Akumulasi Penyusutan.`
        );
      }
      return;
    }

    try {
      setBusy(true);
      const res = (await lumaposApi.mutateOwnerFinance({
        action: "run_depreciation",
        runMonth: `${wibTodayStr().slice(0, 7)}-01`,
      })) as { depreciatedCount?: number; runMonth?: string };
      await invalidateFinance();
      const count = Number(res?.depreciatedCount ?? 0);
      if (count === 0) {
        setFeedback("Seluruh aset tetap aktif sudah disusutkan untuk bulan berjalan.");
      } else {
        setFeedback(
          `Penyusutan bulanan berhasil dijalankan untuk ${count} aset tetap (Dr 6106 / Cr 1309).`
        );
      }
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleSettleAp = async (ap: PayableWithOutlet, remaining: number) => {
    const branchAccounts = ap.outletId
      ? accounts.filter((a) => a.outletId === ap.outletId)
      : accounts;
    const payAcc =
      branchAccounts.find((a) => a.accountType === "bank") ?? branchAccounts[0];
    if (!payAcc) {
      setErrorMsg("Belum ada akun kas/bank milik cabang tagihan ini untuk melunasi hutang.");
      return;
    }
    setErrorMsg(null);
    if (demoMode) {
      demoStore.paySupplierAp(ap.id, payAcc.id, remaining);
      setFeedback(
        `Pelunasan hutang ${ap.poNumber} sebesar ${formatIDR(remaining)} berhasil dijurnal (Dr 2101 / Cr ${payAcc.coaCode}).`
      );
      return;
    }
    try {
      setBusy(true);
      await lumaposApi.mutateOwnerFinance({
        action: "settle_apar",
        ledgerId: ap.id,
        financialAccountId: payAcc.id,
        amount: remaining,
      });
      await invalidateFinance();
      setFeedback(
        `Pelunasan hutang ${ap.poNumber} sebesar ${formatIDR(remaining)} berhasil dijurnal (Dr 2101 / Cr ${payAcc.coaCode}).`
      );
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (beginner && !demoMode && financeQuery.isPending) return <p role="status">Memuat rekening…</p>;
  if (beginner && !demoMode && financeQuery.isError) return (
    <div role="alert" className="bento-card p-5 text-sm">
      Rekening belum bisa dimuat. Periksa koneksi dan cabang.
      <button type="button" onClick={() => void financeQuery.refetch()} className="ml-2 py-2 font-bold underline">Coba lagi</button>
    </div>
  );
  const currentMonthKey = demoMode ? "2026-12" : wibTodayStr().slice(0, 7);

  return (
    <motion.div
      variants={bentoContainerVariants}
      initial="hidden"
      animate="visible"
      className="flex flex-col gap-5"
    >
      {beginner && <p className="text-xs leading-relaxed text-ink-secondary">Penjualan dari kasir sudah tercatat. Pilih rekening sesuai cabang. Untuk selisih uang di laci, periksa penutupan shift.</p>}
      {/* Top KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <motion.div variants={bentoCardVariants} className="bento-card p-5">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-pastel-periwinkle/40 text-accent-periwinkle">
              <Wallet className="h-5 w-5" strokeWidth={1.75} />
            </span>
            <div>
              <p className="text-xs text-ink-secondary">Saldo kas dan bank</p>
              <p className="mt-0.5 text-lg font-bold text-ink-primary tabular-nums">
                {formatSettlementIDR(totalLiquidCash)}
              </p>
              <p className="text-xs text-ink-secondary tabular-nums">
                QRIS belum cair · {formatSettlementIDR(pendingQris)}
              </p>
            </div>
          </div>
        </motion.div>

        <motion.div variants={bentoCardVariants} className="bento-card p-5">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-pastel-lilac text-accent-violet">
              <Building2 className="h-5 w-5" strokeWidth={1.75} />
            </span>
            <div>
              <p className="text-xs text-ink-secondary">Nilai aset setelah penyusutan</p>
              <p className="mt-0.5 text-lg font-bold text-ink-primary tabular-nums">
                {formatIDR(totalNetAssetBook)}
              </p>
            </div>
          </div>
        </motion.div>

        <motion.div variants={bentoCardVariants} className="bento-card p-5">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-pastel-rose/70 text-semantic-warn">
              <Landmark className="h-5 w-5" strokeWidth={1.75} />
            </span>
            <div>
              <p className="text-xs text-ink-secondary">Utang ke pemasok</p>
              <p className="mt-0.5 text-lg font-bold text-semantic-warn tabular-nums">
                {formatIDR(totalUnpaidAp)}
              </p>
            </div>
          </div>
        </motion.div>
      </div>

      {feedback && (
        <div role="status" className="flex items-center justify-between rounded-2xl border border-semantic-up/30 bg-semantic-upBg px-4 py-3 text-xs font-semibold text-semantic-up">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={2} />
            {feedback}
          </span>
          <button onClick={() => setFeedback(null)} className="text-[11px] underline">
            Tutup
          </button>
        </div>
      )}

      {(errorMsg || (!demoMode && financeQuery.isError)) && (
        <div role="alert" className="flex items-center justify-between rounded-2xl border border-semantic-down/30 bg-semantic-downBg px-4 py-3 text-xs font-semibold text-semantic-down">
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={2} />
            {errorMsg || (financeQuery.error as Error)?.message || "Gagal memuat data keuangan."}
          </span>
          {errorMsg && (
            <button onClick={() => setErrorMsg(null)} className="text-[11px] underline">
              Tutup
            </button>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex w-fit flex-wrap rounded-full border border-pastel-lilac bg-white/80 p-1">
        {[
          { id: "accounts" as const, label: beginner ? "Rekening & pencairan QRIS" : "Multi-Kas & Transfer" },
          { id: "opex" as const, label: beginner ? "Catat uang" : "Biaya, Pendapatan, Prive & Modal" },
          { id: "assets" as const, label: "Aset Tetap & Penyusutan" },
          { id: "payables" as const, label: "Hutang Supplier (AP)" },
        ].filter(t => !beginner || t.id === "accounts" || t.id === "opex").map((t) => (
          <button
            key={t.id}
            aria-pressed={tab === t.id} onClick={() => setTab(t.id)}
            className={`relative rounded-full px-4 py-2 text-xs font-semibold transition ${
              tab === t.id ? "text-accent-violet" : "text-ink-secondary"
            }`}
          >
            {tab === t.id && (
              <motion.span
                layoutId="financeTabPill"
                transition={MOTION_SPRINGS.navPill}
                className="absolute inset-0 rounded-full bg-pastel-lilac"
              />
            )}
            <span className="relative z-10">{t.label}</span>
          </button>
        ))}
      </div>
      {me?.role === "owner" && !demoMode && (
        <Link href="/owner/commerce" className="inline-flex min-h-11 items-center rounded-control bg-pastel-lilac px-4 text-sm font-bold hover:underline">
          Pengaturan QRIS toko
        </Link>
      )}
      </div>

      {/* TAB 1: MULTI-KAS & TRANSFER / PENCAIRAN QRIS */}
      {tab === "accounts" && (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
          <div className="grid grid-cols-1 content-start gap-4 sm:grid-cols-2 lg:col-span-7">
            {accounts.map((acc) => (
              <motion.div
                key={acc.id}
                variants={bentoCardVariants}
                className="account-card-pastel flex h-[168px] flex-col justify-between rounded-card p-5 text-white shadow-bento"
              >
                <div className="flex items-start justify-between">
                  <div>
                    <div className="flex items-center gap-1.5">
                      {!beginner && <span className="rounded-full bg-white/20 px-2.5 py-0.5 font-mono text-[10px] font-bold">
                        CoA {acc.coaCode}
                      </span>}
                      {(demoMode || me?.role === "owner") && (
                        <RecordAction kind="account" id={acc.id} name={acc.name}
                          simulate={() => useFinanceStore.setState(state => ({ accounts: state.accounts.filter(item => item.id !== acc.id) }))} />
                      )}
                      {!demoMode && acc.accountType !== "cash_drawer" && acc.accountType !== "cash_vault" && (
                        <button
                          type="button"
                          onClick={() =>
                            setMdrEditTarget({
                              id: acc.id,
                              name: acc.name,
                              allowPosQrisMdr: me?.role === "owner" && acc.accountType === "qris_settlement"
                                ? !!acc.allowPosQrisMdr : undefined,
                              mdrRatePct: acc.mdrRatePct ?? 0,
                              mdrMinAmount:
                                (acc as { mdrMinAmount?: number }).mdrMinAmount ?? 0,
                            })
                          }
                          className="rounded-full bg-white/25 px-2 py-0.5 text-[10px] font-bold hover:bg-white/40"
                        >
                          {acc.mdrRatePct > 0
                            ? `MDR ${acc.mdrRatePct}%${
                                ((acc as { mdrMinAmount?: number }).mdrMinAmount ?? 0) > 0
                                  ? ` >${Math.round(
                                      ((acc as { mdrMinAmount?: number }).mdrMinAmount ?? 0) / 1000
                                    )}rb`
                                  : ""
                              }`
                            : "Atur MDR"}
                        </button>
                      )}
                    </div>
                    <h3 className="mt-2 text-sm font-bold">{acc.name}</h3>
                  </div>
                  <CreditCard className="h-5 w-5 opacity-90" strokeWidth={1.75} />
                </div>
                <div className="mt-4">
                  <p className="font-mono text-[11px] opacity-85">{acc.accountNumber}</p>
                  <p className="mt-1 text-xl font-bold tabular-nums">
                    {formatSettlementIDR(acc.currentBalance)}
                  </p>
                </div>
              </motion.div>
            ))}
            {!demoMode && (
              <button
                type="button"
                onClick={() => setAccModalOpen(true)}
                className="bento-card flex min-h-[164px] flex-col items-center justify-center gap-2 border-dashed border-pastel-lavender p-5 text-xs font-bold text-accent-violet transition hover:bg-pastel-lilac/40"
              >
                <Plus className="h-5 w-5" strokeWidth={1.75} />
                <span>Tambah Akun Kas / Bank</span>
              </button>
            )}
          </div>

          <motion.form
            onSubmit={handleTransferSubmit}
            variants={bentoCardVariants}
            className="bento-card space-y-4 p-6 lg:col-span-5"
          >
            <div className="flex items-center gap-2">
              <ArrowLeftRight className="h-5 w-5 text-accent-violet" strokeWidth={1.75} />
              <div>
                <h3 className="text-sm font-bold text-ink-primary">Transfer Antar Kas / Cairkan QRIS</h3>
                <p className="text-[11px] text-ink-secondary">
                  Catat dana yang sudah berpindah. Untuk pencairan QRIS, pilih sumber QRIS dan tujuan bank. Aplikasi tidak mengirim uang.
                </p>
              </div>
            </div>

            {beginner && <Term name="MDR" />}
            <div>
              <label htmlFor="activeFromAccId" className="mb-1 block text-xs font-semibold text-ink-secondary">Dari Akun</label>
              <select id="activeFromAccId"
                value={activeFromAccId}
                onChange={(e) => { setFromAccId(e.target.value); setTransferAmt(0); }}
                className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-medium"
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}{a.outletName && " · " + a.outletName} ({formatSettlementIDR(a.currentBalance)})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="activeToAccId" className="mb-1 block text-xs font-semibold text-ink-secondary">Ke Akun Tujuan</label>
              <select id="activeToAccId"
                value={activeToAccId}
                onChange={(e) => setToAccId(e.target.value)}
                className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-medium"
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}{a.outletName && " · " + a.outletName} ({formatSettlementIDR(a.currentBalance)})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="transferAmt" className="mb-1 block text-xs font-semibold text-ink-secondary">Nominal Transfer (Rp)</label>
              <input id="transferAmt"
                type="number"
                min={fromQris ? 0.01 : 1000}
                step={fromQris ? 0.01 : 1}
                max={fromQris?.currentBalance}
                required
                value={transferAmt || ""}
                onChange={(e) => setTransferAmt(Number(e.target.value))}
                className="h-11 w-full rounded-control border border-pastel-lavender bg-white px-3.5 text-sm font-bold tabular-nums"
              />
              {fromQris && (
                <div className="mt-2 text-xs text-ink-secondary">
                  Catat sesuai mutasi bank. MDR sudah dipotong saat penjualan.
                  <button type="button" disabled={fromQris.currentBalance <= 0}
                    onClick={() => setTransferAmt(fromQris.currentBalance)}
                    className="block py-2 font-semibold text-accent-violet tabular-nums disabled:opacity-50">
                    Pakai saldo bersih · {formatSettlementIDR(fromQris.currentBalance)}
                  </button>
                </div>
              )}
            </div>

            <div>
              <label htmlFor="transferNote" className="mb-1 block text-xs font-semibold text-ink-secondary">Catatan</label>
              <input id="transferNote"
                value={transferNote}
                onChange={(e) => setTransferNote(e.target.value)}
                className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs"
              />
            </div>

            <button
              type="submit"
              disabled={busy || accounts.length < 2}
              className="cta-pastel-gradient h-11 w-full rounded-control text-xs font-bold disabled:opacity-60"
            >
              {busy ? "Menyimpan…" : "Catat transfer"}
            </button>
          </motion.form>
        </div>
      )}

      {/* TAB 2: OPEX BERULANG, PRIVE & MODAL */}
      {tab === "opex" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <motion.form
            onSubmit={handleRecordOpex}
            variants={bentoCardVariants}
            className="bento-card space-y-3.5 p-6 lg:col-span-5"
          >
            <div className="flex items-center gap-2">
              <Receipt className="h-5 w-5 text-accent-violet" strokeWidth={1.75} />
              <h3 className="text-sm font-bold text-ink-primary">{beginner ? "Untuk apa uang ini?" : "Catat transaksi keuangan"}</h3>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {(Object.keys(entryLabels) as ExpenseRecord["entryKind"][]).map(kind => (
                <button type="button" key={kind} disabled={busy} aria-pressed={entryKind === kind}
                  onClick={() => { setEntryKind(kind); setExpRecurring(false); }}
                  className={`min-h-11 rounded-control border px-2 text-xs font-semibold transition ${
                    entryKind === kind ? "border-accent-violet bg-pastel-lilac text-ink-primary" : "border-pastel-lilac bg-white text-ink-secondary"
                  }`}>
                  {!beginner && kind === "prive" ? "Prive pemilik" : entryLabels[kind]}
                </button>
              ))}
            </div>
            <p aria-live="polite" className="text-xs leading-relaxed text-ink-secondary">{entryHints[entryKind]}</p>
            {entryKind === "prive" && <Term name="Prive" />}

            {entryKind === "opex" && (
              <div>
                <label htmlFor="expCoa" className="mb-1 block text-xs font-semibold text-ink-secondary">{beginner ? "Keperluan" : "Akun Beban (CoA)"}</label>
                <select id="expCoa"
                  value={expCoa}
                  onChange={(e) => setExpCoa(e.target.value)}
                  className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs"
                >
                  {OPEX_COA_OPTIONS.map((c) => (
                    <option key={c.code} value={c.code}>
                      {beginner ? c.label.replace(/^\[\d+\] Beban /, "") : c.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label htmlFor="activeExpAccId" className="mb-1 block text-xs font-semibold text-ink-secondary">
                {inflow ? "Masuk ke Rekening" : "Dibayar dari Rekening"}
              </label>
              <select id="activeExpAccId"
                required
                value={activeExpAccId}
                onChange={(e) => setExpAccId(e.target.value)}
                className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs"
              >
                {!activeExpAccId && <option value="">Pilih rekening dan cabang</option>}
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}{a.outletName && " · " + a.outletName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="expAmount" className="mb-1 block text-xs font-semibold text-ink-secondary">Nominal (Rp)</label>
              <input id="expAmount"
                type="number"
                min={1000}
                required
                value={expAmount || ""}
                onChange={(e) => setExpAmount(Number(e.target.value))}
                placeholder="Contoh: 750000"
                className="h-11 w-full rounded-control border border-pastel-lavender bg-white px-3.5 text-sm font-bold tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="expDesc" className="mb-1 block text-xs font-semibold text-ink-secondary">Deskripsi</label>
              <input id="expDesc"
                required
                value={expDesc}
                onChange={(e) => setExpDesc(e.target.value)}
                placeholder="Contoh: Iklan Meta Ads promo akhir tahun"
                className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs"
              />
            </div>

            {entryKind === "opex" && (
              <label className="flex items-center gap-2 text-xs text-ink-secondary">
                <input
                  type="checkbox"
                  checked={expRecurring}
                  onChange={(e) => setExpRecurring(e.target.checked)}
                  className="h-4 w-4 accent-[#7C5CBF]"
                />
                <span>Tandai sebagai biaya rutin setiap tanggal 10</span>
              </label>
            )}

            {!accounts.length && <p className="text-xs text-ink-secondary">Buka tab rekening dan tambahkan kas atau bank untuk cabang ini.</p>}
            <button
              type="submit"
              disabled={busy || accounts.length === 0}
              className="cta-pastel-gradient h-11 w-full rounded-control text-xs font-bold disabled:opacity-60"
            >
              {busy ? "Menyimpan…" : "Simpan catatan"}
            </button>
          </motion.form>

          <motion.section variants={bentoCardVariants} className="bento-card p-6 lg:col-span-7">
            <h3 className="mb-4 text-sm font-bold text-ink-primary">Riwayat uang masuk dan keluar</h3>
            <div className="max-h-[460px] space-y-3 overflow-y-auto pr-1">
              {!expenses.length && !financeQuery.isFetching && !financeQuery.isError && <p className="text-xs text-ink-secondary">Belum ada catatan untuk periode ini.</p>}
              {expenses.map((ex) => (
                <div
                  key={ex.id}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-pastel-lilac bg-white/90 p-3.5"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {!beginner && <span className="rounded-full bg-pastel-lilac px-2 py-0.5 font-mono text-[10px] font-bold text-accent-violet">
                        {ex.coaCode}
                      </span>}
                      <span className="text-xs font-bold text-ink-primary">{ex.description}</span>
                      {ex.isRecurring && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-pastel-periwinkle/35 px-2 py-0.5 text-[10px] font-semibold text-accent-periwinkle">
                          <Repeat className="h-3 w-3" strokeWidth={1.75} />
                          Rutin Tgl {ex.recurringDay}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-[11px] text-ink-muted">
                      {ex.expenseDate} •{" "}
                      {ex.entryKind === "prive"
                        ? "Pengambilan pribadi"
                        : ex.entryKind === "capital_injection"
                        ? "Tambahan Modal Disetor"
                        : ex.entryKind === "other_income"
                        ? "Pendapatan Lain-lain"
                        : "Beban Operasional"}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 text-sm font-bold tabular-nums ${
                      ex.entryKind === "capital_injection" || ex.entryKind === "other_income"
                        ? "text-semantic-up"
                        : "text-semantic-down"
                    }`}
                  >
                    {ex.entryKind === "capital_injection" || ex.entryKind === "other_income" ? "+" : "-"}{" "}
                    {formatIDR(ex.amount)}
                  </span>
                </div>
              ))}
            </div>
          </motion.section>
        </div>
      )}

      {/* TAB 3: ASET TETAP & PENYUSUTAN */}
      {tab === "assets" && (
        <motion.div variants={bentoCardVariants} className="bento-card p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-ink-primary">Daftar Aset Tetap &amp; Penyusutan Garis Lurus</h3>
              <p className="text-xs text-ink-secondary">
                Terjadwal otomatis via pg_cron setiap tanggal 1, atau jalankan simulasi penyusutan bulan berjalan sekarang
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {!demoMode && (
                <button
                  type="button"
                  onClick={() => { setNewAssetPayAccId(""); setAssetModalOpen(true); }}
                  className="inline-flex h-10 items-center gap-1.5 rounded-control border border-pastel-lilac bg-white px-3.5 text-xs font-bold text-accent-violet"
                >
                  <Plus className="h-4 w-4" strokeWidth={1.75} />
                  <span>Tambah Aset Tetap</span>
                </button>
              )}
              <button
                onClick={handleRunDep}
                disabled={busy}
                className="cta-pastel-gradient inline-flex h-10 items-center gap-2 rounded-control px-4 text-xs font-bold disabled:opacity-60"
              >
                <Calculator className="h-4 w-4" strokeWidth={1.75} />
                <span>Jalankan Penyusutan Bulan Ini (Dr 6106 / Cr 1309)</span>
              </button>
            </div>
          </div>

          <div className="max-h-[calc(100vh-340px)] overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-pastel-lilac bg-pastel-lilac/90 backdrop-blur-sm text-[11px] font-bold uppercase text-ink-secondary">
                <tr>
                  <th className="px-4 py-3">Kode &amp; Nama Aset</th>
                  <th className="px-4 py-3 text-right">Harga Perolehan</th>
                  <th className="px-4 py-3 text-right">Penyusutan / Bln</th>
                  <th className="px-4 py-3 text-right">Akumulasi (1309)</th>
                  <th className="px-4 py-3 text-right">Nilai Buku Bersih</th>
                  <th className="px-4 py-3 text-right">Status Bulan Ini</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pastel-lilac/70">
                {assets.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-xs text-ink-muted">
                      Belum ada aset tetap terdaftar. Klik &ldquo;Tambah Aset Tetap&rdquo; untuk mulai mencatat penyusutan otomatis.
                    </td>
                  </tr>
                )}
                {assets.map((a) => {
                  const monthly = new Decimal(a.acquisitionCost)
                    .minus(a.salvageValue)
                    .div(a.usefulLifeMonths)
                    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
                    .toNumber();
                  const bookVal = new Decimal(a.acquisitionCost)
                    .minus(a.accumulatedDepreciation)
                    .toNumber();
                  const isFullyDepreciated =
                    a.status === "fully_depreciated" || bookVal <= a.salvageValue;
                  const doneThisMonth = a.lastDepreciatedMonth === currentMonthKey;
                  return (
                    <tr key={a.id}>
                      <td className="px-4 py-3.5">
                        <p className="font-bold text-ink-primary">{a.assetName}</p>
                        <p className="font-mono text-[11px] text-ink-muted">
                          {a.assetCode} • Beli {a.purchaseDate} • Umur {a.usefulLifeMonths} bln
                        </p>
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums">{formatIDR(a.acquisitionCost)}</td>
                      <td className="px-4 py-3.5 text-right font-semibold text-accent-violet tabular-nums">
                        {formatIDR(monthly)}
                      </td>
                      <td className="px-4 py-3.5 text-right text-semantic-down tabular-nums">
                        ({formatIDR(a.accumulatedDepreciation)})
                      </td>
                      <td className="px-4 py-3.5 text-right font-bold text-ink-primary tabular-nums">
                        {formatIDR(bookVal)}
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <span
                          className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${
                            isFullyDepreciated
                              ? "bg-pastel-lilac text-accent-violet"
                              : doneThisMonth
                              ? "bg-semantic-upBg text-semantic-up"
                              : "bg-semantic-warnBg text-semantic-warn"
                          }`}
                        >
                          {isFullyDepreciated
                            ? "Selesai Disusutkan"
                            : doneThisMonth
                            ? `Sudah Disusutkan (${currentMonthKey})`
                            : `Menunggu ${currentMonthKey}`}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </motion.div>
      )}

      {/* TAB 4: HUTANG SUPPLIER (AP) */}
      {tab === "payables" && (
        <motion.div variants={bentoCardVariants} className="bento-card p-6 space-y-3.5">
          <h3 className="text-sm font-bold text-ink-primary">Daftar Utang ke pemasok</h3>
          <div className="max-h-[460px] space-y-3 overflow-y-auto pr-1">
          {payables.map((ap) => {
            const remaining = Decimal.max(
              0,
              new Decimal(ap.originalAmount).minus(ap.paidAmount)
            ).toNumber();
            const paid = remaining === 0;
            return (
              <div
                key={ap.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-pastel-lilac bg-white/90 p-4"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-accent-violet">{ap.poNumber}</span>
                    {paid ? (
                      <span className="rounded-full bg-semantic-upBg px-2.5 py-0.5 text-[10px] font-bold text-semantic-up">
                        Lunas
                      </span>
                    ) : ap.daysPastDue > 0 ? (
                      <span className="rounded-full bg-semantic-downBg px-2.5 py-0.5 text-[10px] font-bold text-semantic-down">
                        Lewat {ap.daysPastDue} Hari
                      </span>
                    ) : (
                      <span className="rounded-full bg-pastel-lilac px-2.5 py-0.5 text-[10px] font-bold text-accent-violet">
                        Tempo {ap.dueDate}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs font-bold text-ink-primary">{ap.supplierName}</p>
                  <p className="text-[11px] text-ink-muted tabular-nums">
                    Total PO: {formatIDR(ap.originalAmount)} • Terbayar: {formatIDR(ap.paidAmount)}
                  </p>
                </div>

                <div className="flex items-center gap-3">
                  <div className="text-right tabular-nums">
                    <p className="text-[10px] text-ink-muted">Sisa Hutang</p>
                    <p className="text-sm font-bold text-ink-primary">{formatIDR(remaining)}</p>
                  </div>
                  {!paid && (
                    <button
                      disabled={busy}
                      onClick={() => handleSettleAp(ap, remaining)}
                      className="cta-pastel-gradient h-9 rounded-control px-3.5 text-xs font-bold disabled:opacity-60"
                    >
                      Lunasi via Bank
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          {payables.length === 0 && (
            <p className="py-6 text-center text-xs text-ink-muted">
              Belum ada hutang usaha supplier (AP) yang tercatat.
            </p>
          )}
          </div>
        </motion.div>
      )}

      {/* Modal Tambah Akun Kas/Bank */}
      <AnimatePresence>
        {accModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
          >
            <motion.form
              onSubmit={handleCreateAccount}
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell w-full max-w-md space-y-3.5 p-6"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-ink-primary">Tambah Akun Kas / Bank</h3>
                <button aria-label="Tutup formulir rekening"
                  type="button"
                  onClick={() => {
                    setAccModalOpen(false);
                    setErrorMsg(null);
                  }}
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>
              {errorMsg && (
                <div role="alert" className="rounded-control border border-semantic-down/30 bg-semantic-downBg px-3 py-2 text-xs font-medium text-semantic-down">
                  {errorMsg}
                </div>
              )}
              <input
                required
                aria-label="Nama rekening"
                value={newAccName}
                onChange={(e) => setNewAccName(e.target.value)}
                placeholder="Nama Akun (Misal: BCA Operasional / QRIS)"
                className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3.5 text-xs"
              />
              <select
                aria-label="Jenis rekening"
                value={newAccType}
                onChange={(e) => {
                  const next = e.target.value as typeof newAccType;
                  setNewAccType(next);
                  if (next === "cash_drawer" || next === "cash_vault") {
                    setNewAccMdrPct(0);
                    setNewAccMdrMin(0);
                  } else if (next === "qris_settlement" && newAccMdrPct === 0 && newAccMdrMin === 0) {
                    setNewAccMdrPct(0.3);
                    setNewAccMdrMin(500000);
                  }
                }}
                className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs"
              >
                <option value="bank">Rekening Bank{!beginner && " (CoA 1103)"}</option>
                <option value="cash_drawer">Kas Laci Cabang{!beginner && " (CoA 1101)"}</option>
                <option value="cash_vault">Kas Brankas Pusat{!beginner && " (CoA 1102)"}</option>
                <option value="qris_settlement">Settlement QRIS / Ojol{!beginner && " (CoA 1104)"}</option>
                <option value="edc_settlement">Settlement EDC / Kartu Debit-Kredit{!beginner && " (CoA 1104)"}</option>
                <option value="ojol_settlement">Settlement Ojol / Delivery{!beginner && " (CoA 1104)"}</option>
                <option value="ewallet">Dompet Digital / E-Wallet{!beginner && " (CoA 1104)"}</option>
              </select>
              {newAccType !== "cash_drawer" && newAccType !== "cash_vault" && (
                <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-pastel-lilac bg-pastel-lilac/25 p-2.5">
                  <div>
                    <label className="mb-1 block text-[10px] font-semibold text-ink-secondary">
                      Biaya MDR (%)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      max={50}
                      value={newAccMdrPct}
                      onChange={(e) => setNewAccMdrPct(Math.max(0, Number(e.target.value) || 0))}
                      className="h-9 w-full rounded-lg border border-pastel-lilac bg-white px-2.5 text-xs font-bold tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] font-semibold text-ink-secondary">
                      Gratis MDR s/d (Rp)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      value={newAccMdrMin}
                      onChange={(e) => setNewAccMdrMin(Math.max(0, Number(e.target.value) || 0))}
                      placeholder="500000"
                      className="h-9 w-full rounded-lg border border-pastel-lilac bg-white px-2.5 text-xs font-bold tabular-nums"
                    />
                  </div>
                </div>
              )}
              <input
                aria-label="Nomor rekening atau keterangan"
                value={newAccNumber}
                onChange={(e) => setNewAccNumber(e.target.value)}
                placeholder="Nomor Rekening / Info MDR (Opsional)"
                className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3.5 font-mono text-xs"
              />
              <input
                type="number"
                min={0}
                aria-label="Saldo awal dalam rupiah"
                value={newAccOpening || ""}
                onChange={(e) => setNewAccOpening(Number(e.target.value))}
                placeholder="Saldo Awal (Rp)"
                className="h-10 w-full rounded-control border border-pastel-lavender bg-white px-3.5 text-xs font-bold tabular-nums"
              />
              <button
                type="submit"
                disabled={busy}
                className="cta-pastel-gradient h-11 w-full rounded-control text-xs font-bold disabled:opacity-60"
              >
                Simpan Akun Keuangan
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal Edit Aturan MDR QRIS / Bank */}
      <AnimatePresence>
        {mdrEditTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
          >
            <motion.form
              onSubmit={(e) => void handleSaveAccountMdr(e)}
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell max-h-[90dvh] w-full max-w-sm space-y-3.5 overflow-y-auto p-6"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-ink-primary">Atur MDR: {mdrEditTarget.name}</h3>
                  <p className="text-[11px] text-ink-secondary">
                    MDR dihitung dari seluruh nominal metode ini jika melewati batas gratis.
                  </p>
                </div>
                <button aria-label="Tutup pengaturan MDR"
                  type="button"
                  onClick={() => {
                    setMdrEditTarget(null);
                    setErrorMsg(null);
                  }}
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>
              {errorMsg && (
                <div role="alert" className="rounded-control border border-semantic-down/30 bg-semantic-downBg px-3 py-2 text-xs font-medium text-semantic-down">
                  {errorMsg}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="mdrRate" className="mb-1 block text-xs font-semibold text-ink-secondary">
                    Tarif MDR (%)
                  </label>
                  <input id="mdrRate"
                    type="number"
                    step="0.01"
                    min={0}
                    max={50}
                    value={mdrEditTarget.mdrRatePct}
                    onChange={(e) =>
                      setMdrEditTarget({
                        ...mdrEditTarget,
                        mdrRatePct: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-bold tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="mdrLimit" className="mb-1 block text-xs font-semibold text-ink-secondary">
                    Gratis MDR s/d (Rp)
                  </label>
                  <input id="mdrLimit"
                    type="number"
                    min={0}
                    step={1}
                    value={mdrEditTarget.mdrMinAmount}
                    onChange={(e) =>
                      setMdrEditTarget({
                        ...mdrEditTarget,
                        mdrMinAmount: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-bold tabular-nums"
                  />
                </div>
              </div>
              {mdrEditTarget.allowPosQrisMdr !== undefined && (
                <label className="flex items-center gap-2 text-xs font-semibold text-ink-primary">
                  <input type="checkbox" checked={mdrEditTarget.allowPosQrisMdr}
                    onChange={(e) => setMdrEditTarget({ ...mdrEditTarget, allowPosQrisMdr: e.target.checked })} />
                  Izinkan kasir mengatur MDR per transaksi
                </label>
              )}
              <p className="rounded-xl bg-pastel-lilac/40 px-3 py-2 text-[11px] text-ink-secondary">
                Contoh QRIS UMI: isi <strong>0.3%</strong> dan Gratis s/d <strong>Rp 500.000</strong>.
                Transaksi &le; Rp 500.000 otomatis 0% MDR, transaksi &gt; Rp 500.000 otomatis kena 0.3%.
              </p>
              <button
                type="submit"
                disabled={busy}
                className="cta-pastel-gradient h-10 w-full rounded-control text-xs font-bold disabled:opacity-55"
              >
                {busy ? "Menyimpan..." : "Simpan Aturan MDR"}
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal Tambah Aset Tetap */}
      <AnimatePresence>
        {assetModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
          >
            <motion.form
              onSubmit={handleCreateAsset}
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell w-full max-w-md space-y-3.5 p-6"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-ink-primary">Catat Pembelian Aset Tetap</h3>
                <button aria-label="Tutup formulir aset"
                  type="button"
                  onClick={() => {
                    setAssetModalOpen(false);
                    setErrorMsg(null);
                  }}
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>
              {errorMsg && (
                <div role="alert" className="rounded-control border border-semantic-down/30 bg-semantic-downBg px-3 py-2 text-xs font-medium text-semantic-down">
                  {errorMsg}
                </div>
              )}
              {!demoMode && accounts.length > 0 && (
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">
                    Rekening Pembayaran Aset
                  </label>
                  <select
                    required
                    value={newAssetPayAccId}
                    onChange={(e) => setNewAssetPayAccId(e.target.value)}
                    className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-semibold text-ink-primary"
                  >
                    <option value="">Pilih rekening pembayaran</option>
                    {accounts.filter(a => a.outletId).map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name} ({acc.outletName || "Cabang"}) — {formatSettlementIDR(acc.currentBalance)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <input
                required
                value={newAssetName}
                onChange={(e) => setNewAssetName(e.target.value)}
                placeholder="Nama Aset (Misal: Mesin Espresso / Chiller)"
                className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3.5 text-xs"
              />
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">
                    Harga Perolehan (Rp)
                  </label>
                  <input
                    type="number"
                    min={1000}
                    required
                    value={newAssetCost}
                    onChange={(e) => setNewAssetCost(Number(e.target.value))}
                    className="h-10 w-full rounded-control border border-pastel-lavender bg-white px-3 text-xs font-bold tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">
                    Nilai Residu (Rp)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={newAssetSalvage}
                    onChange={(e) => setNewAssetSalvage(Number(e.target.value))}
                    className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">
                  Umur Ekonomis (Bulan)
                </label>
                <input
                  type="number"
                  min={1}
                  required
                  value={newAssetMonths}
                  onChange={(e) => setNewAssetMonths(Number(e.target.value))}
                  className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-bold tabular-nums"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="cta-pastel-gradient h-11 w-full rounded-control text-xs font-bold disabled:opacity-60"
              >
                Simpan Aset Tetap (CoA 1301)
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
