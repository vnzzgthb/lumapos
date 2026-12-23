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
  label: string;
  orderType: PosOrderType;
  items: CartItem[];
  createdAt: string;
}

interface PosCartState {
  orderType: PosOrderType;
  customerName: string | null;
  voucherCode: string;
  voucherDiscountAmount: number;
  items: CartItem[];
  heldOrders: HeldCart[];
  performanceMode: "full" | "lite";

  setOrderType: (type: PosOrderType) => void;
  setCustomerName: (name: string | null) => void;
  setVoucher: (code: string, discountAmt: number) => void;
  setPerformanceMode: (mode: "full" | "lite") => void;
  addItem: (item: Omit<CartItem, "id" | "qty" | "itemDiscountPct" | "modifiersTotal">) => void;
  updateQty: (id: string, delta: number) => void;
  setItemDiscount: (id: string, pct: number) => void;
  setItemMeta: (id: string, meta: { kitchenNotes?: string; modifiersTotal?: number; modifiersLabel?: string }) => void;
  syncItemPrices: (priceMap: Record<string, number>) => void;
  removeItem: (id: string) => void;
  clearCart: () => void;
  holdCurrentOrder: (label: string) => void;
  resumeHeldOrder: (holdId: string) => void;
}

export const usePosCartStore = create<PosCartState>()(
  persist(
    (set, get) => ({
      orderType: "retail",
      customerName: null,
      voucherCode: "",
      voucherDiscountAmount: 0,
      items: [],
      heldOrders: [],
      performanceMode: "lite",

      setOrderType: (orderType) => set({ orderType }),
      setCustomerName: (customerName) => set({ customerName }),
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
                i.id === existing.id ? { ...i, qty: i.qty + 1 } : i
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
            .map((i) => (i.id === id ? { ...i, qty: i.qty + delta } : i))
            .filter((i) => i.qty > 0),
        })),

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

      syncItemPrices: (priceMap) =>
        set((state) => {
          let changed = false;
          const next = state.items.map((i) => {
            if (i.variantId || i.unitId) return i;
            const target = priceMap[i.productId];
            if (target !== undefined && target !== i.unitPrice) {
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

      clearCart: () => set({ items: [], voucherCode: "", voucherDiscountAmount: 0, customerName: null }),

      holdCurrentOrder: (label) => {
        const { items, orderType, heldOrders } = get();
        if (items.length === 0) return;
        const newHold: HeldCart = {
          id: `hold-${Date.now()}`,
          label: label || `Antrean #${heldOrders.length + 1}`,
          orderType,
          items,
          createdAt: new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }),
        };
        set({
          heldOrders: [newHold, ...heldOrders],
          items: [],
          voucherCode: "",
          voucherDiscountAmount: 0,
        });
      },

      resumeHeldOrder: (holdId) => {
        const { heldOrders } = get();
        const target = heldOrders.find((h) => h.id === holdId);
        if (!target) return;
        set({
          items: target.items,
          orderType: target.orderType,
          heldOrders: heldOrders.filter((h) => h.id !== holdId),
        });
      },
    }),
    {
      name: "lumapos-cart-storage",
      storage: createScopedStorage("user"),
    }
  )
);
