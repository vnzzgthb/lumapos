import { create } from "zustand";
import { persist } from "zustand/middleware";
import Decimal from "decimal.js";
import { createScopedStorage } from "@/lib/storage/tenantStorage";

export type AccountCategory =
  | "asset"
  | "contra_asset"
  | "liability"
  | "equity"
  | "contra_equity"
  | "revenue"
  | "contra_revenue"
  | "other_revenue"
  | "cogs"
  | "expense"
  | "tax_expense";

export interface CoaAccount {
  code: string;
  name: string;
  category: AccountCategory;
  normalBalance: "debit" | "credit";
}

export interface FinancialAccount {
  id: string;
  coaCode: string;
  name: string;
  accountType: "cash_drawer" | "cash_vault" | "bank" | "qris_settlement" | "edc_settlement" | "ojol_settlement";
  accountNumber: string;
  mdrRatePct: number;
  currentBalance: number;
}

export interface JournalLine {
  accountCode: string;
  debit: number;
  credit: number;
  memo?: string;
}

export interface JournalEntry {
  id: string;
  entryNumber: string;
  entryDate: string; // YYYY-MM-DD
  referenceType:
    | "capital"
    | "pos_order"
    | "purchase_order"
    | "expense"
    | "depreciation"
    | "prive"
    | "transfer"
    | "ap_payment"
    | "manual";
  description: string;
  lines: JournalLine[];
}

export interface ExpenseRecord {
  id: string;
  entryKind: "opex" | "prive" | "capital_injection" | "other_income";
  coaCode: string;
  accountId: string;
  amount: number;
  expenseDate: string;
  description: string;
  isRecurring: boolean;
  recurringDay?: number;
  receiptFileName?: string;
}

export interface FixedAssetRecord {
  id: string;
  assetCode: string;
  assetName: string;
  purchaseDate: string;
  acquisitionCost: number;
  salvageValue: number;
  usefulLifeMonths: number;
  accumulatedDepreciation: number;
  lastDepreciatedMonth?: string;
}

export interface SupplierPayable {
  id: string;
  supplierName: string;
  poNumber: string;
  originalAmount: number;
  paidAmount: number;
  dueDate: string;
  daysPastDue: number;
}

export const SAK_EMKM_COA: CoaAccount[] = [
  { code: "1101", name: "Kas Laci Cabang", category: "asset", normalBalance: "debit" },
  { code: "1102", name: "Kas Brankas Pusat", category: "asset", normalBalance: "debit" },
  { code: "1103", name: "Rekening Bank Operasional", category: "asset", normalBalance: "debit" },
  { code: "1104", name: "Piutang Settlement (QRIS / EDC / Ojol)", category: "asset", normalBalance: "debit" },
  { code: "1105", name: "Piutang Usaha / Kasbon Pelanggan", category: "asset", normalBalance: "debit" },
  { code: "1201", name: "Persediaan Barang Dagang & Bahan Baku", category: "asset", normalBalance: "debit" },
  { code: "1301", name: "Aset Tetap (Peralatan, Mesin, Kendaraan)", category: "asset", normalBalance: "debit" },
  { code: "1309", name: "Akumulasi Penyusutan Aset Tetap", category: "contra_asset", normalBalance: "credit" },
  { code: "2101", name: "Hutang Usaha (Supplier)", category: "liability", normalBalance: "credit" },
  { code: "2102", name: "Hutang Pajak (PPN / PB1 Keluaran)", category: "liability", normalBalance: "credit" },
  { code: "2103", name: "Hutang Service Charge & Komisi Staf", category: "liability", normalBalance: "credit" },
  { code: "2104", name: "Hutang PPh Final UMKM (0,5%)", category: "liability", normalBalance: "credit" },
  { code: "3101", name: "Modal Disetor Pemilik", category: "equity", normalBalance: "credit" },
  { code: "3102", name: "Prive / Pengambilan Pribadi Pemilik", category: "contra_equity", normalBalance: "debit" },
  { code: "3103", name: "Laba Ditahan (Retained Earnings)", category: "equity", normalBalance: "credit" },
  { code: "4101", name: "Pendapatan Penjualan (Produk & Jasa)", category: "revenue", normalBalance: "credit" },
  { code: "4102", name: "Diskon & Potongan Penjualan", category: "contra_revenue", normalBalance: "debit" },
  { code: "4103", name: "Retur & Void Penjualan", category: "contra_revenue", normalBalance: "debit" },
  { code: "4201", name: "Pendapatan Lain-Lain (Surplus Kas/Stok)", category: "other_revenue", normalBalance: "credit" },
  { code: "5101", name: "Harga Pokok Penjualan (HPP / COGS)", category: "cogs", normalBalance: "debit" },
  { code: "6101", name: "Beban Gaji & Komisi Staf", category: "expense", normalBalance: "debit" },
  { code: "6102", name: "Beban Sewa Tempat", category: "expense", normalBalance: "debit" },
  { code: "6103", name: "Beban Listrik, Air & Internet", category: "expense", normalBalance: "debit" },
  { code: "6104", name: "Beban Pemasaran & Iklan", category: "expense", normalBalance: "debit" },
  { code: "6105", name: "Beban MDR & Komisi Platform (QRIS/Ojol)", category: "expense", normalBalance: "debit" },
  { code: "6106", name: "Beban Penyusutan Aset Tetap", category: "expense", normalBalance: "debit" },
  { code: "6107", name: "Beban Kerugian Stok / Waste / Opname", category: "expense", normalBalance: "debit" },
  { code: "6108", name: "Beban Selisih Kas & Pembulatan", category: "expense", normalBalance: "debit" },
  { code: "6201", name: "Beban Pajak Penghasilan (PPh Final)", category: "tax_expense", normalBalance: "debit" },
];

const INITIAL_ACCOUNTS: FinancialAccount[] = [
  { id: "fa-1", coaCode: "1103", name: "BCA Operasional UMKM", accountType: "bank", accountNumber: "•••• •••• •••• 4242", mdrRatePct: 0, currentBalance: 25600000 },
  { id: "fa-2", coaCode: "1104", name: "Settlement QRIS & Ojol", accountType: "qris_settlement", accountNumber: "MDR 0.7% • T+1", mdrRatePct: 0.7, currentBalance: 6951000 },
  { id: "fa-3", coaCode: "1101", name: "Kas Laci Cabang Pusat", accountType: "cash_drawer", accountNumber: "Shift #04 Aktif", mdrRatePct: 0, currentBalance: 4250000 },
  { id: "fa-4", coaCode: "1102", name: "Kas Brankas Pusat", accountType: "cash_vault", accountNumber: "Brankas Utama", mdrRatePct: 0, currentBalance: 3500000 },
];

const INITIAL_ASSETS: FixedAssetRecord[] = [
  { id: "ast-1", assetCode: "AST-001", assetName: "Mesin Espresso Dual Boiler Commercial", purchaseDate: "2026-01-10", acquisitionCost: 18000000, salvageValue: 3000000, usefulLifeMonths: 60, accumulatedDepreciation: 2500000, lastDepreciatedMonth: "2026-11" },
  { id: "ast-2", assetCode: "AST-002", assetName: "Showcase Chiller Pastry & Freezer", purchaseDate: "2026-02-01", acquisitionCost: 9600000, salvageValue: 1200000, usefulLifeMonths: 48, accumulatedDepreciation: 1750000, lastDepreciatedMonth: "2026-11" },
  { id: "ast-3", assetCode: "AST-003", assetName: "Paket Tablet POS + Printer Thermal 80mm", purchaseDate: "2026-03-01", acquisitionCost: 5400000, salvageValue: 600000, usefulLifeMonths: 36, accumulatedDepreciation: 1200000, lastDepreciatedMonth: "2026-11" },
];

const INITIAL_PAYABLES: SupplierPayable[] = [
  { id: "ap-1", supplierName: "PT Distribusi Bahan Kafe Nusantara", poNumber: "PO-202612-019", originalAmount: 2396000, paidAmount: 0, dueDate: "2027-01-02", daysPastDue: 0 },
  { id: "ap-2", supplierName: "CV Kemasan Pastel Indonesia", poNumber: "PO-202611-084", originalAmount: 1850000, paidAmount: 650000, dueDate: "2026-12-10", daysPastDue: 9 },
];

const INITIAL_EXPENSES: ExpenseRecord[] = [
  { id: "exp-1", entryKind: "opex", coaCode: "6102", accountId: "fa-1", amount: 2500000, expenseDate: "2026-12-05", description: "Sewa Ruko Cabang Pusat Bulan Desember", isRecurring: true, recurringDay: 5, receiptFileName: "kwitansi-sewa-des.pdf" },
  { id: "exp-2", entryKind: "opex", coaCode: "6101", accountId: "fa-1", amount: 3800000, expenseDate: "2026-12-10", description: "Gaji & Komisi Staf Kasir + Barista", isRecurring: true, recurringDay: 10 },
  { id: "exp-3", entryKind: "opex", coaCode: "6103", accountId: "fa-1", amount: 850000, expenseDate: "2026-12-12", description: "Tagihan Listrik PLN, PDAM & Fiber Internet", isRecurring: true, recurringDay: 12, receiptFileName: "pln-des26.jpg" },
  { id: "exp-4", entryKind: "prive", coaCode: "3102", accountId: "fa-1", amount: 1500000, expenseDate: "2026-12-15", description: "Pengambilan Pribadi Pemilik (Prive Desember)", isRecurring: false },
];

// Setiap entri jurnal dijamin 100% SEIMBANG (SUM Debit === SUM Kredit)
const INITIAL_JOURNALS: JournalEntry[] = [
  {
    id: "je-1",
    entryNumber: "JRN-202612-001",
    entryDate: "2026-12-01",
    referenceType: "capital",
    description: "Saldo Awal Modal Disetor, Kas/Bank, Persediaan & Aset Tetap",
    lines: [
      { accountCode: "1103", debit: 26750000, credit: 0 },
      { accountCode: "1102", debit: 3500000, credit: 0 },
      { accountCode: "1201", debit: 14500000, credit: 0 },
      { accountCode: "1301", debit: 33000000, credit: 0 },
      { accountCode: "1309", debit: 0, credit: 5450000 },
      { accountCode: "2101", debit: 0, credit: 3596000 },
      { accountCode: "3101", debit: 0, credit: 60000000 },
      { accountCode: "3103", debit: 0, credit: 8704000 },
    ],
  },
  {
    id: "je-2",
    entryNumber: "JRN-202612-002",
    entryDate: "2026-12-05",
    referenceType: "expense",
    description: "Pembayaran Sewa Ruko Bulan Desember",
    lines: [
      { accountCode: "6102", debit: 2500000, credit: 0 },
      { accountCode: "1103", debit: 0, credit: 2500000 },
    ],
  },
  {
    id: "je-3",
    entryNumber: "JRN-202612-003",
    entryDate: "2026-12-10",
    referenceType: "expense",
    description: "Pembayaran Gaji & Komisi Staf",
    lines: [
      { accountCode: "6101", debit: 3800000, credit: 0 },
      { accountCode: "1103", debit: 0, credit: 3800000 },
    ],
  },
  {
    id: "je-4",
    entryNumber: "JRN-202612-004",
    entryDate: "2026-12-12",
    referenceType: "expense",
    description: "Pembayaran Listrik, Air & Internet",
    lines: [
      { accountCode: "6103", debit: 850000, credit: 0 },
      { accountCode: "1103", debit: 0, credit: 850000 },
    ],
  },
  {
    id: "je-5",
    entryNumber: "JRN-202612-005",
    entryDate: "2026-12-15",
    referenceType: "prive",
    description: "Pengambilan Pribadi Pemilik (Prive)",
    lines: [
      { accountCode: "3102", debit: 1500000, credit: 0 },
      { accountCode: "1103", debit: 0, credit: 1500000 },
    ],
  },
  {
    id: "je-6",
    entryNumber: "JRN-202612-006",
    entryDate: "2026-12-18",
    referenceType: "pos_order",
    description: "Rekap Penjualan POS Tunai, Bank, QRIS (MDR 0,7%) & Kasbon",
    lines: [
      { accountCode: "1101", debit: 4250000, credit: 0 },
      { accountCode: "1103", debit: 7500000, credit: 0 },
      { accountCode: "1104", debit: 6951000, credit: 0 },
      { accountCode: "6105", debit: 49000, credit: 0, memo: "MDR QRIS 0,7%" },
      { accountCode: "1105", debit: 3230000, credit: 0, memo: "Kasbon Pelanggan" },
      { accountCode: "4102", debit: 620000, credit: 0, memo: "Diskon Promo" },
      { accountCode: "4101", debit: 0, credit: 21500000 },
      { accountCode: "2102", debit: 0, credit: 1100000, memo: "PB1 / PPN Keluaran" },
      { accountCode: "5101", debit: 8450000, credit: 0, memo: "HPP Moving Average & BOM" },
      { accountCode: "1201", debit: 0, credit: 8450000 },
    ],
  },
];

interface FinanceState {
  taxEntityType: "individual" | "corporate";
  priorYtdGrossRevenue: number; // Akumulasi omzet Jan-Nov tahun berjalan
  accounts: FinancialAccount[];
  journals: JournalEntry[];
  expenses: ExpenseRecord[];
  assets: FixedAssetRecord[];
  payables: SupplierPayable[];

  setTaxEntityType: (type: "individual" | "corporate") => void;
  setPriorYtdGrossRevenue: (amt: number) => void;
  addFinancialAccount: (acc: Omit<FinancialAccount, "id">) => void;
  transferBetweenAccounts: (fromId: string, toId: string, amount: number, notes: string) => void;
  recordExpenseOrEquity: (rec: Omit<ExpenseRecord, "id">) => void;
  paySupplierAp: (apId: string, accountId: string, amount: number) => void;
  runMonthlyDepreciation: () => { count: number; totalDepreciation: number };
  addManualJournal: (entryDate: string, description: string, lines: JournalLine[]) => { ok: boolean; error?: string };
}

export const useFinanceStore = create<FinanceState>()(
  persist(
    (set, get) => ({
      taxEntityType: "individual",
      priorYtdGrossRevenue: 488000000, // Contoh mendekati threshold Rp500jt agar kalkulasi PPh Final 0.5% terlihat jelas
      accounts: INITIAL_ACCOUNTS,
      journals: INITIAL_JOURNALS,
      expenses: INITIAL_EXPENSES,
      assets: INITIAL_ASSETS,
      payables: INITIAL_PAYABLES,

      setTaxEntityType: (taxEntityType) => set({ taxEntityType }),
      setPriorYtdGrossRevenue: (priorYtdGrossRevenue) => set({ priorYtdGrossRevenue }),

      addFinancialAccount: (acc) =>
        set((state) => ({
          accounts: [...state.accounts, { ...acc, id: `fa-${Date.now()}` }],
        })),

      transferBetweenAccounts: (fromId, toId, amount, notes) => {
        if (fromId === toId || amount <= 0) return;
        const { accounts, journals } = get();
        const fromAcc = accounts.find((a) => a.id === fromId);
        const toAcc = accounts.find((a) => a.id === toId);
        if (!fromAcc || !toAcc) return;

        const nextAccounts = accounts.map((a) => {
          if (a.id === fromId) return { ...a, currentBalance: a.currentBalance - amount };
          if (a.id === toId) return { ...a, currentBalance: a.currentBalance + amount };
          return a;
        });

        const newJournal: JournalEntry = {
          id: `je-${Date.now()}`,
          entryNumber: `JRN-202612-${String(journals.length + 1).padStart(3, "0")}`,
          entryDate: new Date().toISOString().slice(0, 10),
          referenceType: "transfer",
          description: notes || `Transfer / Pencairan ${fromAcc.name} → ${toAcc.name}`,
          lines: [
            { accountCode: toAcc.coaCode, debit: amount, credit: 0, memo: toAcc.name },
            { accountCode: fromAcc.coaCode, debit: 0, credit: amount, memo: fromAcc.name },
          ],
        };

        set({
          accounts: nextAccounts,
          journals: [newJournal, ...journals],
        });
      },

      recordExpenseOrEquity: (rec) => {
        const { accounts, journals, expenses } = get();
        const targetAcc = accounts.find((a) => a.id === rec.accountId);
        if (!targetAcc || rec.amount <= 0) return;

        const isInjection = rec.entryKind === "capital_injection";
        const inflow = isInjection || rec.entryKind === "other_income";
        const nextAccounts = accounts.map((a) =>
          a.id === rec.accountId
            ? { ...a, currentBalance: new Decimal(a.currentBalance).plus(inflow ? rec.amount : -rec.amount).toNumber() }
            : a
        );

        const lines: JournalLine[] = inflow
          ? [
              { accountCode: targetAcc.coaCode, debit: rec.amount, credit: 0 },
              { accountCode: isInjection ? "3101" : "4201", debit: 0, credit: rec.amount },
            ]
          : [
              { accountCode: rec.entryKind === "prive" ? "3102" : rec.coaCode, debit: rec.amount, credit: 0 },
              { accountCode: targetAcc.coaCode, debit: 0, credit: rec.amount },
            ];

        const newJournal: JournalEntry = {
          id: `je-${Date.now()}`,
          entryNumber: `JRN-202612-${String(journals.length + 1).padStart(3, "0")}`,
          entryDate: rec.expenseDate,
          referenceType: rec.entryKind === "prive" ? "prive" : isInjection ? "capital" : "expense",
          description: rec.description,
          lines,
        };

        set({
          accounts: nextAccounts,
          expenses: [{ ...rec, id: `exp-${Date.now()}` }, ...expenses],
          journals: [newJournal, ...journals],
        });
      },

      paySupplierAp: (apId, accountId, amount) => {
        const { payables, accounts, journals } = get();
        const ap = payables.find((p) => p.id === apId);
        const acc = accounts.find((a) => a.id === accountId);
        if (!ap || !acc || amount <= 0) return;

        const applied = Math.min(amount, ap.originalAmount - ap.paidAmount);
        if (applied <= 0) return;

        const newJournal: JournalEntry = {
          id: `je-${Date.now()}`,
          entryNumber: `JRN-202612-${String(journals.length + 1).padStart(3, "0")}`,
          entryDate: new Date().toISOString().slice(0, 10),
          referenceType: "ap_payment",
          description: `Pelunasan Hutang Supplier ${ap.supplierName} (${ap.poNumber})`,
          lines: [
            { accountCode: "2101", debit: applied, credit: 0 },
            { accountCode: acc.coaCode, debit: 0, credit: applied },
          ],
        };

        set({
          payables: payables.map((p) =>
            p.id === apId ? { ...p, paidAmount: p.paidAmount + applied } : p
          ),
          accounts: accounts.map((a) =>
            a.id === accountId ? { ...a, currentBalance: a.currentBalance - applied } : a
          ),
          journals: [newJournal, ...journals],
        });
      },

      runMonthlyDepreciation: () => {
        const { assets, journals } = get();
        const currentMonth = "2026-12";
        let count = 0;
        let totalDep = new Decimal(0);

        const nextAssets = assets.map((a) => {
          if (a.lastDepreciatedMonth === currentMonth) return a;
          const maxDep = new Decimal(a.acquisitionCost).minus(a.salvageValue);
          const remaining = maxDep.minus(a.accumulatedDepreciation);
          if (remaining.lte(0)) return a;

          const monthly = maxDep.div(a.usefulLifeMonths).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
          const applied = Decimal.min(monthly, remaining);
          count += 1;
          totalDep = totalDep.plus(applied);

          return {
            ...a,
            accumulatedDepreciation: new Decimal(a.accumulatedDepreciation).plus(applied).toNumber(),
            lastDepreciatedMonth: currentMonth,
          };
        });

        if (count === 0) return { count: 0, totalDepreciation: 0 };

        const depAmt = totalDep.toNumber();
        const newJournal: JournalEntry = {
          id: `je-${Date.now()}`,
          entryNumber: `JRN-202612-${String(journals.length + 1).padStart(3, "0")}`,
          entryDate: "2026-12-31",
          referenceType: "depreciation",
          description: `Penyusutan Aset Tetap Otomatis Bulan ${currentMonth} (${count} Aset)`,
          lines: [
            { accountCode: "6106", debit: depAmt, credit: 0 },
            { accountCode: "1309", debit: 0, credit: depAmt },
          ],
        };

        set({
          assets: nextAssets,
          journals: [newJournal, ...journals],
        });

        return { count, totalDepreciation: depAmt };
      },

      addManualJournal: (entryDate, description, lines) => {
        const validLines = lines.filter((l) => l.debit > 0 || l.credit > 0);
        if (validLines.length < 2) {
          return { ok: false, error: "Jurnal wajib memiliki minimal 2 baris (Debit & Kredit)." };
        }
        const totalDr = validLines.reduce((s, l) => s.plus(l.debit), new Decimal(0));
        const totalCr = validLines.reduce((s, l) => s.plus(l.credit), new Decimal(0));

        if (!totalDr.equals(totalCr)) {
          return {
            ok: false,
            error: `Jurnal tidak seimbang! Total Debit (${totalDr.toNumber().toLocaleString("id-ID")}) ≠ Total Kredit (${totalCr.toNumber().toLocaleString("id-ID")}).`,
          };
        }

        const { journals } = get();
        const newEntry: JournalEntry = {
          id: `je-${Date.now()}`,
          entryNumber: `JRN-202612-${String(journals.length + 1).padStart(3, "0")}`,
          entryDate,
          referenceType: "manual",
          description,
          lines: validLines,
        };

        set({ journals: [newEntry, ...journals] });
        return { ok: true };
      },
    }),
    {
      name: "lumapos-finance-storage",
      storage: createScopedStorage("business", { demoOnly: true }),
    }
  )
);

// ============================================================================
// PURE SAK EMKM ACCOUNTING AGGREGATOR (Trial Balance, P&L, Balance Sheet, Cash Flow, Equity, PPh)
// ============================================================================
export function computeSakEmkmStatements(
  journals: JournalEntry[],
  taxEntityType: "individual" | "corporate",
  priorYtdGrossRevenue: number
) {
  const debitMap: Record<string, Decimal> = {};
  const creditMap: Record<string, Decimal> = {};

  for (const coa of SAK_EMKM_COA) {
    debitMap[coa.code] = new Decimal(0);
    creditMap[coa.code] = new Decimal(0);
  }

  for (const je of journals) {
    for (const ln of je.lines) {
      debitMap[ln.accountCode] = (debitMap[ln.accountCode] ?? new Decimal(0)).plus(ln.debit);
      creditMap[ln.accountCode] = (creditMap[ln.accountCode] ?? new Decimal(0)).plus(ln.credit);
    }
  }

  const trialBalance = SAK_EMKM_COA.map((coa) => {
    const dr = debitMap[coa.code] ?? new Decimal(0);
    const cr = creditMap[coa.code] ?? new Decimal(0);
    const ending = coa.normalBalance === "debit" ? dr.minus(cr) : cr.minus(dr);
    return {
      ...coa,
      totalDebit: dr.toNumber(),
      totalCredit: cr.toNumber(),
      endingBalance: ending.toNumber(),
    };
  });

  const bal = (code: string) =>
    trialBalance.find((t) => t.code === code)?.endingBalance ?? 0;

  // 1. Laba Rugi (Profit & Loss SAK EMKM)
  const grossSales = bal("4101");
  const salesDiscounts = bal("4102");
  const salesReturns = bal("4103");
  const netSales = grossSales - salesDiscounts - salesReturns;
  const cogs = bal("5101");
  const grossProfit = netSales - cogs;
  const gpmPct = netSales > 0 ? Number(((grossProfit / netSales) * 100).toFixed(1)) : 0;

  const opexAccounts = trialBalance.filter((t) => t.category === "expense" && t.endingBalance !== 0);
  const totalOpex = opexAccounts.reduce((s, a) => s + a.endingBalance, 0);
  const otherRevenue = bal("4201");
  const taxExpense = bal("6201");
  const netProfit = grossProfit + otherRevenue - totalOpex - taxExpense;
  const npmPct = netSales > 0 ? Number(((netProfit / netSales) * 100).toFixed(1)) : 0;

  // 2. Neraca (Balance Sheet)
  const currentAssets =
    bal("1101") + bal("1102") + bal("1103") + bal("1104") + bal("1105") + bal("1201");
  const fixedAssetsGross = bal("1301");
  const accumDep = bal("1309");
  const fixedAssetsNet = fixedAssetsGross - accumDep;
  const totalAssets = currentAssets + fixedAssetsNet;

  const totalLiabilities = bal("2101") + bal("2102") + bal("2103") + bal("2104");

  const paidInCapital = bal("3101");
  const retainedEarnings = bal("3103");
  const prive = bal("3102");
  const endingEquity = paidInCapital + retainedEarnings + netProfit - prive;

  const totalLiabilitiesAndEquity = totalLiabilities + endingEquity;
  const balanceSheetDiff = Number((totalAssets - totalLiabilitiesAndEquity).toFixed(2));

  // 3. Arus Kas (Cash Flow Statement — 3 Aktivitas)
  // Demo uses the same cash, bank and activity codes as public.cash_activity.
  let operatingIn = new Decimal(0);
  let operatingOut = new Decimal(0);
  let investing = new Decimal(0);
  let financing = new Decimal(0);
  for (const { lines } of journals) {
    const amount = lines.reduce((net, line) => ["1101", "1102", "1103"].includes(line.accountCode)
      ? net.plus(line.debit).minus(line.credit) : net, new Decimal(0));
    if (lines.some(l => ["1301", "1302", "1303"].includes(l.accountCode))) investing = investing.plus(amount);
    else if (lines.some(l => ["3101", "3102"].includes(l.accountCode))) financing = financing.plus(amount);
    else if (amount.gt(0)) operatingIn = operatingIn.plus(amount);
    else operatingOut = operatingOut.minus(amount);
  }
  const operating = operatingIn.minus(operatingOut);

  // 4. Estimasi PPh Final UMKM 0,5% (PP No. 55/2022)
  const ytdGrossRevenue = priorYtdGrossRevenue + grossSales;
  const taxablePeriodRevenue =
    taxEntityType === "individual"
      ? Math.min(grossSales, Math.max(0, ytdGrossRevenue - 500_000_000))
      : grossSales;
  const estimatedPphFinal = Math.round(taxablePeriodRevenue * 0.005);

  const tbTotalDebit = trialBalance.reduce((s, r) => s + r.totalDebit, 0);
  const tbTotalCredit = trialBalance.reduce((s, r) => s + r.totalCredit, 0);

  return {
    trialBalance,
    tbTotalDebit,
    tbTotalCredit,
    isJournalBalanced: Math.abs(tbTotalDebit - tbTotalCredit) < 0.01,
    pnl: {
      grossSales,
      salesDiscounts,
      salesReturns,
      netSales,
      cogs,
      grossProfit,
      gpmPct,
      opexAccounts,
      totalOpex,
      otherRevenue,
      taxExpense,
      netProfit,
      npmPct,
    },
    balanceSheet: {
      cashAndBank: bal("1101") + bal("1102") + bal("1103"),
      settlementReceivable: bal("1104"),
      customerReceivable: bal("1105"),
      inventory: bal("1201"),
      currentAssets,
      fixedAssetsGross,
      accumDep,
      fixedAssetsNet,
      totalAssets,
      apSupplier: bal("2101"),
      taxPayable: bal("2102") + bal("2104"),
      otherPayable: bal("2103"),
      totalLiabilities,
      paidInCapital,
      retainedEarnings,
      currentNetProfit: netProfit,
      prive,
      endingEquity,
      totalLiabilitiesAndEquity,
      isBalanced: Math.abs(balanceSheetDiff) < 0.01,
      diff: balanceSheetDiff,
    },
    cashFlow: {
      operatingIn: operatingIn.toNumber(),
      operatingOut: operatingOut.toNumber(),
      netOperating: operating.toNumber(),
      netInvesting: investing.toNumber(),
      netFinancing: financing.toNumber(),
      netChange: operating.plus(investing).plus(financing).toNumber(),
    },
    taxEstimate: {
      taxEntityType,
      priorYtdGrossRevenue,
      periodGrossRevenue: grossSales,
      ytdGrossRevenue,
      taxablePeriodRevenue,
      estimatedPphFinal,
    },
  };
}
