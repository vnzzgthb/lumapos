'use client';

import Decimal from "decimal.js";
import { create } from "zustand";
import { useQuery } from "@tanstack/react-query";
import { lumaposApi } from "@/lib/api/client";
import { isDemoPreviewEnabled } from "@/lib/utils";
import {
  SAK_EMKM_COA,
  type AccountCategory,
  type JournalEntry,
} from "@/stores/useFinanceStore";

interface OwnerFilterState {
  selectedOutletId: string;
  startDate: string;
  endDate: string;
  today: string;
  followMonth: boolean;
  setSelectedOutletId: (outletId: string) => void;
  setDateRange: (startDate: string, endDate: string) => void;
  selectMonth: (month: string) => void;
  syncToday: (now: Date) => void;
}

const wib = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" });
export function monthPeriod(month: string) {
  const [year, number] = month.split("-").map(Number);
  return {
    startDate: month + "-01",
    endDate: new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10),
  };
}

export const useOwnerFilterStore = create<OwnerFilterState>((set, get) => {
  const today = wib.format(new Date());
  return {
    selectedOutletId: "",
    today,
    followMonth: true,
    startDate: today.slice(0, 7) + "-01",
    endDate: today,
    setSelectedOutletId: (selectedOutletId) => set({ selectedOutletId }),
    setDateRange: (start, end) => set({
      startDate: start <= end ? start : end, endDate: start <= end ? end : start, followMonth: false,
    }),
    selectMonth: (month) => {
      const today = get().today;
      if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month) || month > today.slice(0, 7)) return;
      const followMonth = month === today.slice(0, 7);
      set({ ...(followMonth ? { startDate: month + "-01", endDate: today } : monthPeriod(month)), followMonth });
    },
    syncToday: (now) => {
      const today = wib.format(now);
      if (today === get().today) return;
      set(get().followMonth ? { today, startDate: today.slice(0, 7) + "-01", endDate: today } : { today });
    },
  };
});

export interface LiveOutletRow {
  id: string;
  name: string;
  code: string;
  phone?: string | null;
  address: string | null;
  receipt_footer?: string | null;
  google_review_url?: string | null;
  qris_image_path?: string | null;
  receipt_logo_path?: string | null;
  tax_rate: string | number;
  tax_inclusive: boolean;
  service_charge_rate: string | number;
  enabled_modes: string[];
  geofence_enabled: boolean;
  geofence_lat?: number | null;
  geofence_lng?: number | null;
  geofence_radius_m: number;
  shift_start_time?: string | null;
  late_tolerance_minutes?: number | null;
  late_penalty_amount?: string | number | null;
  is_active: boolean;
}

export interface LiveStaffPayload {
  periodMonth?: string;
  business?: {
    id: string;
    name: string;
    store_code: string | null;
  } | null;
  quotas?: {
    maxOutlets: number;
    maxStaff: number;
  };
  outlets: LiveOutletRow[];
  staffMemberships: {
    id: string;
    outlet_id: string | null;
    outlet_name: string | null;
    user_id: string;
    full_name: string | null;
    email: string | null;
    role: "owner" | "co_owner_finance" | "outlet_manager" | "cashier" | "warehouse_staff";
    max_discount_pct: string | number;
    base_salary: string | number;
    is_active: boolean;
    has_pin?: boolean;
    last_login_at?: string | null;
    active_sessions_count?: number;
    shifts_this_month?: number;
    is_on_shift?: boolean;
    last_shift_opened_at?: string | null;
    last_selfie_path?: string | null;
    last_checkin_lat?: number | null;
    last_checkin_lng?: number | null;
    auto_shortage_deduction?: string | number;
    auto_late_deduction?: string | number;
    late_shifts_count?: number;
    manual_deductions?: string | number;
    accrued_commission?: string | number;
    created_at: string;
  }[];
  shiftLogs?: {
    id: string;
    outlet_id: string;
    outlet_name: string | null;
    cashier_id: string;
    cashier_name: string;
    status: "open" | "closed";
    opening_cash: string | number;
    expected_cash: string | number | null;
    actual_cash: string | number | null;
    cash_variance: string | number | null;
    variance_waived: boolean;
    variance_resolution?: { action: string; reason: string; at: string } | null;
    checkin_selfie_path: string | null;
    checkin_lat: number | null;
    checkin_lng: number | null;
    notes: string | null;
    opened_at: string;
    closed_at: string | null;
    late_minutes?: number;
  }[];
  payrollAdjustments?: {
    id: string;
    staff_membership_id: string;
    user_id: string;
    period_month: string;
    adjustment_type: "deduction" | "bonus" | "commission";
    amount: string | number;
    reason: string;
    created_at: string;
    staff_name: string;
  }[];
  invitations: {
    id: string;
    outlet_id: string | null;
    outlet_name: string | null;
    email: string;
    role: "owner" | "co_owner_finance" | "outlet_manager" | "cashier" | "warehouse_staff";
    max_discount_pct: string | number;
    status: "pending" | "accepted" | "revoked" | "expired";
    created_at: string;
  }[];
}

export interface LiveAccountingResponse {
  integrity?: {
    sales: number;
    saleIssues: number;
    example: string | null;
    missingMoves: number;
    stockIssues: number;
    cashIssues: number;
    unallocated: number;
    journalIssues: number;
    profit: string;
  };
  journal_count?: number;
  cash_flow?: {
    operating_in: string | number;
    operating_out: string | number;
    net_investing: string | number;
    net_financing: string | number;
  };
  trial_balance?: {
    line_count: number;
    code: string;
    name: string;
    category: AccountCategory;
    normal_balance: "debit" | "credit";
    total_debit: string | number;
    total_credit: string | number;
    ending_balance: string | number;
  }[];
  pph_final_umkm_estimate?: {
    tax_entity_type: "individual" | "corporate";
    ytd_gross_revenue: string | number;
    period_gross_revenue: string | number;
    taxable_revenue_period: string | number;
    estimated_pph_final_0_5_pct: string | number;
  };
  journals?: {
    id: string;
    entry_number: string;
    entry_date: string;
    reference_type: JournalEntry["referenceType"];
    description: string;
    lines: {
      accountCode: string;
      debit: string | number;
      credit: string | number;
      memo?: string | null;
    }[];
  }[];
}

export function useOwnerSession() {
  const demoMode = isDemoPreviewEnabled();
  const meQuery = useQuery({
    queryKey: ["auth-me"],
    queryFn: lumaposApi.getMe,
    staleTime: 60_000,
  });

  return {
    demoMode,
    me: meQuery.data,
    meLoading: meQuery.isLoading,
  };
}

export function computeLiveSakEmkmStatements(
  live: LiveAccountingResponse | undefined,
  overrideTaxType?: "individual" | "corporate",
  extraPriorYtd = 0
) {
  const rowMap = new Map((live?.trial_balance ?? []).map((r) => [r.code, r]));

  const accounts = live?.trial_balance?.length
    ? live.trial_balance.map(({ code, name, category, normal_balance }) => ({
        code, name, category, normalBalance: normal_balance,
      }))
    : SAK_EMKM_COA;
  const trialBalance = accounts.map((coa) => {
    const dbRow = rowMap.get(coa.code);
    const totalDebit = new Decimal(dbRow?.total_debit ?? 0);
    const totalCredit = new Decimal(dbRow?.total_credit ?? 0);
    const endingBalance =
      dbRow !== undefined
        ? new Decimal(dbRow.ending_balance ?? 0)
        : coa.normalBalance === "debit"
        ? totalDebit.minus(totalCredit)
        : totalCredit.minus(totalDebit);
    return {
      ...coa,
      totalDebit: totalDebit.toNumber(),
      totalCredit: totalCredit.toNumber(),
      endingBalance: endingBalance.toNumber(),
    };
  });

  const bal = (code: string) => new Decimal(trialBalance.find((t) => t.code === code)?.endingBalance ?? 0);

  const grossSales = bal("4101");
  const salesDiscounts = bal("4102");
  const salesReturns = bal("4103");
  const netSales = grossSales.minus(salesDiscounts).minus(salesReturns);
  const cogs = bal("5101");
  const grossProfit = netSales.minus(cogs);
  const gpmPct = netSales.gt(0)
    ? Number(grossProfit.div(netSales).times(100).toFixed(1))
    : 0;

  const opexAccounts = trialBalance.filter((t) => t.category === "expense" && t.endingBalance !== 0);
  const totalOpex = opexAccounts.reduce((s, a) => s.plus(a.endingBalance), new Decimal(0));
  const otherRevenue = bal("4201");
  const taxExpense = bal("6201");
  const netProfit = grossProfit.plus(otherRevenue).minus(totalOpex).minus(taxExpense);
  const npmPct = netSales.gt(0)
    ? Number(netProfit.div(netSales).times(100).toFixed(1))
    : 0;

  const currentAssets = bal("1101")
    .plus(bal("1102"))
    .plus(bal("1103"))
    .plus(bal("1104"))
    .plus(bal("1105"))
    .plus(bal("1201"));
  const fixedAssetsGross = bal("1301");
  const accumDep = bal("1309");
  const fixedAssetsNet = fixedAssetsGross.minus(accumDep);
  const totalAssets = currentAssets.plus(fixedAssetsNet);

  const totalLiabilities = bal("2101").plus(bal("2102")).plus(bal("2103")).plus(bal("2104"));
  const paidInCapital = bal("3101");
  const retainedEarnings = bal("3103");
  const prive = bal("3102");
  const endingEquity = paidInCapital.plus(retainedEarnings).plus(netProfit).minus(prive);
  const totalLiabilitiesAndEquity = totalLiabilities.plus(endingEquity);
  const balanceSheetDiff = totalAssets.minus(totalLiabilitiesAndEquity);

  // Period totals from the same cash journal entries as the dashboard.
  const cashOperatingIn = new Decimal(live?.cash_flow?.operating_in ?? 0);
  const cashOperatingOut = new Decimal(live?.cash_flow?.operating_out ?? 0);
  const netCashOperating = cashOperatingIn.minus(cashOperatingOut);
  const netCashInvesting = new Decimal(live?.cash_flow?.net_investing ?? 0);
  const netCashFinancing = new Decimal(live?.cash_flow?.net_financing ?? 0);

  const dbTax = live?.pph_final_umkm_estimate;
  const taxEntityType = overrideTaxType ?? dbTax?.tax_entity_type ?? "individual";
  const dbYtd = new Decimal(dbTax?.ytd_gross_revenue ?? grossSales);
  const safeExtraPrior = Decimal.max(0, new Decimal(Number.isFinite(extraPriorYtd) ? extraPriorYtd : 0));
  // Tambahkan omzet eksternal YTD sebelumnya di atas YTD LumaPOS agar tidak diabaikan
  const ytdGrossRevenue = dbYtd.plus(safeExtraPrior);
  const taxablePeriodRevenue =
    taxEntityType === "individual"
      ? Decimal.min(grossSales, Decimal.max(0, ytdGrossRevenue.minus(500_000_000)))
      : grossSales;
  const estimatedPphFinal = taxablePeriodRevenue.times(0.005).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);

  const tbTotalDebit = trialBalance.reduce((s, r) => s.plus(r.totalDebit), new Decimal(0));
  const tbTotalCredit = trialBalance.reduce((s, r) => s.plus(r.totalCredit), new Decimal(0));

  return {
    trialBalance,
    tbTotalDebit: tbTotalDebit.toNumber(),
    tbTotalCredit: tbTotalCredit.toNumber(),
    isJournalBalanced: tbTotalDebit.minus(tbTotalCredit).abs().lt(0.01),
    pnl: {
      grossSales: grossSales.toNumber(),
      salesDiscounts: salesDiscounts.toNumber(),
      salesReturns: salesReturns.toNumber(),
      netSales: netSales.toNumber(),
      cogs: cogs.toNumber(),
      grossProfit: grossProfit.toNumber(),
      gpmPct,
      opexAccounts,
      totalOpex: totalOpex.toNumber(),
      otherRevenue: otherRevenue.toNumber(),
      taxExpense: taxExpense.toNumber(),
      netProfit: netProfit.toNumber(),
      npmPct,
    },
    balanceSheet: {
      cashAndBank: bal("1101").plus(bal("1102")).plus(bal("1103")).toNumber(),
      settlementReceivable: bal("1104").toNumber(),
      customerReceivable: bal("1105").toNumber(),
      inventory: bal("1201").toNumber(),
      currentAssets: currentAssets.toNumber(),
      fixedAssetsGross: fixedAssetsGross.toNumber(),
      accumDep: accumDep.toNumber(),
      fixedAssetsNet: fixedAssetsNet.toNumber(),
      totalAssets: totalAssets.toNumber(),
      apSupplier: bal("2101").toNumber(),
      taxPayable: bal("2102").plus(bal("2104")).toNumber(),
      otherPayable: bal("2103").toNumber(),
      totalLiabilities: totalLiabilities.toNumber(),
      paidInCapital: paidInCapital.toNumber(),
      retainedEarnings: retainedEarnings.toNumber(),
      currentNetProfit: netProfit.toNumber(),
      prive: prive.toNumber(),
      endingEquity: endingEquity.toNumber(),
      totalLiabilitiesAndEquity: totalLiabilitiesAndEquity.toNumber(),
      isBalanced: balanceSheetDiff.abs().lt(0.01),
      diff: Number(balanceSheetDiff.toFixed(2)),
    },
    cashFlow: {
      operatingIn: cashOperatingIn.toNumber(),
      operatingOut: cashOperatingOut.toNumber(),
      netOperating: netCashOperating.toNumber(),
      netInvesting: netCashInvesting.toNumber(),
      netFinancing: netCashFinancing.toNumber(),
      netChange: netCashOperating.plus(netCashInvesting).plus(netCashFinancing).toNumber(),
    },
    taxEstimate: {
      taxEntityType,
      priorYtdGrossRevenue: Decimal.max(0, ytdGrossRevenue.minus(grossSales)).toNumber(),
      periodGrossRevenue: grossSales.toNumber(),
      ytdGrossRevenue: ytdGrossRevenue.toNumber(),
      taxablePeriodRevenue: taxablePeriodRevenue.toNumber(),
      estimatedPphFinal: estimatedPphFinal.toNumber(),
    },
  };
}
