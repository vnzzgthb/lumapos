'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  Search,
  ScanBarcode,
  Wifi,
  WifiOff,
  PauseCircle,
  Trash2,
  Plus,
  Minus,
  Tag,
  UserPlus,
  CreditCard,
  Banknote,
  QrCode,
  ArrowRight,
  Check,
  Printer,
  X,
  Package,
  AlertCircle,
} from "lucide-react";
import { DEMO_POS_CATALOG, type PosCatalogItem } from "@/lib/demoData";
import { usePosCartStore, type CartItem, type PosOrderType } from "@/stores/usePosCartStore";
import { useShiftStore } from "@/stores/useShiftStore";
import { calculatePosTotals } from "@/lib/calculators/posMath";
import { lumaposApi } from "@/lib/api/client";
import { usePosLiveData } from "@/hooks/usePosLiveData";
import { formatIDR } from "@/lib/utils";
import { MOTION_SPRINGS, SILKY_EASE, modalVariants } from "@/lib/motion/presets";
import { AnimatedNumber } from "@/components/motion/AnimatedNumber";
import { offlineDb } from "@/lib/offline/dexieDb";

const DEMO_CATEGORIES = ["Semua", "Minuman", "Makanan", "Grosir", "Jasa"];
const PASTEL_ACCENTS = ["#F4E7F8", "#C3C7F4", "#F2DDDC", "#F6BCBA", "#E3AADD", "#C8A8E9"];
const ORDER_TYPES: { id: PosOrderType; label: string }[] = [
  { id: "retail", label: "Ritel" },
  { id: "dine_in", label: "Dine-In" },
  { id: "ojol", label: "Ojol" },
  { id: "service", label: "Jasa" },
];

interface RawCatalogRow {
  id: string;
  category_id: string | null;
  sku: string;
  barcode: string | null;
  name: string;
  product_type: "single" | "variant" | "service" | "bundle" | "raw_material" | "semi_finished";
  sell_price: number | string;
  ojol_price: number | string;
  track_inventory: boolean;
  qty_on_hand: number | string;
  reorder_point: number | string;
  price_tiers?: { min_qty: number | string; tier_price: number | string }[];
}

export default function PosCashierPage() {
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState("Semua");
  const [isOnline, setIsOnline] = useState(true);
  const [payModalOpen, setPayModalOpen] = useState(false);
  const [payMethod, setPayMethod] = useState<"cash" | "qris" | "bank_transfer" | "kasbon">("cash");
  const [cashTendered, setCashTendered] = useState<number>(0);
  const [submittingPay, setSubmittingPay] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [memberModalOpen, setMemberModalOpen] = useState(false);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [promoInputOpen, setPromoInputOpen] = useState(false);
  const [promoDraft, setPromoDraft] = useState("");
  const [checkoutSuccess, setCheckoutSuccess] = useState<{
    invoice: string;
    change: number;
    offline: boolean;
  } | null>(null);

  const { demoMode, me, ops, effectiveOutletId, invalidatePos } = usePosLiveData();
  const demoShift = useShiftStore();

  const {
    orderType,
    setOrderType,
    customerName,
    setCustomerName,
    items,
    addItem,
    updateQty,
    removeItem,
    clearCart,
    voucherCode,
    voucherDiscountAmount,
    setVoucher,
    heldOrders,
    holdCurrentOrder,
    resumeHeldOrder,
  } = usePosCartStore();

  const catalogQuery = useQuery({
    queryKey: ["pos-catalog", me?.businessId, effectiveOutletId],
    queryFn: () => lumaposApi.getPosCatalog(effectiveOutletId!) as Promise<RawCatalogRow[]>,
    enabled: !demoMode && Boolean(me?.businessId && effectiveOutletId),
  });

  const catalogItems: PosCatalogItem[] = useMemo(() => {
    if (demoMode) return DEMO_POS_CATALOG;
    const catMap = new Map(
      (ops?.categories ?? []).map((c) => [c.id, { name: c.name, color: c.color_token }])
    );
    return (catalogQuery.data ?? []).map((row, idx) => {
      const cat = row.category_id ? catMap.get(row.category_id) : undefined;
      const firstTier = row.price_tiers?.[0];
      const mappedType: PosCatalogItem["productType"] =
        row.product_type === "variant" ||
        row.product_type === "service" ||
        row.product_type === "bundle"
          ? row.product_type
          : "single";
      return {
        id: row.id,
        sku: row.sku,
        barcode: row.barcode ?? "",
        name: row.name,
        category: cat?.name ?? "Umum",
        productType: mappedType,
        sellPrice: Number(row.sell_price),
        ojolPrice: Number(row.ojol_price ?? row.sell_price),
        qtyOnHand: Number(row.qty_on_hand),
        reorderPoint: Number(row.reorder_point),
        trackInventory: row.track_inventory,
        accentBg: cat?.color || PASTEL_ACCENTS[idx % PASTEL_ACCENTS.length],
        tierHint: firstTier
          ? `${Number(firstTier.min_qty)}+ ${formatIDR(Number(firstTier.tier_price))}`
          : undefined,
      };
    });
  }, [demoMode, catalogQuery.data, ops?.categories]);

  const categories = useMemo(() => {
    if (demoMode) return DEMO_CATEGORIES;
    const names = new Set<string>();
    for (const c of ops?.categories ?? []) names.add(c.name);
    for (const p of catalogItems) names.add(p.category);
    return ["Semua", ...Array.from(names)];
  }, [demoMode, ops?.categories, catalogItems]);

  const taxRatePct = demoMode ? 10 : Number(ops?.outlet?.tax_rate ?? 0);
  const taxInclusive = demoMode ? false : Boolean(ops?.outlet?.tax_inclusive);
  const serviceChargePct = demoMode ? 0 : Number(ops?.outlet?.service_charge_rate ?? 0);
  const roundingUnit = (demoMode ? 100 : Number(ops?.outlet?.rounding_unit ?? 0)) as 0 | 100 | 500;

  const totals = useMemo(() => {
    return calculatePosTotals({
      items: items.map((i) => ({
        unitPrice: i.unitPrice,
        modifiersTotal: i.modifiersTotal,
        qty: i.qty,
        itemDiscountPct: i.itemDiscountPct,
      })),
      voucherDiscountAmount,
      taxRatePct,
      taxInclusive,
      serviceChargePct,
      roundingUnit: roundingUnit === 100 || roundingUnit === 500 ? roundingUnit : 0,
    });
  }, [items, voucherDiscountAmount, taxRatePct, taxInclusive, serviceChargePct, roundingUnit]);

  const liveShift = ops?.activeShift ?? null;
  const shiftIsOpen = demoMode ? demoShift.status === "open" : Boolean(liveShift);
  const shiftBadgeLabel = demoMode
    ? demoShift.status === "open"
      ? `${demoShift.shiftId} Aktif`
      : "Shift Ditutup — Buka di Menu Shift"
    : liveShift
    ? `Shift #${liveShift.id.slice(0, 6).toUpperCase()} Aktif`
    : "Shift Ditutup — Buka di Menu Shift";
  const outletTitle = demoMode ? "Cabang Pusat" : ops?.outlet?.name ?? "Cabang Aktif";
  const cashierTitle = demoMode ? "Kasir Rina" : me?.fullName ?? "Kasir";

  const logSilentCartCancel = useCallback(
    (
      cancelType: "item_removed" | "qty_decreased",
      item: CartItem,
      cancelledQty: number
    ) => {
      if (demoMode || !effectiveOutletId) return;
      void lumaposApi
        .mutatePosOperations({
          action: "log_cart_cancel",
          outletId: effectiveOutletId,
          shiftId: liveShift?.id ?? null,
          cancelType,
          productId: item.productId,
          productNameSnapshot: item.name,
          cancelledQty,
          cancelledValue: item.unitPrice * cancelledQty,
          cartSnapshot: items,
        })
        .catch(() => {});
    },
    [demoMode, effectiveOutletId, liveShift?.id, items]
  );

  const handleHoldOrder = useCallback(
    (label: string) => {
      if (items.length === 0) return;
      const finalLabel =
        label ||
        `Hold ${new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}`;
      const snapshot = [...items];
      const estTotal = totals.netAmount;
      holdCurrentOrder(finalLabel);
      if (!demoMode && effectiveOutletId && liveShift?.id) {
        void lumaposApi
          .mutatePosOperations({
            action: "hold_order",
            outletId: effectiveOutletId,
            shiftId: liveShift.id,
            label: finalLabel,
            orderType,
            cartSnapshot: snapshot,
            estimatedTotal: estTotal,
          })
          .then(() => invalidatePos())
          .catch(() => {});
      }
    },
    [items, totals.netAmount, holdCurrentOrder, demoMode, effectiveOutletId, liveShift?.id, orderType, invalidatePos]
  );

  // Monitor status online/offline browser
  useEffect(() => {
    setIsOnline(navigator.onLine);
    const onUp = () => setIsOnline(true);
    const onDown = () => setIsOnline(false);
    window.addEventListener("online", onUp);
    window.addEventListener("offline", onDown);
    return () => {
      window.removeEventListener("online", onUp);
      window.removeEventListener("offline", onDown);
    };
  }, []);

  // Keyboard shortcuts kasir (F2 Cari, F4 Hold, F6 Member, F8 Bayar, Esc Tutup Modal)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F2") {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === "F4") {
        e.preventDefault();
        handleHoldOrder("");
      } else if (e.key === "F6" && !demoMode) {
        e.preventDefault();
        setMemberModalOpen(true);
      } else if (e.key === "F8" && items.length > 0) {
        e.preventDefault();
        setPayError(null);
        setCashTendered(totals.netAmount);
        setPayModalOpen(true);
      } else if (e.key === "Escape") {
        setPayModalOpen(false);
        setMemberModalOpen(false);
        setPromoInputOpen(false);
        setCheckoutSuccess(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [items.length, totals.netAmount, demoMode, handleHoldOrder]);

  const filteredProducts = useMemo(() => {
    return catalogItems.filter((p) => {
      const matchCat = activeCategory === "Semua" || p.category === activeCategory;
      const q = searchQuery.trim().toLowerCase();
      const matchQuery =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcode.includes(q);
      return matchCat && matchQuery;
    });
  }, [catalogItems, activeCategory, searchQuery]);

  const handleSelectProduct = (p: PosCatalogItem) => {
    if (p.trackInventory && p.qtyOnHand <= 0) return;
    const effectivePrice = orderType === "ojol" ? p.ojolPrice : p.sellPrice;
    addItem({
      productId: p.id,
      name: p.name,
      unitPrice: effectivePrice,
    });
  };

  const handleDecreaseItem = (item: CartItem) => {
    logSilentCartCancel(item.qty <= 1 ? "item_removed" : "qty_decreased", item, 1);
    updateQty(item.id, -1);
  };

  const handleRemoveItem = (item: CartItem) => {
    logSilentCartCancel("item_removed", item, item.qty);
    removeItem(item.id);
  };

  const handleCompletePayment = async () => {
    setPayError(null);
    const paid = payMethod === "cash" ? Math.max(cashTendered, totals.netAmount) : totals.netAmount;
    const change = Math.max(0, paid - totals.netAmount);
    const idempotencyKey = crypto.randomUUID();

    if (demoMode) {
      const invoiceNo = isOnline
        ? `INV-CBG1-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${idempotencyKey.slice(0, 4).toUpperCase()}`
        : `OFF-${idempotencyKey.slice(0, 6).toUpperCase()}`;

      if (!isOnline) {
        await offlineDb.offlineOrders.add({
          idempotency_key: idempotencyKey,
          business_id: "demo-biz",
          outlet_id: "demo-outlet",
          shift_id: "demo-shift",
          payload: { items, payments: [{ method: payMethod, amount: paid }] },
          local_invoice_ref: invoiceNo,
          net_amount: totals.netAmount,
          sync_status: "pending",
          retry_count: 0,
          local_created_at: new Date().toISOString(),
        });
      }

      demoShift.recordOrder({
        invoiceNumber: invoiceNo,
        orderType,
        paymentMethod: payMethod,
        itemsSummary: items.map((i) => `${i.qty}x ${i.name}`).join(", "),
        itemCount: items.reduce((s, i) => s + i.qty, 0),
        netAmount: totals.netAmount,
        paidAmount: paid,
        changeAmount: change,
      });

      setCheckoutSuccess({ invoice: invoiceNo, change, offline: !isOnline });
      clearCart();
      setSelectedCustomerId(null);
      setCashTendered(0);
      return;
    }

    if (!me?.businessId || !effectiveOutletId || !liveShift?.id) {
      setPayError("Shift kasir belum dibuka. Buka shift di menu Shift sebelum memproses pembayaran.");
      return;
    }
    if (payMethod === "kasbon" && !selectedCustomerId) {
      setPayError("Pembayaran Kasbon wajib memilih Member/Pelanggan terlebih dahulu.");
      return;
    }

    const matchedAccount = ops?.financialAccounts.find((a) =>
      payMethod === "cash"
        ? a.account_type === "cash_drawer"
        : payMethod === "qris"
        ? a.account_type === "qris_settlement" || a.account_type === "ewallet"
        : payMethod === "bank_transfer"
        ? a.account_type === "bank" || a.account_type === "edc_settlement"
        : false
    );

    const localCreatedAt = new Date().toISOString();
    const rpcPayload: Record<string, unknown> = {
      business_id: me.businessId,
      outlet_id: effectiveOutletId,
      shift_id: liveShift.id,
      idempotency_key: idempotencyKey,
      customer_id: selectedCustomerId,
      order_type: orderType,
      voucher_code: voucherCode || null,
      items: items.map((i) => ({
        product_id: i.productId,
        qty: i.qty,
        item_discount_pct: i.itemDiscountPct,
      })),
      payments: [
        {
          method: payMethod,
          amount: paid,
          financial_account_id: matchedAccount?.id ?? null,
        },
      ],
    };

    const queueOffline = async () => {
      const localRef = `OFF-${idempotencyKey.slice(0, 6).toUpperCase()}`;
      await offlineDb.offlineOrders.add({
        idempotency_key: idempotencyKey,
        business_id: me.businessId!,
        outlet_id: effectiveOutletId,
        shift_id: liveShift.id,
        payload: rpcPayload,
        local_invoice_ref: localRef,
        net_amount: totals.netAmount,
        sync_status: "pending",
        retry_count: 0,
        local_created_at: localCreatedAt,
      });
      setCheckoutSuccess({ invoice: localRef, change, offline: true });
      clearCart();
      setSelectedCustomerId(null);
      setCashTendered(0);
    };

    setSubmittingPay(true);
    try {
      if (!isOnline || !navigator.onLine) {
        await queueOffline();
        return;
      }

      const res = (await lumaposApi.checkoutPos(rpcPayload)) as {
        invoice_number: string;
        change_amount: number | string;
      };
      setCheckoutSuccess({
        invoice: res.invoice_number,
        change: Number(res.change_amount ?? change),
        offline: false,
      });
      clearCart();
      setSelectedCustomerId(null);
      setCashTendered(0);
      invalidatePos();
    } catch (err) {
      if (!navigator.onLine || err instanceof TypeError) {
        await queueOffline();
        return;
      }
      setPayError((err as Error).message || "Transaksi ditolak server.");
    } finally {
      setSubmittingPay(false);
    }
  };

  return (
    <div className="flex flex-1 flex-col lg:flex-row min-h-0">
      {/* LEFT PANE (65%): Katalog Produk & Filter */}
      <section className="flex flex-1 flex-col border-b border-white/60 p-4 sm:p-6 lg:border-b-0 lg:border-r min-w-0">
        {/* Header Bar Kasir */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold tracking-tight text-ink-primary">
              POS Kasir — {outletTitle}
            </h1>
            <p className="text-xs text-ink-secondary">
              {shiftIsOpen ? shiftBadgeLabel : "Shift Ditutup — Buka di Menu Shift"} • {cashierTitle} • Anti-Fraud Aktif
            </p>
          </div>

          <div className="flex flex-1 items-center justify-end gap-2.5 sm:flex-initial">
            <div className="relative flex-1 sm:w-64 sm:flex-initial">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                strokeWidth={1.75}
              />
              <input
                ref={searchInputRef}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Scan barcode / cari produk (F2)..."
                className="h-10 w-full rounded-full border border-white/90 bg-white/85 pl-10 pr-10 text-xs text-ink-primary placeholder:text-ink-muted focus:border-accent-violet focus:outline-none"
              />
              <ScanBarcode
                className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-accent-violet"
                strokeWidth={1.75}
              />
            </div>

            <span
              className={`inline-flex h-10 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold ${
                isOnline
                  ? "bg-semantic-upBg text-semantic-up"
                  : "bg-semantic-warnBg text-semantic-warn"
              }`}
            >
              {isOnline ? (
                <Wifi className="h-3.5 w-3.5" strokeWidth={2} />
              ) : (
                <WifiOff className="h-3.5 w-3.5" strokeWidth={2} />
              )}
              <span>{isOnline ? "Live Sync" : "Offline Queue"}</span>
            </span>
          </div>
        </div>

        {/* Category Filter Pills */}
        <div className="mb-5 flex items-center gap-2 overflow-x-auto pb-1">
          {categories.map((cat) => {
            const active = activeCategory === cat;
            return (
              <button
                key={cat}
                onClick={() => setActiveCategory(cat)}
                className={`relative shrink-0 rounded-full px-4 py-2 text-xs font-semibold transition ${
                  active ? "text-accent-violet" : "bg-white/75 text-ink-secondary hover:bg-white"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="posCategoryPill"
                    transition={MOTION_SPRINGS.navPill}
                    className="absolute inset-0 rounded-full border border-pastel-lavender/70 bg-pastel-lilac"
                  />
                )}
                <span className="relative z-10">{cat}</span>
              </button>
            );
          })}
        </div>

        {/* Product Bento Grid */}
        {!demoMode && catalogQuery.isLoading ? (
          <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 xl:grid-cols-4">
            {Array.from({ length: 8 }).map((_, idx) => (
              <div key={idx} className="pastel-skeleton h-48 rounded-tile" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 xl:grid-cols-4 overflow-y-auto pr-1">
            {filteredProducts.map((p) => {
              const isOut = p.trackInventory && p.qtyOnHand <= 0;
              const isLow = p.trackInventory && p.qtyOnHand > 0 && p.qtyOnHand <= p.reorderPoint;
              const inCartQty = items
                .filter((i) => i.productId === p.id)
                .reduce((sum, i) => sum + i.qty, 0);

              return (
                <motion.button
                  key={p.id}
                  whileTap={isOut ? undefined : { scale: 0.97 }}
                  transition={MOTION_SPRINGS.tactileTap}
                  onClick={() => handleSelectProduct(p)}
                  disabled={isOut}
                  className={`bento-card relative flex flex-col rounded-tile p-3 text-left ${
                    isOut
                      ? "cursor-not-allowed opacity-55"
                      : "bento-card-interactive cursor-pointer"
                  } ${inCartQty > 0 ? "ring-2 ring-accent-violet/60" : ""}`}
                >
                  {inCartQty > 0 && (
                    <span className="absolute right-2.5 top-2.5 z-10 flex h-6 min-w-[24px] items-center justify-center rounded-full bg-accent-violet px-1.5 text-[11px] font-bold text-white tabular-nums">
                      {inCartQty}
                    </span>
                  )}

                  <div
                    className="mb-3 flex aspect-[4/3] w-full items-center justify-center rounded-xl"
                    style={{ backgroundColor: `${p.accentBg}88` }}
                  >
                    <Package className="h-7 w-7 text-accent-violet/70" strokeWidth={1.6} />
                  </div>

                  <div className="mb-1.5 flex items-center justify-between gap-1">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        !p.trackInventory
                          ? "bg-pastel-periwinkle/35 text-accent-periwinkle"
                          : isOut
                          ? "bg-semantic-downBg text-semantic-down"
                          : isLow
                          ? "bg-semantic-warnBg text-semantic-warn"
                          : "bg-pastel-lilac text-accent-violet"
                      }`}
                    >
                      {!p.trackInventory
                        ? "Jasa"
                        : isOut
                        ? "Habis"
                        : isLow
                        ? `Sisa ${p.qtyOnHand}`
                        : `Stok ${p.qtyOnHand}`}
                    </span>
                    {p.tierHint && (
                      <span className="truncate text-[10px] font-semibold text-accent-periwinkle">
                        {p.tierHint}
                      </span>
                    )}
                  </div>

                  <p className="line-clamp-2 text-xs font-semibold leading-snug text-ink-primary">
                    {p.name}
                  </p>
                  <p className="mt-auto pt-2 text-sm font-bold text-ink-primary tabular-nums">
                    {formatIDR(orderType === "ojol" ? p.ojolPrice : p.sellPrice)}
                  </p>
                </motion.button>
              );
            })}
          </div>
        )}

        {/* Shortcut Footer Bar */}
        <div className="mt-4 hidden items-center justify-between border-t border-white/60 pt-3 text-[11px] text-ink-muted sm:flex">
          <div className="flex items-center gap-4">
            <span>
              <strong className="font-mono text-ink-secondary">[F2]</strong> Cari / Barcode
            </span>
            <span>
              <strong className="font-mono text-ink-secondary">[F4]</strong> Hold Order
            </span>
            <span>
              <strong className="font-mono text-ink-secondary">[F8]</strong> Bayar Cepat
            </span>
          </div>
          {heldOrders.length > 0 && (
            <button
              onClick={() => {
                const target = heldOrders[0];
                resumeHeldOrder(target.id);
                if (!demoMode) {
                  const remote = ops?.heldOrders.find((h) => h.label === target.label);
                  if (remote) {
                    void lumaposApi
                      .patchPosOperations({ action: "delete_held_order", heldOrderId: remote.id })
                      .then(() => invalidatePos())
                      .catch(() => {});
                  }
                }
              }}
              className="rounded-full bg-pastel-rose/80 px-3 py-1 font-semibold text-semantic-warn hover:bg-pastel-rose"
            >
              Lanjutkan Hold ({heldOrders.length})
            </button>
          )}
        </div>
      </section>

      {/* RIGHT PANE (35%): Frosted Cart Panel */}
      <aside className="flex w-full flex-col justify-between bg-white/55 p-4 sm:p-5 lg:w-[390px] lg:shrink-0">
        <div className="flex flex-col min-h-0 flex-1">
          {/* Segmented Order Type Control */}
          <div className="mb-3 grid grid-cols-4 rounded-control border border-pastel-lilac bg-white/75 p-1">
            {ORDER_TYPES.map((t) => {
              const active = orderType === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => setOrderType(t.id)}
                  className={`relative rounded-lg py-2 text-xs font-semibold transition ${
                    active ? "text-accent-violet" : "text-ink-secondary"
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="posOrderTypePill"
                      transition={MOTION_SPRINGS.navPill}
                      className="absolute inset-0 rounded-lg bg-pastel-lilac"
                    />
                  )}
                  <span className="relative z-10">{t.label}</span>
                </button>
              );
            })}
          </div>

          {/* Member Selector */}
          <button
            type="button"
            onClick={() => {
              if (!demoMode) setMemberModalOpen(true);
            }}
            className="mb-4 flex h-11 w-full items-center justify-between rounded-control border border-pastel-lilac bg-white/85 px-3.5 text-xs font-medium text-ink-secondary transition hover:border-pastel-lavender"
          >
            <span className="flex items-center gap-2 truncate">
              <UserPlus className="h-4 w-4 shrink-0 text-accent-violet" strokeWidth={1.75} />
              <span className="truncate">
                {customerName
                  ? `Member: ${customerName}`
                  : "Pilih Member / Pelanggan (Poin & Kasbon)"}
              </span>
            </span>
            <span className="font-mono text-[10px] text-ink-muted">F6</span>
          </button>

          {/* Cart Items List */}
          <div className="flex-1 space-y-2.5 overflow-y-auto pr-1 min-h-[220px]">
            <AnimatePresence initial={false}>
              {items.length === 0 ? (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className="flex h-full flex-col items-center justify-center rounded-2xl border border-dashed border-pastel-lavender/60 bg-white/40 p-6 text-center"
                >
                  <Package className="mb-2 h-8 w-8 text-pastel-lavender" strokeWidth={1.5} />
                  <p className="text-xs font-semibold text-ink-primary">Keranjang Masih Kosong</p>
                  <p className="mt-1 text-[11px] text-ink-muted">
                    Pilih produk di sebelah kiri atau pindai barcode untuk memulai.
                  </p>
                </motion.div>
              ) : (
                items.map((item) => (
                  <motion.div
                    key={item.id}
                    layout
                    initial={{ opacity: 0, x: 12 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -12 }}
                    transition={MOTION_SPRINGS.cartItem}
                    className="bento-card flex items-center justify-between gap-2 rounded-tile p-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-ink-primary">{item.name}</p>
                      <p className="mt-0.5 text-xs font-bold text-accent-violet tabular-nums">
                        {formatIDR(item.unitPrice * item.qty)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <motion.button
                        whileTap={{ scale: 0.92 }}
                        onClick={() => handleDecreaseItem(item)}
                        className="flex h-9 w-9 items-center justify-center rounded-lg border border-pastel-lilac bg-white text-ink-primary hover:bg-pastel-lilac/60"
                      >
                        <Minus className="h-3.5 w-3.5" strokeWidth={2} />
                      </motion.button>
                      <span className="w-6 text-center text-xs font-bold tabular-nums">
                        {item.qty}
                      </span>
                      <motion.button
                        whileTap={{ scale: 0.92 }}
                        onClick={() => updateQty(item.id, 1)}
                        className="flex h-9 w-9 items-center justify-center rounded-lg border border-pastel-lilac bg-white text-ink-primary hover:bg-pastel-lilac/60"
                      >
                        <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                      </motion.button>
                      <button
                        onClick={() => handleRemoveItem(item)}
                        aria-label="Hapus item"
                        className="ml-0.5 flex h-9 w-9 items-center justify-center rounded-lg text-ink-muted hover:bg-semantic-downBg hover:text-semantic-down"
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                      </button>
                    </div>
                  </motion.div>
                ))
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Summary & CTA Bottom */}
        <div className="mt-4 border-t border-white/80 pt-4">
          <div className="mb-3 grid grid-cols-2 gap-2">
            <button
              onClick={() => {
                if (voucherCode) {
                  setVoucher("", 0);
                } else if (demoMode) {
                  setVoucher("GENZ10", Math.round(totals.grossAmount * 0.1));
                } else {
                  setPromoDraft("");
                  setPromoInputOpen(true);
                }
              }}
              className={`flex h-9 items-center justify-center gap-1.5 rounded-control border text-xs font-semibold transition ${
                voucherCode
                  ? "border-accent-violet bg-pastel-lilac text-accent-violet"
                  : "border-pastel-lilac bg-white/85 text-ink-secondary hover:border-pastel-lavender"
              }`}
            >
              <Tag className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>{voucherCode ? `Promo: ${voucherCode}` : "Terapkan Promo"}</span>
            </button>

            <button
              onClick={() => handleHoldOrder("")}
              disabled={items.length === 0}
              className="flex h-9 items-center justify-center gap-1.5 rounded-control border border-pastel-lilac bg-white/85 text-xs font-semibold text-ink-secondary transition hover:border-pastel-lavender disabled:opacity-50"
            >
              <PauseCircle className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Hold (F4)</span>
            </button>
          </div>

          {promoInputOpen && !demoMode && (
            <div className="mb-3 flex gap-2">
              <input
                value={promoDraft}
                onChange={(e) => setPromoDraft(e.target.value.toUpperCase())}
                placeholder="Kode voucher..."
                className="h-9 flex-1 rounded-control border border-pastel-lavender bg-white px-3 font-mono text-xs uppercase text-ink-primary focus:border-accent-violet focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  if (promoDraft.trim()) setVoucher(promoDraft.trim().toUpperCase(), 0);
                  setPromoInputOpen(false);
                }}
                className="cta-pastel-gradient rounded-control px-3 text-xs font-semibold"
              >
                Pakai
              </button>
            </div>
          )}

          <div className="space-y-1.5 text-xs">
            <div className="flex justify-between text-ink-secondary">
              <span>Subtotal</span>
              <span className="font-medium tabular-nums">{formatIDR(totals.grossAmount)}</span>
            </div>
            {totals.discountAmount > 0 && (
              <div className="flex justify-between text-semantic-up">
                <span>Diskon</span>
                <span className="font-semibold tabular-nums">
                  -{formatIDR(totals.discountAmount)}
                </span>
              </div>
            )}
            <div className="flex justify-between text-ink-secondary">
              <span>Pajak ({taxRatePct}%)</span>
              <span className="font-medium tabular-nums">{formatIDR(totals.taxAmount)}</span>
            </div>
            {totals.roundingAmount !== 0 && (
              <div className="flex justify-between text-ink-muted">
                <span>Pembulatan</span>
                <span className="tabular-nums">{formatIDR(totals.roundingAmount)}</span>
              </div>
            )}
            <div className="flex items-center justify-between border-t border-pastel-lilac pt-2.5 text-base font-bold text-ink-primary">
              <span>Total Bayar</span>
              <AnimatedNumber value={totals.netAmount} />
            </div>
          </div>

          <motion.button
            whileTap={{ scale: 0.985 }}
            disabled={items.length === 0}
            onClick={() => {
              setPayError(null);
              setCashTendered(totals.netAmount);
              setPayModalOpen(true);
            }}
            className="cta-pastel-gradient mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-control text-sm font-bold shadow-bento disabled:opacity-45"
          >
            <span>Bayar Sekarang (F8)</span>
            <ArrowRight className="h-4 w-4" strokeWidth={2} />
          </motion.button>
        </div>
      </aside>

      {/* Member Picker Modal (Live Mode) */}
      <AnimatePresence>
        {memberModalOpen && !demoMode && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
          >
            <motion.div
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell w-full max-w-md space-y-3 p-6"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-ink-primary">Pilih Member / Pelanggan</h2>
                <button
                  onClick={() => setMemberModalOpen(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>
              <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCustomerId(null);
                    setCustomerName(null);
                    setMemberModalOpen(false);
                  }}
                  className="w-full rounded-tile border border-pastel-lilac bg-white/85 p-3 text-left text-xs font-semibold text-ink-secondary hover:border-pastel-lavender"
                >
                  Pelanggan Umum (Tanpa Member)
                </button>
                {(ops?.customers ?? []).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setSelectedCustomerId(c.id);
                      setCustomerName(c.name);
                      setMemberModalOpen(false);
                    }}
                    className={`w-full rounded-tile border p-3 text-left text-xs transition ${
                      selectedCustomerId === c.id
                        ? "border-accent-violet bg-pastel-lilac/70"
                        : "border-pastel-lilac bg-white/90 hover:border-pastel-lavender"
                    }`}
                  >
                    <p className="font-bold text-ink-primary">{c.name}</p>
                    <p className="mt-0.5 text-[11px] text-ink-secondary tabular-nums">
                      {c.phone_wa} • Poin: {c.points_balance}
                      {c.credit_enabled
                        ? ` • Sisa Limit Kasbon: ${formatIDR(
                            Math.max(0, Number(c.credit_limit) - Number(c.current_debt))
                          )}`
                        : ""}
                    </p>
                  </button>
                ))}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Glass Payment Modal */}
      <AnimatePresence>
        {(payModalOpen || checkoutSuccess) && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
          >
            <motion.div
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell w-full max-w-md p-6 sm:p-7"
            >
              {checkoutSuccess ? (
                <div className="py-3 text-center">
                  <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-semantic-upBg text-semantic-up">
                    <motion.div
                      initial={{ scale: 0.6, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={{ duration: 0.3, ease: SILKY_EASE }}
                    >
                      <Check className="h-8 w-8" strokeWidth={2.5} />
                    </motion.div>
                  </div>
                  <h2 className="text-xl font-bold text-ink-primary">Transaksi Berhasil</h2>
                  <p className="mt-1 font-mono text-xs text-ink-secondary">
                    {checkoutSuccess.invoice}
                  </p>
                  {checkoutSuccess.offline && (
                    <p className="mt-2 rounded-full bg-semantic-warnBg px-3 py-1 text-xs font-semibold text-semantic-warn">
                      Tersimpan di antrean offline • Akan sinkron otomatis saat online
                    </p>
                  )}
                  <div className="my-5 rounded-2xl border border-pastel-lilac bg-white/90 p-4">
                    <p className="text-xs text-ink-secondary">Kembalian</p>
                    <p className="mt-1 text-2xl font-bold text-ink-primary tabular-nums">
                      {formatIDR(checkoutSuccess.change)}
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      onClick={() => window.print()}
                      className="flex h-11 items-center justify-center gap-2 rounded-control border border-pastel-lavender bg-white text-xs font-semibold text-ink-primary"
                    >
                      <Printer className="h-4 w-4 text-accent-violet" strokeWidth={1.75} />
                      <span>Cetak Struk</span>
                    </button>
                    <button
                      onClick={() => {
                        setCheckoutSuccess(null);
                        setPayModalOpen(false);
                      }}
                      className="cta-pastel-gradient flex h-11 items-center justify-center rounded-control text-xs font-semibold"
                    >
                      Transaksi Baru
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="mb-5 flex items-center justify-between">
                    <div>
                      <h2 className="text-lg font-bold text-ink-primary">Pembayaran</h2>
                      <p className="text-xs text-ink-secondary">
                        Total tagihan:{" "}
                        <strong className="text-ink-primary tabular-nums">
                          {formatIDR(totals.netAmount)}
                        </strong>
                      </p>
                    </div>
                    <button
                      onClick={() => setPayModalOpen(false)}
                      className="flex h-9 w-9 items-center justify-center rounded-full bg-white/80 text-ink-secondary hover:text-ink-primary"
                    >
                      <X className="h-4 w-4" strokeWidth={1.75} />
                    </button>
                  </div>

                  <div className="mb-5 grid grid-cols-2 gap-2.5">
                    {[
                      { id: "cash" as const, label: "Tunai", icon: Banknote, bg: "#F4E7F8" },
                      { id: "qris" as const, label: "QRIS (MDR 0.7%)", icon: QrCode, bg: "#C3C7F4" },
                      { id: "bank_transfer" as const, label: "Transfer / EDC", icon: CreditCard, bg: "#E3AADD" },
                      { id: "kasbon" as const, label: "Kasbon Member", icon: UserPlus, bg: "#F2DDDC" },
                    ].map((m) => {
                      const Icon = m.icon;
                      const active = payMethod === m.id;
                      return (
                        <button
                          key={m.id}
                          onClick={() => setPayMethod(m.id)}
                          className={`flex items-center gap-2.5 rounded-tile border p-3 text-left text-xs font-semibold transition ${
                            active
                              ? "border-accent-violet bg-white shadow-bento text-accent-violet"
                              : "border-pastel-lilac bg-white/70 text-ink-secondary"
                          }`}
                        >
                          <span
                            className="flex h-8 w-8 items-center justify-center rounded-xl text-ink-primary"
                            style={{ backgroundColor: `${m.bg}88` }}
                          >
                            <Icon className="h-4 w-4" strokeWidth={1.75} />
                          </span>
                          <span>{m.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {payMethod === "cash" && (
                    <div className="mb-5">
                      <label className="mb-1.5 block text-xs font-semibold text-ink-secondary">
                        Uang Diterima (Tunai)
                      </label>
                      <input
                        type="number"
                        value={cashTendered}
                        onChange={(e) => setCashTendered(Number(e.target.value))}
                        className="h-12 w-full rounded-control border border-pastel-lavender bg-white px-4 text-base font-bold text-ink-primary tabular-nums focus:border-accent-violet focus:outline-none"
                      />
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        {[totals.netAmount, 50000, 100000, 200000].map((preset) => (
                          <button
                            key={preset}
                            onClick={() => setCashTendered(preset)}
                            className="rounded-full border border-pastel-lilac bg-white/85 px-3 py-1 text-xs font-semibold text-ink-primary tabular-nums hover:bg-pastel-lilac"
                          >
                            {preset === totals.netAmount ? "Uang Pas" : formatIDR(preset)}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {payError && (
                    <div
                      role="alert"
                      className="mb-4 flex items-center gap-2 rounded-control border border-semantic-down/30 bg-semantic-downBg px-3 py-2 text-xs font-medium text-semantic-down"
                    >
                      <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                      <span>{payError}</span>
                    </div>
                  )}

                  <motion.button
                    whileTap={{ scale: 0.985 }}
                    disabled={submittingPay}
                    onClick={() => void handleCompletePayment()}
                    className="cta-pastel-gradient flex h-12 w-full items-center justify-center gap-2 rounded-control text-sm font-bold disabled:opacity-55"
                  >
                    <span>
                      {submittingPay
                        ? "Memproses Transaksi..."
                        : "Konfirmasi & Selesaikan Transaksi"}
                    </span>
                    <ArrowRight className="h-4 w-4" strokeWidth={2} />
                  </motion.button>
                </>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
