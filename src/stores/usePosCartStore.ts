import Decimal from "decimal.js";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { createScopedStorage } from "@/lib/storage/tenantStorage";

export type PosOrderType = "retail" | "dine_in" | "takeaway" | "ojol" | "service";

export interface CartItem {
  id: string;
  productId: string;
  variantId?: string;
  variantName?: string;
  unitId?: string;
  unitLabel?: string;
  conversionFactor?: number;
  name: string;
  unitPrice: number;
  modifiersTotal: number;
  modifiersLabel?: string;
  kitchenNotes?: string;
  qty: number;
  itemDiscountPct: number;
}

export interface HeldCart {
  id: string;
  remoteId?: string | null;
  outletId?: string | null;
  label: string;
  orderType: PosOrderType;
  customerId?: string | null;
  customerName?: string | null;
  tableNumber?: string | null;
  items: CartItem[];
  createdAt: string;
}

interface PosCartState {
  checkoutPending: boolean;
  orderType: PosOrderType;
  customerId: string | null;
  customerName: string | null;
  voucherCode: string;
  voucherDiscountAmount: number;
  items: CartItem[];
  heldOrders: HeldCart[];
  performanceMode: "full" | "lite";

  setOrderType: (type: PosOrderType) => void;
  setCustomer: (id: string | null, name: string | null) => void;
  setCustomerName: (name: string | null) => void;
  setVoucher: (code: string, discountAmt: number) => void;
  setPerformanceMode: (mode: "full" | "lite") => void;
  addItem: (item: Omit<CartItem, "id" | "qty" | "itemDiscountPct" | "modifiersTotal">) => void;
  updateQty: (id: string, delta: number) => void;
  setQty: (id: string, qty: number) => void;
  setItemDiscount: (id: string, pct: number) => void;
  setItemMeta: (id: string, meta: { kitchenNotes?: string; modifiersTotal?: number; modifiersLabel?: string }) => void;
  syncItemPrices: (priceSource: Record<string, number> | ((item: CartItem) => number | undefined)) => void;
  removeItem: (id: string) => void;
  clearCart: () => void;
  holdCurrentOrder: (
    label: string,
    meta?: { outletId?: string | null; tableNumber?: string | null; remoteId?: string | null }
  ) => string | null;
  attachHeldRemoteId: (localHoldId: string, remoteId: string) => void;
  resumeHeldOrder: (holdId: string) => HeldCart | null;
}

export const usePosCartStore = create<PosCartState>()(
  persist(
    (set, get) => ({
      checkoutPending: false,
      orderType: "retail",
      customerId: null,
      customerName: null,
      voucherCode: "",
      voucherDiscountAmount: 0,
      items: [],
      heldOrders: [],
      performanceMode: "lite",

      setOrderType: (orderType) => set({ orderType }),
      setCustomer: (customerId, customerName) => set({ customerId, customerName }),
      setCustomerName: (customerName) =>
        set((state) => ({
          customerName,
          customerId: customerName ? state.customerId : null,
        })),
      setVoucher: (voucherCode, voucherDiscountAmount) => set({ voucherCode, voucherDiscountAmount }),
      setPerformanceMode: (performanceMode) => set({ performanceMode }),

      addItem: (incoming) =>
        set((state) => {
          const existing = state.items.find(
            (i) =>
              i.productId === incoming.productId &&
              (i.variantId ?? "") === (incoming.variantId ?? "") &&
              (i.unitId ?? "") === (incoming.unitId ?? "")
          );
          if (existing) {
            return {
              items: state.items.map((i) =>
                i.id === existing.id
                  ? { ...i, qty: new Decimal(i.qty).plus(1).toDecimalPlaces(4).toNumber() }
                  : i
              ),
            };
          }
          return {
            items: [
              ...state.items,
              {
                id: `${incoming.productId}-${incoming.variantId ?? "base"}-${incoming.unitId ?? "base"}-${Date.now()}`,
                productId: incoming.productId,
                variantId: incoming.variantId,
                variantName: incoming.variantName,
                unitId: incoming.unitId,
                unitLabel: incoming.unitLabel,
                conversionFactor: incoming.conversionFactor,
                name: incoming.name,
                unitPrice: incoming.unitPrice,
                modifiersTotal: 0,
                modifiersLabel: incoming.modifiersLabel,
                qty: 1,
                itemDiscountPct: 0,
              },
            ],
          };
        }),

      updateQty: (id, delta) =>
        set((state) => ({
          items: state.items
            .map((i) =>
              i.id === id
                ? { ...i, qty: new Decimal(i.qty).plus(delta).toDecimalPlaces(4).toNumber() }
                : i
            )
            .filter((i) => i.qty > 0),
        })),

      setQty: (id, qty) =>
        set((state) => {
          if (!Number.isFinite(qty) || qty <= 0) return state;
          const nextQty = new Decimal(qty).toDecimalPlaces(4).toNumber();
          if (nextQty <= 0) return state;
          return {
            items: state.items.map((i) => (i.id === id ? { ...i, qty: nextQty } : i)),
          };
        }),

      setItemDiscount: (id, pct) =>
        set((state) => ({
          items: state.items.map((i) =>
            i.id === id
              ? { ...i, itemDiscountPct: Math.min(100, Math.max(0, Number.isFinite(pct) ? pct : 0)) }
              : i
          ),
        })),

      setItemMeta: (id, meta) =>
        set((state) => ({
          items: state.items.map((i) =>
            i.id === id
              ? {
                  ...i,
                  kitchenNotes: meta.kitchenNotes !== undefined ? meta.kitchenNotes : i.kitchenNotes,
                  modifiersLabel:
                    meta.modifiersLabel !== undefined ? meta.modifiersLabel : i.modifiersLabel,
                  modifiersTotal:
                    meta.modifiersTotal !== undefined
                      ? Math.max(0, Number.isFinite(meta.modifiersTotal) ? meta.modifiersTotal : 0)
                      : i.modifiersTotal,
                }
              : i
          ),
        })),

      syncItemPrices: (priceSource) =>
        set((state) => {
          let changed = false;
          const next = state.items.map((i) => {
            const target =
              typeof priceSource === "function"
                ? priceSource(i)
                : i.variantId || i.unitId
                ? undefined
                : priceSource[i.productId];
            if (target !== undefined && Number.isFinite(target) && target !== i.unitPrice) {
              changed = true;
              return { ...i, unitPrice: target };
            }
            return i;
          });
          return changed ? { items: next } : state;
        }),

      removeItem: (id) =>
        set((state) => ({
          items: state.items.filter((i) => i.id !== id),
        })),

      clearCart: () =>
        set({
          items: [],
          voucherCode: "",
          voucherDiscountAmount: 0,
          customerId: null,
          customerName: null,
        }),

      holdCurrentOrder: (label, meta) => {
        const { items, orderType, heldOrders, customerId, customerName } = get();
        if (items.length === 0) return null;
        const holdId = `hold-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const newHold: HeldCart = {
          id: holdId,
          remoteId: meta?.remoteId ?? null,
          outletId: meta?.outletId ?? null,
          label: label || `Antrean #${heldOrders.length + 1}`,
          orderType,
          customerId,
          customerName,
          tableNumber: meta?.tableNumber ?? null,
          items,
          createdAt: new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }),
        };
        set({
          heldOrders: [newHold, ...heldOrders],
          items: [],
          voucherCode: "",
          voucherDiscountAmount: 0,
          customerId: null,
          customerName: null,
        });
        return holdId;
      },

      attachHeldRemoteId: (localHoldId, remoteId) =>
        set((state) => ({
          heldOrders: state.heldOrders.map((h) =>
            h.id === localHoldId ? { ...h, remoteId } : h
          ),
        })),

      resumeHeldOrder: (holdId) => {
        const { heldOrders } = get();
        const target = heldOrders.find((h) => h.id === holdId);
        if (!target) return null;
        set({
          items: target.items,
          orderType: target.orderType,
          customerId: target.customerId ?? null,
          customerName: target.customerName ?? null,
          voucherCode: "",
          voucherDiscountAmount: 0,
          heldOrders: heldOrders.filter((h) => h.id !== holdId),
        });
        return target;
      },
    }),
    {
      name: "lumapos-cart-storage",
      storage: createScopedStorage("user"),
      // Once IndexedDB owns this sale a reload must not offer the same cart for a new checkout.
      partialize: (state) => state.checkoutPending ? {
        ...state, checkoutPending: false, items: [], customerId: null, customerName: null,
        voucherCode: "", voucherDiscountAmount: 0,
      } : state,
    }
  )
);
