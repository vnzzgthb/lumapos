import { create } from "zustand";
import { persist } from "zustand/middleware";
import Decimal from "decimal.js";
import { createScopedStorage } from "@/lib/storage/tenantStorage";

// --- F&B TABLES ---
export type TableStatus = "available" | "occupied" | "awaiting_payment";

export interface OutletTable {
  id: string;
  tableNumber: string;
  zone: "Indoor" | "Outdoor" | "VIP";
  capacity: number;
  status: TableStatus;
  guestCount: number;
  orderLabel?: string;
  estimatedTotal: number;
  occupiedSince?: string;
}

// --- SERVICE JOB BOARD ---
export type JobStatus = "queued" | "in_progress" | "completed" | "picked_up";

export interface ServiceJobOrder {
  id: string;
  jobNumber: string;
  customerName: string;
  phoneWa: string;
  serviceName: string;
  objectLabel: string; // Plat nomor / Berat cucian / Seri perangkat
  assignedStaff: string;
  commissionPct: number;
  amount: number;
  status: JobStatus;
  estimatedDone: string;
  waNotified: boolean;
  createdAt: string;
}

// --- RECEIVABLES (KASBON) ---
export interface CustomerReceivable {
  id: string;
  customerName: string;
  phoneWa: string;
  invoiceNumber: string;
  creditLimit: number;
  originalAmount: number;
  paidAmount: number;
  dueDate: string;
  isOverdue: boolean;
  paymentHistory: {
    id: string;
    date: string;
    amount: number;
    method: "cash" | "qris" | "bank_transfer";
  }[];
}

// --- INVENTORY, BATCHES, TRANSFERS, OPNAME ---
export interface InventoryItem {
  id: string;
  sku: string;
  name: string;
  outlet: string;
  unit: string;
  qtyOnHand: number;
  reorderPoint: number;
  avgCost: number;
  batchNo: string;
  expiryDate?: string; // YYYY-MM-DD
  daysToExpiry?: number;
}

export interface StockTransferRecord {
  id: string;
  transferNumber: string;
  fromOutlet: string;
  toOutlet: string;
  itemName: string;
  qtySent: number;
  unit: string;
  status: "draft" | "in_transit" | "received";
  createdAt: string;
}

export interface StockOpnameRecord {
  id: string;
  opnameNumber: string;
  outlet: string;
  status: "pending_approval" | "completed";
  totalVarianceValue: number;
  itemsCount: number;
  conductedAt: string;
}

// --- PURCHASE ORDERS & SUPPLIERS ---
export interface SupplierItem {
  id: string;
  name: string;
  contactPerson: string;
  phoneWa: string;
  paymentTermsDays: number;
  totalOrders: number;
}

export interface PurchaseOrderLine {
  productId: string;
  sku: string;
  name: string;
  unit: string;
  conversionFactor: number;
  qtyOrdered: number;
  unitBuyPrice: number;
}

export interface PurchaseOrderRecord {
  id: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  outlet: string;
  paymentType: "cash" | "credit";
  status: "ordered" | "received";
  orderDate: string;
  dueDate: string;
  landedCost: number;
  items: PurchaseOrderLine[];
}

interface OperationsState {
  // POS Modules
  tables: OutletTable[];
  jobs: ServiceJobOrder[];
  receivables: CustomerReceivable[];
  // Owner Modules
  inventory: InventoryItem[];
  transfers: StockTransferRecord[];
  opnames: StockOpnameRecord[];
  suppliers: SupplierItem[];
  purchaseOrders: PurchaseOrderRecord[];

  // Actions: Tables
  updateTableStatus: (id: string, status: TableStatus, details?: Partial<OutletTable>) => void;
  moveTable: (fromId: string, toId: string) => void;
  mergeTables: (sourceId: string, targetId: string) => void;

  // Actions: Service Jobs
  addServiceJob: (job: Omit<ServiceJobOrder, "id" | "jobNumber" | "status" | "waNotified" | "createdAt">) => void;
  advanceJobStatus: (id: string, status: JobStatus) => void;
  markJobWaNotified: (id: string) => void;

  // Actions: Receivables
  recordReceivablePayment: (id: string, amount: number, method: "cash" | "qris" | "bank_transfer") => void;

  // Actions: Inventory & Opname
  createTransfer: (t: Omit<StockTransferRecord, "id" | "transferNumber" | "status" | "createdAt">) => void;
  advanceTransferStatus: (id: string, nextStatus: "in_transit" | "received") => void;
  submitStockOpname: (counts: Record<string, number>, notes?: string) => { varianceValue: number; opnameNumber: string };

  // Actions: Purchases
  createPurchaseOrder: (po: Omit<PurchaseOrderRecord, "id" | "poNumber" | "status">) => void;
  receivePurchaseOrder: (poId: string, landedCost: number) => { totalCapitalized: number; updatedItems: number };
}

const INITIAL_TABLES: OutletTable[] = [
  { id: "t-1", tableNumber: "A-01", zone: "Indoor", capacity: 2, status: "occupied", guestCount: 2, orderLabel: "Kak Nadia", estimatedTotal: 96800, occupiedSince: "19:15" },
  { id: "t-2", tableNumber: "A-02", zone: "Indoor", capacity: 4, status: "available", guestCount: 0, estimatedTotal: 0 },
  { id: "t-3", tableNumber: "A-03", zone: "Indoor", capacity: 4, status: "awaiting_payment", guestCount: 3, orderLabel: "Grup Dimas", estimatedTotal: 214500, occupiedSince: "18:40" },
  { id: "t-4", tableNumber: "A-04", zone: "Indoor", capacity: 2, status: "available", guestCount: 0, estimatedTotal: 0 },
  { id: "t-5", tableNumber: "B-01", zone: "Outdoor", capacity: 4, status: "occupied", guestCount: 4, orderLabel: "Meja B-01", estimatedTotal: 162000, occupiedSince: "19:30" },
  { id: "t-6", tableNumber: "B-02", zone: "Outdoor", capacity: 6, status: "available", guestCount: 0, estimatedTotal: 0 },
  { id: "t-7", tableNumber: "VIP-1", zone: "VIP", capacity: 8, status: "occupied", guestCount: 6, orderLabel: "Meeting UMKM", estimatedTotal: 485000, occupiedSince: "18:55" },
  { id: "t-8", tableNumber: "VIP-2", zone: "VIP", capacity: 8, status: "available", guestCount: 0, estimatedTotal: 0 },
];

const INITIAL_JOBS: ServiceJobOrder[] = [
  { id: "j-1", jobNumber: "JOB-2612-018", customerName: "Budi Santoso", phoneWa: "6281234567890", serviceName: "Laundry Express 3kg + Setrika Uap", objectLabel: "3.2 Kg • Parfum Sakura", assignedStaff: "Staf Ayu", commissionPct: 10, amount: 45000, status: "queued", estimatedDone: "Besok 10:00", waNotified: false, createdAt: "19:20" },
  { id: "j-2", jobNumber: "JOB-2612-017", customerName: "Raka Pratama", phoneWa: "6281298765432", serviceName: "Servis Berkala + Ganti Oli", objectLabel: "BH 4291 XY • KM 18.400", assignedStaff: "Mekanik Hendra", commissionPct: 15, amount: 185000, status: "in_progress", estimatedDone: "Hari ini 21:00", waNotified: false, createdAt: "18:45" },
  { id: "j-3", jobNumber: "JOB-2612-016", customerName: "Siti Rahma", phoneWa: "6281377889900", serviceName: "Hair Spa + Creambath", objectLabel: "Paket Treatment Lavender", assignedStaff: "Kapster Bella", commissionPct: 12, amount: 120000, status: "completed", estimatedDone: "Selesai 19:10", waNotified: true, createdAt: "17:30" },
  { id: "j-4", jobNumber: "JOB-2612-015", customerName: "Andi Wijaya", phoneWa: "6281122334455", serviceName: "Cuci Sepatu Deep Clean", objectLabel: "2 Pasang Sneakers Putih", assignedStaff: "Staf Ayu", commissionPct: 10, amount: 90000, status: "picked_up", estimatedDone: "Diambil 18:20", waNotified: true, createdAt: "15:10" },
];

const INITIAL_RECEIVABLES: CustomerReceivable[] = [
  {
    id: "ar-1",
    customerName: "Warung Berkah Jaya (Member VIP)",
    phoneWa: "6281270011223",
    invoiceNumber: "INV-CBG1-20261205-G112",
    creditLimit: 5000000,
    originalAmount: 2450000,
    paidAmount: 1000000,
    dueDate: "2026-12-17",
    isOverdue: true,
    paymentHistory: [
      { id: "ph-1", date: "12 Des 2026", amount: 1000000, method: "bank_transfer" },
    ],
  },
  {
    id: "ar-2",
    customerName: "Kafe Kopi Senja (Reseller)",
    phoneWa: "6281366554433",
    invoiceNumber: "INV-CBG1-20261214-G204",
    creditLimit: 3000000,
    originalAmount: 1350000,
    paidAmount: 350000,
    dueDate: "2026-12-28",
    isOverdue: false,
    paymentHistory: [
      { id: "ph-2", date: "16 Des 2026", amount: 350000, method: "qris" },
    ],
  },
  {
    id: "ar-3",
    customerName: "Bengkel Mitra Mandiri",
    phoneWa: "6285211998877",
    invoiceNumber: "INV-CBG1-20261218-G309",
    creditLimit: 2000000,
    originalAmount: 780000,
    paidAmount: 0,
    dueDate: "2027-01-02",
    isOverdue: false,
    paymentHistory: [],
  },
];

const INITIAL_INVENTORY: InventoryItem[] = [
  { id: "inv-1", sku: "RAW-001", name: "Susu Oat Barista 1L", outlet: "Cabang Pusat", unit: "Liter", qtyOnHand: 3, reorderPoint: 10, avgCost: 38000, batchNo: "BCH-2612-01", expiryDate: "2026-12-26", daysToExpiry: 7 },
  { id: "inv-2", sku: "RAW-002", name: "Bubuk Matcha Ceremonial", outlet: "Cabang Pusat", unit: "Gram", qtyOnHand: 180, reorderPoint: 500, avgCost: 650, batchNo: "BCH-2611-14", expiryDate: "2027-03-15", daysToExpiry: 86 },
  { id: "inv-3", sku: "RTL-005", name: "Air Mineral 600ml", outlet: "Cabang Pusat", unit: "Pcs", qtyOnHand: 120, reorderPoint: 24, avgCost: 2650, batchNo: "BCH-2612-08", expiryDate: "2027-11-30", daysToExpiry: 346 },
  { id: "inv-4", sku: "RAW-004", name: "Biji Kopi Arabika Gayo", outlet: "Cabang Pusat", unit: "Kg", qtyOnHand: 1.2, reorderPoint: 3, avgCost: 195000, batchNo: "BCH-2612-02", expiryDate: "2026-12-31", daysToExpiry: 12 },
  { id: "inv-5", sku: "PKG-009", name: "Cup PET 16oz + Lid", outlet: "Cabang Timur", unit: "Pcs", qtyOnHand: 45, reorderPoint: 100, avgCost: 1350, batchNo: "BCH-2610-21" },
];

const INITIAL_TRANSFERS: StockTransferRecord[] = [
  { id: "tr-1", transferNumber: "TRF-202612-004", fromOutlet: "Gudang Pusat", toOutlet: "Cabang Timur", itemName: "Cup PET 16oz + Lid", qtySent: 200, unit: "Pcs", status: "in_transit", createdAt: "19 Des 2026, 14:10" },
  { id: "tr-2", transferNumber: "TRF-202612-003", fromOutlet: "Gudang Pusat", toOutlet: "Cabang Pusat", itemName: "Air Mineral 600ml", qtySent: 96, unit: "Pcs", status: "received", createdAt: "17 Des 2026, 09:30" },
];

const INITIAL_OPNAMES: StockOpnameRecord[] = [
  { id: "op-1", opnameNumber: "SO-202612-002", outlet: "Cabang Pusat", status: "completed", totalVarianceValue: -114000, itemsCount: 5, conductedAt: "15 Des 2026" },
];

const INITIAL_SUPPLIERS: SupplierItem[] = [
  { id: "sup-1", name: "PT Distribusi Bahan Kafe Nusantara", contactPerson: "Hendra Kusuma", phoneWa: "628119008877", paymentTermsDays: 14, totalOrders: 18 },
  { id: "sup-2", name: "CV Grosir Minuman & Kemasan Jambi", contactPerson: "Dewi Lestari", phoneWa: "6281277665544", paymentTermsDays: 30, totalOrders: 12 },
];

const INITIAL_POS: PurchaseOrderRecord[] = [
  {
    id: "po-1",
    poNumber: "PO-202612-019",
    supplierId: "sup-1",
    supplierName: "PT Distribusi Bahan Kafe Nusantara",
    outlet: "Cabang Pusat",
    paymentType: "credit",
    status: "ordered",
    orderDate: "2026-12-19",
    dueDate: "2027-01-02",
    landedCost: 150000,
    items: [
      { productId: "inv-1", sku: "RAW-001", name: "Susu Oat Barista 1L", unit: "Karton (12L)", conversionFactor: 12, qtyOrdered: 3, unitBuyPrice: 432000 },
      { productId: "inv-4", sku: "RAW-004", name: "Biji Kopi Arabika Gayo", unit: "Kg", conversionFactor: 1, qtyOrdered: 5, unitBuyPrice: 190000 },
    ],
  },
  {
    id: "po-2",
    poNumber: "PO-202612-018",
    supplierId: "sup-2",
    supplierName: "CV Grosir Minuman & Kemasan Jambi",
    outlet: "Cabang Pusat",
    paymentType: "cash",
    status: "received",
    orderDate: "2026-12-15",
    dueDate: "2026-12-15",
    landedCost: 45000,
    items: [
      { productId: "inv-3", sku: "RTL-005", name: "Air Mineral 600ml", unit: "Karton (24 Pcs)", conversionFactor: 24, qtyOrdered: 5, unitBuyPrice: 60000 },
    ],
  },
];

export const useOperationsStore = create<OperationsState>()(
  persist(
    (set, get) => ({
      tables: INITIAL_TABLES,
      jobs: INITIAL_JOBS,
      receivables: INITIAL_RECEIVABLES,
      inventory: INITIAL_INVENTORY,
      transfers: INITIAL_TRANSFERS,
      opnames: INITIAL_OPNAMES,
      suppliers: INITIAL_SUPPLIERS,
      purchaseOrders: INITIAL_POS,

      updateTableStatus: (id, status, details) =>
        set((state) => ({
          tables: state.tables.map((t) =>
            t.id === id
              ? {
                  ...t,
                  status,
                  ...(status === "available"
                    ? { guestCount: 0, orderLabel: undefined, estimatedTotal: 0, occupiedSince: undefined }
                    : details),
                }
              : t
          ),
        })),

      moveTable: (fromId, toId) =>
        set((state) => {
          const source = state.tables.find((t) => t.id === fromId);
          const target = state.tables.find((t) => t.id === toId);
          if (!source || !target || target.status !== "available") return state;
          return {
            tables: state.tables.map((t) => {
              if (t.id === toId) {
                return {
                  ...t,
                  status: source.status,
                  guestCount: source.guestCount,
                  orderLabel: source.orderLabel,
                  estimatedTotal: source.estimatedTotal,
                  occupiedSince: source.occupiedSince,
                };
              }
              if (t.id === fromId) {
                return {
                  ...t,
                  status: "available",
                  guestCount: 0,
                  orderLabel: undefined,
                  estimatedTotal: 0,
                  occupiedSince: undefined,
                };
              }
              return t;
            }),
          };
        }),

      mergeTables: (sourceId, targetId) =>
        set((state) => {
          const source = state.tables.find((t) => t.id === sourceId);
          const target = state.tables.find((t) => t.id === targetId);
          if (!source || !target || sourceId === targetId) return state;
          return {
            tables: state.tables.map((t) => {
              if (t.id === targetId) {
                return {
                  ...t,
                  status: "occupied",
                  guestCount: t.guestCount + source.guestCount,
                  estimatedTotal: t.estimatedTotal + source.estimatedTotal,
                  orderLabel: `${t.orderLabel ?? t.tableNumber} + ${source.tableNumber}`,
                };
              }
              if (t.id === sourceId) {
                return {
                  ...t,
                  status: "available",
                  guestCount: 0,
                  orderLabel: undefined,
                  estimatedTotal: 0,
                  occupiedSince: undefined,
                };
              }
              return t;
            }),
          };
        }),

      addServiceJob: (incoming) =>
        set((state) => ({
          jobs: [
            {
              ...incoming,
              id: `job-${Date.now()}`,
              jobNumber: `JOB-2612-${Math.floor(100 + Math.random() * 899)}`,
              status: "queued",
              waNotified: false,
              createdAt: new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }),
            },
            ...state.jobs,
          ],
        })),

      advanceJobStatus: (id, status) =>
        set((state) => ({
          jobs: state.jobs.map((j) => (j.id === id ? { ...j, status } : j)),
        })),

      markJobWaNotified: (id) =>
        set((state) => ({
          jobs: state.jobs.map((j) => (j.id === id ? { ...j, waNotified: true } : j)),
        })),

      recordReceivablePayment: (id, amount, method) =>
        set((state) => ({
          receivables: state.receivables.map((ar) => {
            if (ar.id !== id) return ar;
            const remaining = ar.originalAmount - ar.paidAmount;
            const applied = Math.min(amount, remaining);
            if (applied <= 0) return ar;
            const nextPaid = ar.paidAmount + applied;
            return {
              ...ar,
              paidAmount: nextPaid,
              isOverdue: nextPaid >= ar.originalAmount ? false : ar.isOverdue,
              paymentHistory: [
                {
                  id: `ph-${Date.now()}`,
                  date: new Date().toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric" }),
                  amount: applied,
                  method,
                },
                ...ar.paymentHistory,
              ],
            };
          }),
        })),

      createTransfer: (t) =>
        set((state) => ({
          transfers: [
            {
              ...t,
              id: `trf-${Date.now()}`,
              transferNumber: `TRF-202612-${Math.floor(100 + Math.random() * 899)}`,
              status: "draft",
              createdAt: new Date().toLocaleString("id-ID", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }),
            },
            ...state.transfers,
          ],
        })),

      advanceTransferStatus: (id, nextStatus) =>
        set((state) => ({
          transfers: state.transfers.map((tr) => (tr.id === id ? { ...tr, status: nextStatus } : tr)),
        })),

      submitStockOpname: (counts) => {
        const { inventory, opnames } = get();
        let totalVariance = new Decimal(0);
        const nextInventory = inventory.map((item) => {
          if (counts[item.id] === undefined) return item;
          const counted = new Decimal(counts[item.id]);
          const diff = counted.minus(item.qtyOnHand);
          totalVariance = totalVariance.plus(diff.times(item.avgCost));
          return { ...item, qtyOnHand: counted.toNumber() };
        });

        const opnameNumber = `SO-202612-${Math.floor(100 + Math.random() * 899)}`;
        const newRec: StockOpnameRecord = {
          id: `so-${Date.now()}`,
          opnameNumber,
          outlet: "Cabang Pusat",
          status: "completed",
          totalVarianceValue: totalVariance.toDecimalPlaces(2).toNumber(),
          itemsCount: Object.keys(counts).length,
          conductedAt: new Date().toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric" }),
        };

        set({
          inventory: nextInventory,
          opnames: [newRec, ...opnames],
        });

        return { varianceValue: newRec.totalVarianceValue, opnameNumber };
      },

      createPurchaseOrder: (po) =>
        set((state) => ({
          purchaseOrders: [
            {
              ...po,
              id: `po-${Date.now()}`,
              poNumber: `PO-202612-${Math.floor(100 + Math.random() * 899)}`,
              status: "ordered",
            },
            ...state.purchaseOrders,
          ],
        })),

      receivePurchaseOrder: (poId, landedCost) => {
        const { purchaseOrders, inventory } = get();
        const po = purchaseOrders.find((p) => p.id === poId && p.status === "ordered");
        if (!po) return { totalCapitalized: 0, updatedItems: 0 };

        const subtotalLines = po.items.reduce(
          (sum, it) => sum.plus(new Decimal(it.qtyOrdered).times(it.unitBuyPrice)),
          new Decimal(0)
        );
        const totalCapitalized = subtotalLines.plus(landedCost);

        let updatedCount = 0;
        const nextInventory = inventory.map((inv) => {
          const line = po.items.find((li) => li.productId === inv.id || li.sku === inv.sku);
          if (!line) return inv;
          updatedCount += 1;

          const lineSub = new Decimal(line.qtyOrdered).times(line.unitBuyPrice);
          const allocLanded = subtotalLines.gt(0)
            ? new Decimal(landedCost).times(lineSub.div(subtotalLines))
            : new Decimal(0);
          const qtyBaseIn = new Decimal(line.qtyOrdered).times(line.conversionFactor);
          const unitCostIn = lineSub.plus(allocLanded).div(qtyBaseIn);

          const oldVal = Decimal.max(0, inv.qtyOnHand).times(inv.avgCost);
          const newQty = new Decimal(inv.qtyOnHand).plus(qtyBaseIn);
          const newAvg = newQty.gt(0)
            ? oldVal.plus(qtyBaseIn.times(unitCostIn)).div(newQty).toDecimalPlaces(2)
            : unitCostIn.toDecimalPlaces(2);

          return {
            ...inv,
            qtyOnHand: newQty.toNumber(),
            avgCost: newAvg.toNumber(),
            batchNo: po.poNumber,
          };
        });

        set({
          inventory: nextInventory,
          purchaseOrders: purchaseOrders.map((p) =>
            p.id === poId ? { ...p, status: "received", landedCost } : p
          ),
        });

        return {
          totalCapitalized: totalCapitalized.toDecimalPlaces(2).toNumber(),
          updatedItems: updatedCount,
        };
      },
    }),
    {
      name: "lumapos-operations-storage",
      storage: createScopedStorage("business", { demoOnly: true }),
    }
  )
);
