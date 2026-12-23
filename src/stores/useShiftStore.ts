import { create } from "zustand";
import { persist } from "zustand/middleware";
import { createScopedStorage } from "@/lib/storage/tenantStorage";

export type CashLogType = "cash_in" | "petty_cash_out" | "cash_drop";

export interface ShiftCashLog {
  id: string;
  logType: CashLogType;
  categoryLabel: string;
  coaCode: string;
  amount: number;
  notes: string;
  receiptFileName?: string;
  createdAt: string;
}

export interface ShiftOrderRecord {
  id: string;
  invoiceNumber: string;
  orderType: "retail" | "dine_in" | "takeaway" | "ojol" | "service";
  paymentMethod: "cash" | "qris" | "bank_transfer" | "kasbon";
  itemsSummary: string;
  itemCount: number;
  netAmount: number;
  paidAmount: number;
  changeAmount: number;
  reprintCount: number;
  status: "completed" | "void_pending" | "voided";
  voidReason?: string;
  voidDisposition?: "restock" | "write_off";
  createdAt: string;
}

export interface BlindClosingResult {
  closedAt: string;
  openingCash: number;
  cashSales: number;
  cashIn: number;
  cashOut: number;
  expectedCash: number;
  actualCash: number;
  variance: number;
  notes?: string;
}

interface ShiftState {
  shiftId: string | null;
  status: "open" | "closed";
  outletName: string;
  cashierName: string;
  openingCash: number;
  openedAt: string | null;
  selfieFileName: string | null;
  geofenceVerified: boolean;
  cashLogs: ShiftCashLog[];
  orders: ShiftOrderRecord[];
  lastClosingResult: BlindClosingResult | null;

  openShift: (params: {
    openingCash: number;
    selfieFileName?: string | null;
    geofenceVerified?: boolean;
  }) => void;
  addCashLog: (log: Omit<ShiftCashLog, "id" | "createdAt">) => void;
  recordOrder: (order: Omit<ShiftOrderRecord, "id" | "reprintCount" | "status" | "createdAt">) => void;
  incrementReprint: (orderId: string) => void;
  requestVoidOrder: (
    orderId: string,
    reason: string,
    disposition: "restock" | "write_off"
  ) => void;
  finalizeBlindClosing: (actualCash: number, notes?: string) => BlindClosingResult;
}

const INITIAL_DEMO_ORDERS: ShiftOrderRecord[] = [
  {
    id: "ord-demo-1",
    invoiceNumber: "INV-CBG1-20261219-A482",
    orderType: "dine_in",
    paymentMethod: "qris",
    itemsSummary: "2x Iced Matcha Oat Latte, 1x Butter Croissant",
    itemCount: 3,
    netAmount: 96800,
    paidAmount: 96800,
    changeAmount: 0,
    reprintCount: 0,
    status: "completed",
    createdAt: "18:42",
  },
  {
    id: "ord-demo-2",
    invoiceNumber: "INV-CBG1-20261219-A481",
    orderType: "retail",
    paymentMethod: "cash",
    itemsSummary: "6x Air Mineral 600ml, 1x Kopi Susu Gula Aren",
    itemCount: 7,
    netAmount: 50600,
    paidAmount: 100000,
    changeAmount: 49400,
    reprintCount: 1,
    status: "completed",
    createdAt: "18:15",
  },
  {
    id: "ord-demo-3",
    invoiceNumber: "INV-CBG1-20261219-A480",
    orderType: "service",
    paymentMethod: "cash",
    itemsSummary: "1x Jasa Laundry Express 3kg",
    itemCount: 1,
    netAmount: 49500,
    paidAmount: 50000,
    changeAmount: 500,
    reprintCount: 0,
    status: "completed",
    createdAt: "17:50",
  },
];

const INITIAL_CASH_LOGS: ShiftCashLog[] = [
  {
    id: "log-demo-1",
    logType: "petty_cash_out",
    categoryLabel: "Utilitas & Perlengkapan",
    coaCode: "6103",
    amount: 35000,
    notes: "Beli es batu kristal 2 karung untuk bar",
    receiptFileName: "nota-es-batu.jpg",
    createdAt: "16:20",
  },
];

export const useShiftStore = create<ShiftState>()(
  persist(
    (set, get) => ({
      shiftId: "SHIFT-04",
      status: "open",
      outletName: "Cabang Pusat",
      cashierName: "Kasir Rina",
      openingCash: 500000,
      openedAt: "19 Des 2026, 09:00 WIB",
      selfieFileName: "checkin-rina-0900.jpg",
      geofenceVerified: true,
      cashLogs: INITIAL_CASH_LOGS,
      orders: INITIAL_DEMO_ORDERS,
      lastClosingResult: null,

      openShift: ({ openingCash, selfieFileName = null, geofenceVerified = true }) =>
        set({
          shiftId: `SHIFT-${Math.floor(10 + Math.random() * 89)}`,
          status: "open",
          openingCash,
          openedAt: new Date().toLocaleString("id-ID", {
            day: "2-digit",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          }),
          selfieFileName,
          geofenceVerified,
          cashLogs: [],
          orders: [],
          lastClosingResult: null,
        }),

      addCashLog: (log) =>
        set((state) => ({
          cashLogs: [
            {
              ...log,
              id: `log-${Date.now()}`,
              createdAt: new Date().toLocaleTimeString("id-ID", {
                hour: "2-digit",
                minute: "2-digit",
              }),
            },
            ...state.cashLogs,
          ],
        })),

      recordOrder: (order) =>
        set((state) => ({
          orders: [
            {
              ...order,
              id: `ord-${Date.now()}`,
              reprintCount: 0,
              status: "completed",
              createdAt: new Date().toLocaleTimeString("id-ID", {
                hour: "2-digit",
                minute: "2-digit",
              }),
            },
            ...state.orders,
          ],
        })),

      incrementReprint: (orderId) =>
        set((state) => ({
          orders: state.orders.map((o) =>
            o.id === orderId ? { ...o, reprintCount: o.reprintCount + 1 } : o
          ),
        })),

      requestVoidOrder: (orderId, reason, disposition) =>
        set((state) => ({
          orders: state.orders.map((o) =>
            o.id === orderId
              ? {
                  ...o,
                  status: "void_pending",
                  voidReason: reason,
                  voidDisposition: disposition,
                }
              : o
          ),
        })),

      finalizeBlindClosing: (actualCash, notes) => {
        const { openingCash, orders, cashLogs } = get();
        const cashSales = orders
          .filter((o) => o.paymentMethod === "cash" && o.status !== "voided")
          .reduce((sum, o) => sum + o.netAmount, 0);
        const cashIn = cashLogs
          .filter((l) => l.logType === "cash_in")
          .reduce((sum, l) => sum + l.amount, 0);
        const cashOut = cashLogs
          .filter((l) => l.logType === "petty_cash_out" || l.logType === "cash_drop")
          .reduce((sum, l) => sum + l.amount, 0);

        const expectedCash = openingCash + cashSales + cashIn - cashOut;
        const variance = actualCash - expectedCash;

        const result: BlindClosingResult = {
          closedAt: new Date().toLocaleString("id-ID", {
            day: "2-digit",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          }),
          openingCash,
          cashSales,
          cashIn,
          cashOut,
          expectedCash,
          actualCash,
          variance,
          notes,
        };

        set({
          status: "closed",
          lastClosingResult: result,
        });

        return result;
      },
    }),
    {
      name: "lumapos-shift-storage",
      storage: createScopedStorage("user", { demoOnly: true }),
    }
  )
);
