'use client';
import { Star } from "lucide-react";
import { TillCalculator } from "@/components/pos/TillCalculator";
import { useDeviceList } from "@/hooks/useDeviceList";
import { useBankAccount, useQrisAccount } from "@/hooks/useQrisAccount";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { liveQuery } from "dexie";
import Decimal from "decimal.js";
import { makeBarcodeReader } from "@/lib/pos/barcode";
import { stockWindow, type StockLine } from "@/lib/pos/stock";
import { computeMdrPreview } from "@/lib/pos/mdr";
import { useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  Search,
  ScanBarcode,
  Usb,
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
  StickyNote,
  Bluetooth,
  MessageCircle,
  Split,
  UtensilsCrossed,
  Clock,
  Layers,
  Camera,
  RefreshCw,
  Store,
} from "lucide-react";
import { DEMO_POS_CATALOG, type PosCatalogItem } from "@/lib/demoData";
import { usePosCartStore, type CartItem, type PosOrderType } from "@/stores/usePosCartStore";
import { useShiftStore } from "@/stores/useShiftStore";
import { calculatePosTotals } from "@/lib/calculators/posMath";
import { lumaposApi } from "@/lib/api/client";
import { usePosLiveData } from "@/hooks/usePosLiveData";
import { useOwnerFilterStore } from "@/hooks/useOwnerLiveData";
import { formatIDR, formatSettlementIDR } from "@/lib/utils";
import { MOTION_SPRINGS, SILKY_EASE, modalVariants } from "@/lib/motion/presets";
import { useActiveRail } from "@/components/motion/ScrollControls";
import { AnimatedNumber } from "@/components/motion/AnimatedNumber";
import { NumericInput } from "@/components/ui/NumericInput";
import { offlineDb, type OfflineOrderRecord } from "@/lib/offline/dexieDb";
import {
  dismissConflictOfflineOrder,
  emitOfflineSyncUpdate,
  isTransportFailure,
  getOfflineQueueCounts,
  listConflictOfflineOrders,
  OFFLINE_SYNC_EVENT,
  retryConflictOfflineOrders,
  syncOfflineOrdersQueue,
} from "@/lib/offline/syncEngine";
import {
  buildWhatsappReceiptMessage,
  sendBluetooth, sendUsb, receiptBytes, drawerBytes,
  type ThermalReceiptPayload,
} from "@/lib/pos/escposBluetooth";

import { convertQris } from "@/lib/pos/nativeQris";
import { QRCodeSVG } from "qrcode.react";
import { RegisterTools } from "@/components/pos/RegisterTools";
import { useTillConnection } from "@/hooks/useTillConnection";
import { usePreference } from "@/components/owner/Beginner";

const DEMO_CATEGORIES = ["Semua", "Minuman", "Makanan", "Grosir", "Jasa"];
const PASTEL_ACCENTS = ["#F4E7F8", "#C3C7F4", "#F2DDDC", "#F6BCBA", "#E3AADD", "#C8A8E9"];
const ORDER_TYPES: { id: PosOrderType; label: string }[] = [
  { id: "retail", label: "Ritel" },
  { id: "dine_in", label: "Dine-In" },
  { id: "takeaway", label: "Takeaway" },
  { id: "ojol", label: "Ojol" },
  { id: "service", label: "Jasa" },
];

interface RawCatalogRow {
  id: string;
  category_id: string | null;
  sku: string;
  barcode: string | null;
  name: string;
  image_url?: string | null;
  product_type: "single" | "variant" | "service" | "bundle" | "raw_material" | "semi_finished";
  sell_price: number | string;
  ojol_price: number | string;
  track_inventory: boolean;
  qty_on_hand: number | string;
  reorder_point: number | string;
  variants?: {
    id: string;
    sku: string;
    barcode?: string | null;
    variant_name: string;
    sell_price: number | string;
    ojol_price?: number | string | null;
    qty_on_hand: number | string;
  }[];
  uom_conversions?: {
    unit_id: string;
    unit_short: string;
    conversion_factor: number | string;
    sell_price: number | string | null;
  }[];
  price_tiers?: {
    variant_id?: string | null;
    min_qty: number | string;
    max_qty?: number | string | null;
    tier_price: number | string;
  }[];
}

function buildSmartCashPresets(netAmount: number): number[] {
  const safeNet = Math.max(0, Math.round(netAmount));
  if (safeNet <= 0) return [0];
  const candidates = new Set<number>([safeNet]);
  const roundUp = (step: number) => Math.ceil(safeNet / step) * step;
  for (const val of [
    roundUp(10_000),
    roundUp(50_000),
    roundUp(100_000),
    50_000,
    100_000,
    200_000,
    500_000,
    1_000_000,
  ]) {
    if (val > safeNet) candidates.add(val);
  }
  return Array.from(candidates)
    .sort((a, b) => a - b)
    .slice(0, 4);
}

function normalizeRatePct(value: number, limit = 25): number {
  if (!Number.isFinite(value)) return 0;
  return new Decimal(Math.min(limit, Math.max(0, value)))
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
    .toNumber();
}

function computeSurchargeAmount(baseAmount: number, pct: number): number {
  if (baseAmount <= 0 || pct <= 0) return 0;
  return new Decimal(baseAmount)
    .times(new Decimal(pct).div(100))
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
    .toNumber();
}

function buildMdrPresetRates(accountRate: number, limit = 25): number[] {
  const presets = [0, 0.3, 0.7, 1];
  const rate = normalizeRatePct(accountRate, limit);
  if (rate > 0 && !presets.includes(rate)) presets.push(rate);
  return presets.sort((a, b) => a - b);
}

function MdrRateField({
  id = "edc-rate",
  limit,
  label,
  value,
  presets,
  onChange,
}: {
  id?: string;
  limit?: number;
  label: string;
  value: number;
  presets: number[];
  onChange: (value: number) => void;
}) {
  return (
    <div className="mb-3 rounded-xl border border-pastel-lavender/70 bg-white px-3 py-2.5 text-left">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-[11px] font-bold text-ink-primary">{label}</label>
        <div className="flex items-center gap-1">
          <NumericInput
            id={id}
            allowDecimal
            value={value}
            onChange={(v) => onChange(normalizeRatePct(v, limit))}
            placeholder="0"
            className="h-8 w-20 rounded-lg border border-pastel-lavender bg-white px-2 text-right text-xs font-bold text-ink-primary tabular-nums focus:border-accent-violet focus:outline-none"
          />
          <span className="text-xs font-bold text-ink-secondary">%</span>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {presets.map((rate) => {
          const selected = Math.abs(value - rate) < 0.001;
          return (
            <button
              key={`mdr-preset-${rate}`}
              type="button"
              aria-pressed={selected}
              onClick={() => onChange(rate)}
              className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold tabular-nums transition ${
                selected
                  ? "border-accent-violet bg-pastel-lilac text-accent-violet"
                  : "border-pastel-lilac bg-white text-ink-secondary hover:bg-pastel-lilac/40"
              }`}
            >
              {rate === 0 ? "0%" : `${rate}%`}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const MAX_MANUAL_CART_QTY = new Decimal(99999);

function sumCartQty(list: Pick<CartItem, "qty">[]): number {
  return list
    .reduce((acc, i) => acc.plus(i.qty), new Decimal(0))
    .toDecimalPlaces(4)
    .toNumber();
}

function CartQtyInput({
  item,
  maxStock,
  onSetQty,
  onAuditDecrease,
  onStockLimit,
}: {
  item: CartItem;
  maxStock: Decimal;
  onSetQty: (id: string, qty: number) => void;
  onAuditDecrease: (item: CartItem, decreasedBy: number) => void;
  onStockLimit: (message: string) => void;
}) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(() => String(item.qty));
  const draftRef = useRef(String(item.qty));
  const startQtyRef = useRef(item.qty);

  const updateDraft = (next: string) => {
    draftRef.current = next;
    setDraft(next);
  };

  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={`Jumlah ${item.name}`}
      title={`Ubah jumlah ${item.name}`}
      value={focused ? draft : String(item.qty)}
      onFocus={(e) => {
        startQtyRef.current = item.qty;
        updateDraft(String(item.qty));
        setFocused(true);
        e.currentTarget.select();
      }}
      onChange={(e) => {
        const normalized = e.target.value.replace(/,/g, ".").replace(/[^0-9.]/g, "");
        const dotIdx = normalized.indexOf(".");
        const intPartRaw = dotIdx === -1 ? normalized : normalized.slice(0, dotIdx);
        const decPart =
          dotIdx === -1 ? null : normalized.slice(dotIdx + 1).replace(/\./g, "").slice(0, 4);
        const intPart = intPartRaw.length > 1 ? intPartRaw.replace(/^0+/, "") || "0" : intPartRaw;
        const cleaned = decPart === null ? intPart : `${intPart || "0"}.${decPart}`;

        if (cleaned === "" || cleaned === ".") {
          updateDraft(cleaned);
          return;
        }
        const parsed = new Decimal(cleaned);
        if (parsed.lte(0)) {
          updateDraft(cleaned);
          return;
        }
        const cap = maxStock.isFinite()
          ? Decimal.min(maxStock, MAX_MANUAL_CART_QTY)
          : MAX_MANUAL_CART_QTY;
        if (parsed.gt(cap)) {
          if (cap.gt(0)) {
            const clamped = cap.toDecimalPlaces(4, Decimal.ROUND_DOWN).toNumber();
            updateDraft(String(clamped));
            onSetQty(item.id, clamped);
            if (maxStock.isFinite() && maxStock.lte(MAX_MANUAL_CART_QTY)) {
              onStockLimit(`Stok ${item.name} tersedia maksimal ${clamped}.`);
            }
          } else {
            updateDraft(String(item.qty));
            onStockLimit(`Stok ${item.name} tidak cukup.`);
          }
          return;
        }
        updateDraft(cleaned);
        onSetQty(item.id, parsed.toDecimalPlaces(4, Decimal.ROUND_DOWN).toNumber());
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          const startQty = startQtyRef.current;
          updateDraft(String(startQty));
          onSetQty(item.id, startQty);
          e.currentTarget.blur();
        }
      }}
      onBlur={() => {
        const raw = draftRef.current;
        const startQty = startQtyRef.current;
        const isBlankOrZero =
          raw === "" || raw === "." || !Number.isFinite(Number(raw)) || new Decimal(raw).lte(0);
        if (isBlankOrZero) {
          onSetQty(item.id, startQty);
          setFocused(false);
          return;
        }
        const finalQty = new Decimal(raw).toDecimalPlaces(4, Decimal.ROUND_DOWN).toNumber();
        if (finalQty < startQty) {
          const diff = new Decimal(startQty).minus(finalQty).toDecimalPlaces(4).toNumber();
          if (diff > 0) onAuditDecrease(item, diff);
        }
        setFocused(false);
      }}
      className="h-8 w-11 rounded-lg border border-pastel-lilac bg-white px-1 text-center text-xs font-bold tabular-nums text-ink-primary transition focus:border-accent-violet focus:outline-none"
    />
  );
}

function playScanBeep() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = 880;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.06);
    setTimeout(() => void ctx.close(), 120);
  } catch {
    // Abaikan jika browser memblokir audio otomatis
  }
}

export default function PosCashierPage() {
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState("Semua");
  const [storageError, setStorageError] = useState(false);
  const submittingRef = useRef(false);
  const [scanNotice, setScanNotice] = useState("");
  const [widePaper, saveWidePaper] = usePreference("lumapos:printer:80mm", false);
  const paper = widePaper ? 80 : 58;
  const [drawerTransport, setDrawerTransport] = useState("usb");
  const pulsedInvoice = useRef("");
  const [drawerSent, setDrawerSent] = useState(false);
  const printLock = useRef(false);
  const [pendingOfflineCount, setPendingOfflineCount] = useState(0);
  const [conflictOfflineCount, setConflictOfflineCount] = useState(0);
  const [conflictModalOpen, setConflictModalOpen] = useState(false);
  const [conflictRecords, setConflictRecords] = useState<OfflineOrderRecord[]>([]);
  const [syncingOffline, setSyncingOffline] = useState(false);
  const [cameraScanOpen, setCameraScanOpen] = useState(false);
  const [cameraScanError, setCameraScanError] = useState<string | null>(null);
  const [cameraScanStatus, setCameraScanStatus] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [cameraFacing, setCameraFacing] = useState<"environment" | "user">("environment");
  const [payModalOpen, setPayModalOpen] = useState(false);
  const [payMethod, setPayMethod] = useState<"cash" | "qris" | "bank_transfer" | "kasbon">("cash");
  const [splitEnabled, setSplitEnabled] = useState(false);
  const [splitMethod2, setSplitMethod2] = useState<"cash" | "qris" | "bank_transfer">("qris");
  const [splitAmount1, setSplitAmount1] = useState<number>(0);
  const [qrisOverride, setQrisOverride] = useState<{
    accountId: string; ratePct: number; freeThrough: number;
  } | null>(null);
  const [manualEdcMdrPct, setManualEdcMdrPct] = useState<number>(0);
  const [edcMdrTouched, setEdcMdrTouched] = useState<boolean>(false);
  const [cashTendered, setCashTendered] = useState<number>(0);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [btPrinting, setBtPrinting] = useState(false);
  const [btFeedback, setBtFeedback] = useState<string | null>(null);
  const [submittingPay, setSubmittingPay] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [memberModalOpen, setMemberModalOpen] = useState(false);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [memberSearch, setMemberSearch] = useState("");
  const [quickMemberOpen, setQuickMemberOpen] = useState(false);
  const [newMemberName, setNewMemberName] = useState("");
  const [newMemberPhone, setNewMemberPhone] = useState("");
  const [savingMember, setSavingMember] = useState(false);
  const [memberErr, setMemberErr] = useState<string | null>(null);
  const [selectedTableNumber, setSelectedTableNumber] = useState("");
  const [dineInGuestName, setDineInGuestName] = useState("");
  const [dineInGuestCount, setDineInGuestCount] = useState<number>(2);
  const [optionPickerProduct, setOptionPickerProduct] = useState<PosCatalogItem | null>(null);
  const [promoInputOpen, setPromoInputOpen] = useState(false);
  const [promoDraft, setPromoDraft] = useState("");
  const [promoError, setPromoError] = useState<string | null>(null);
  const [checkoutSuccess, setCheckoutSuccess] = useState<{
    invoice: string;
    localKey?: string;
    verificationOnly?: boolean;
    publicToken?: string;
    change: number;
    paid: number;
    netAmount: number;
    grossAmount: number;
    discountAmount: number;
    serviceChargeAmount: number;
    taxAmount: number;
    roundingAmount: number;
    paymentSurchargeAmount: number;
    payMethod: string;
    payLabel: string;
    orderType: string;
    items: {
      name: string;
      qty: number;
      unitPrice: number;
      modifiersTotal?: number;
      itemDiscountPct: number;
      kitchenNotes?: string;
    }[];
    offline: boolean;
    cashReceipt?: boolean;
  } | null>(null);

  const { demoMode, me, ops, effectiveOutletId, invalidatePos } = usePosLiveData();
  const { selectedOutletId, setSelectedOutletId } = useOwnerFilterStore();
  const connection = useTillConnection(demoMode);
  const isOnline = connection !== "offline";
  const canSwitchBranch = me?.role === "owner" || me?.role === "co_owner_finance";
  const ownerOutletsQuery = useQuery({
    queryKey: ["owner-staff", "directory", me?.businessId, me?.userId, me?.role, me?.outletId],
    queryFn: () => lumaposApi.getOutletDirectory(),
    enabled: !demoMode && Boolean(me?.businessId) && canSwitchBranch,
    staleTime: 60_000,
  });
  const switchableOutlets = useMemo(
    () => (ownerOutletsQuery.data?.outlets ?? []).filter((o) => o.is_active !== false),
    [ownerOutletsQuery.data?.outlets]
  );
  const demoShift = useShiftStore();

  const {
    orderType,
    setOrderType,
    customerId: selectedCustomerId,
    customerName,
    setCustomer,
    items,
    addItem: appendItem,
    updateQty,
    setQty,
    setItemDiscount,
    setItemMeta,
    syncItemPrices,
    removeItem,
    clearCart,
    voucherCode,
    voucherDiscountAmount,
    setVoucher,
    heldOrders,
    holdCurrentOrder,
    attachHeldRemoteId,
    resumeHeldOrder,
  } = usePosCartStore();

  // Baca query ?table=...&guest=...&count=... dari tombol "Buka di Mesin Kasir & Bayar" di Denah Meja
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const tbl = params.get("table")?.trim();
    if (!tbl) return;
    setOrderType("dine_in");
    setSelectedTableNumber(tbl);
    const guest = params.get("guest")?.trim();
    if (guest) setDineInGuestName(guest);
    const cnt = Number(params.get("count") ?? "");
    if (Number.isFinite(cnt) && cnt >= 1) setDineInGuestCount(Math.min(50, Math.round(cnt)));
  }, [setOrderType]);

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
        imageUrl: row.image_url ?? undefined,
        tierHint: firstTier
          ? `${Number(firstTier.min_qty)}+ ${formatIDR(Number(firstTier.tier_price))}`
          : undefined,
        priceTiers: (row.price_tiers ?? []).map((pt) => ({
          variantId: pt.variant_id ?? null,
          minQty: Number(pt.min_qty),
          maxQty: pt.max_qty !== null && pt.max_qty !== undefined ? Number(pt.max_qty) : null,
          tierPrice: Number(pt.tier_price),
        })),
        variants: (row.variants ?? []).map((v) => ({
          id: v.id,
          sku: v.sku,
          barcode: v.barcode ?? null,
          variantName: v.variant_name,
          sellPrice: Number(v.sell_price),
          ojolPrice: Number(v.ojol_price ?? v.sell_price),
          qtyOnHand: Number(v.qty_on_hand),
        })),
        uomConversions: (row.uom_conversions ?? []).map((u) => {
          const explicit =
            u.sell_price !== null && u.sell_price !== undefined ? Number(u.sell_price) : null;
          return {
            unitId: u.unit_id,
            unitShort: u.unit_short,
            conversionFactor: Number(u.conversion_factor),
            explicitSellPrice: explicit,
            sellPrice:
              explicit !== null
                ? explicit
                : new Decimal(row.sell_price)
                    .times(u.conversion_factor)
                    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
                    .toNumber(),
          };
        }),
      };
    });
  }, [demoMode, catalogQuery.data, ops?.categories]);

  const resolveCatalogPrice = useCallback(
    (
      p: PosCatalogItem,
      opts?: { variantId?: string | null; unitId?: string | null; qty?: number }
    ): number => {
      const qty = opts?.qty !== undefined && opts.qty > 0 ? opts.qty : 1;
      const variant = opts?.variantId
        ? p.variants?.find((v) => v.id === opts.variantId)
        : undefined;
      let basePrice = variant
        ? orderType === "ojol"
          ? variant.ojolPrice ?? variant.sellPrice
          : variant.sellPrice
        : orderType === "ojol"
        ? p.ojolPrice
        : p.sellPrice;

      if (opts?.unitId) {
        const uom = p.uomConversions?.find((u) => u.unitId === opts.unitId);
        if (uom) {
          if (uom.explicitSellPrice !== null && uom.explicitSellPrice !== undefined) {
            return uom.explicitSellPrice;
          }
          return new Decimal(basePrice)
            .times(uom.conversionFactor)
            .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
            .toNumber();
        }
      }

      // Harga grosir bertingkat (satuan dasar, cocok dengan SQL process_pos_checkout)
      const matchingTiers = (p.priceTiers ?? [])
        .filter(
          (t) =>
            (t.variantId === null || t.variantId === undefined || t.variantId === (opts?.variantId ?? null)) &&
            qty >= t.minQty &&
            (t.maxQty === null || t.maxQty === undefined || qty <= t.maxQty)
        )
        .sort((a, b) => {
          const aSpec = a.variantId ? 1 : 0;
          const bSpec = b.variantId ? 1 : 0;
          if (bSpec !== aSpec) return bSpec - aSpec;
          return b.minQty - a.minQty;
        });
      if (matchingTiers.length > 0) {
        basePrice = matchingTiers[0].tierPrice;
      }
      return basePrice;
    },
    [orderType]
  );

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

  const visibleOrderTypes = useMemo(() => {
    const modes = ops?.outlet?.enabled_modes;
    if (demoMode || !modes || modes.length === 0 || modes.includes("hybrid")) {
      return ORDER_TYPES;
    }
    const allowed = ORDER_TYPES.filter((t) => {
      if (t.id === "retail") return modes.includes("retail");
      if (t.id === "dine_in" || t.id === "takeaway" || t.id === "ojol") return modes.includes("fnb");
      if (t.id === "service") return modes.includes("service");
      return true;
    });
    return allowed.length > 0 ? allowed : ORDER_TYPES;
  }, [demoMode, ops?.outlet?.enabled_modes]);

  useEffect(() => {
    if (!visibleOrderTypes.some((t) => t.id === orderType)) {
      setOrderType(visibleOrderTypes[0].id);
    }
  }, [visibleOrderTypes, orderType, setOrderType]);

  // Otomatis sinkronkan harga item (termasuk Varian Ojol, Multi-UoM Ojol, & Harga Grosir Bertingkat)
  const itemsPricingKey = items
    .map((i) => `${i.id}:${i.productId}:${i.variantId ?? ""}:${i.unitId ?? ""}:${i.qty}`)
    .join("|");
  useEffect(() => {
    if (catalogItems.length === 0 || items.length === 0) return;
    const byId = new Map(catalogItems.map((p) => [p.id, p]));
    syncItemPrices((item) => {
      const prod = byId.get(item.productId);
      if (!prod) return undefined;
      return resolveCatalogPrice(prod, {
        variantId: item.variantId,
        unitId: item.unitId,
        qty: item.qty,
      });
    });
  }, [orderType, catalogItems, itemsPricingKey, items.length, resolveCatalogPrice, syncItemPrices]);

  // Basis subtotal setelah diskon per baris (dibulatkan 2 desimal per baris identik dengan SQL & posMath.ts)
  const cartBaseAfterItemDiscount = useMemo(() => {
    return items.reduce((acc, item) => {
      const lineGross = new Decimal(item.unitPrice)
        .plus(item.modifiersTotal)
        .times(item.qty)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const lineDisc = lineGross
        .times(new Decimal(item.itemDiscountPct).div(100))
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      return acc.plus(lineGross.minus(lineDisc));
    }, new Decimal(0));
  }, [items]);

  const matchedLiveVoucher = useMemo(() => {
    if (!voucherCode || demoMode) return null;
    return (
      (ops?.vouchers ?? []).find((v) => v.code.toUpperCase() === voucherCode.toUpperCase()) ?? null
    );
  }, [voucherCode, demoMode, ops?.vouchers]);

  const voucherIneligibleReason = useMemo(() => {
    if (!voucherCode || demoMode || !matchedLiveVoucher) return null;
    const minOrder = new Decimal(matchedLiveVoucher.min_order_amount ?? 0);
    if (cartBaseAfterItemDiscount.lt(minOrder)) {
      return `Minimal belanja ${formatIDR(minOrder.toNumber())} (setelah diskon item) untuk voucher ${voucherCode}.`;
    }
    return null;
  }, [voucherCode, demoMode, matchedLiveVoucher, cartBaseAfterItemDiscount]);

  // Hitung diskon voucher secara live agar nominal langsung berubah sebelum klik Bayar
  const computedVoucherDiscount = useMemo(() => {
    if (!voucherCode) return 0;
    if (demoMode) {
      if (voucherCode.toUpperCase() === "GENZ10") {
        return cartBaseAfterItemDiscount.times(0.1).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
      }
      return Decimal.min(cartBaseAfterItemDiscount, voucherDiscountAmount).toNumber();
    }
    if (!matchedLiveVoucher) return 0;

    const minOrder = new Decimal(matchedLiveVoucher.min_order_amount ?? 0);
    if (cartBaseAfterItemDiscount.lt(minOrder)) return 0;

    let disc =
      matchedLiveVoucher.discount_type === "percentage"
        ? cartBaseAfterItemDiscount.times(new Decimal(matchedLiveVoucher.discount_value).div(100))
        : new Decimal(matchedLiveVoucher.discount_value);
    if (
      matchedLiveVoucher.max_discount_amount !== null &&
      matchedLiveVoucher.max_discount_amount !== undefined
    ) {
      disc = Decimal.min(disc, new Decimal(matchedLiveVoucher.max_discount_amount));
    }
    return Decimal.min(cartBaseAfterItemDiscount, Decimal.max(0, disc))
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      .toNumber();
  }, [voucherCode, demoMode, voucherDiscountAmount, matchedLiveVoucher, cartBaseAfterItemDiscount]);

  const totals = useMemo(() => {
    return calculatePosTotals({
      items: items.map((i) => ({
        unitPrice: i.unitPrice,
        modifiersTotal: i.modifiersTotal,
        qty: i.qty,
        itemDiscountPct: i.itemDiscountPct,
      })),
      voucherDiscountAmount: computedVoucherDiscount,
      taxRatePct,
      taxInclusive,
      serviceChargePct,
      roundingUnit: roundingUnit === 100 || roundingUnit === 500 ? roundingUnit : 0,
    });
  }, [items, computedVoucherDiscount, taxRatePct, taxInclusive, serviceChargePct, roundingUnit]);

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
          cancelledValue: new Decimal(item.unitPrice)
            .times(cancelledQty)
            .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
            .toNumber(),
          cartSnapshot: items,
        })
        .catch(() => {});
    },
    [demoMode, effectiveOutletId, liveShift?.id, items]
  );

  const branchHeldOrders = useMemo(() => {
    if (demoMode || !effectiveOutletId) return heldOrders;
    return heldOrders.filter((h) => (!h.outletId || h.outletId === effectiveOutletId)
      && (!h.remoteId || !ops || ops.heldOrders.some((row) => row.id === h.remoteId)));
  }, [demoMode, effectiveOutletId, heldOrders, ops]);

  const [holdNotice, setHoldNotice] = useState("");
  const [holdBusy, setHoldBusy] = useState(false);
  const handleSavedOrder = async (remove: boolean) => {
    const target = branchHeldOrders[0];
    if (!target || holdBusy) return;
    if (!remove && items.length && !window.confirm("Ganti keranjang aktif dengan pesanan tersimpan?")) return;
    const reason = remove ? window.prompt("Alasan menghapus " + target.label + " untuk Admin Utama")?.trim() : "";
    if (remove && !reason) return;
    setHoldBusy(true);
    setHoldNotice("");
    try {
      if (!demoMode && target.remoteId) {
        const result = await lumaposApi.patchPosOperations({
          action: remove ? "delete_held_order" : "resume_held_order", heldOrderId: target.remoteId, reason,
        }) as { status?: string };
        invalidatePos();
        if (result.status === "pending") {
          setHoldNotice("Penghapusan menunggu persetujuan Admin Utama.");
          return;
        }
      } else if (!demoMode && remove) {
        setHoldNotice("Pesanan belum tersinkron. Lanjutkan pesanan atau coba lagi setelah tersinkron.");
        return;
      }
      if (remove) {
        usePosCartStore.setState((s) => ({ heldOrders: s.heldOrders.filter((h) => h.id !== target.id) }));
      } else {
        setSelectedTableNumber(resumeHeldOrder(target.id)?.tableNumber ?? "");
      }
    } catch (err) {
      setHoldNotice((err as Error).message);
    } finally {
      setHoldBusy(false);
    }
  };

  const handleHoldOrder = useCallback(
    (label: string) => {
      if (items.length === 0) return;
      const finalLabel =
        label ||
        `Hold ${new Date().toLocaleTimeString("id-ID", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        })}`;
      const snapshot = [...items];
      const estTotal = totals.netAmount;
      const tblSnap = selectedTableNumber.trim() || null;
      const localHoldId = holdCurrentOrder(finalLabel, {
        outletId: effectiveOutletId ?? null,
        tableNumber: tblSnap,
      });
      setSelectedTableNumber("");
      setDineInGuestName("");
      setDineInGuestCount(2);
      setMobileCartOpen(false);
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
          .then((created) => {
            const remoteId = (created as { id?: string } | null)?.id;
            if (localHoldId && remoteId) attachHeldRemoteId(localHoldId, remoteId);
            invalidatePos();
          })
          .catch(() => {});
      }
    },
    [
      items,
      totals.netAmount,
      selectedTableNumber,
      holdCurrentOrder,
      attachHeldRemoteId,
      demoMode,
      effectiveOutletId,
      liveShift?.id,
      orderType,
      invalidatePos,
    ]
  );

  const offlineScope = useMemo(() => {
    if (demoMode) return { businessId: "demo-biz", outletId: "demo-outlet", userId: "demo" };
    if (!me?.businessId || !effectiveOutletId) return null;
    return { businessId: me.businessId, outletId: effectiveOutletId, userId: me.userId };
  }, [demoMode, me?.businessId, me?.userId, effectiveOutletId]);

  const [reservations, setReservations] = useState<StockLine[]>([]);
  useEffect(() => {
    setReservations([]);
    if (!offlineScope || demoMode) return;
    const sub = liveQuery(() => offlineDb.offlineOrders.where("business_id").equals(offlineScope.businessId)
      .filter(r => r.outlet_id === offlineScope.outletId && (!r.cashier_id || r.cashier_id === offlineScope.userId)
        && ["confirming", "pending", "syncing"].includes(r.sync_status) && !r.verify_only)
      .toArray()).subscribe({
        next(rows) {
          setReservations(rows.flatMap(({ payload }) => Array.isArray(payload.items)
            ? payload.items.map(i => ({ productId: i.product_id, variantId: i.variant_id,
                conversionFactor: Number(i.conversion_factor ?? 1), qty: Number(i.qty) })) : []));
        },
        error: () => setStorageError(true),
      });
    return () => sub.unsubscribe();
  }, [offlineScope, demoMode]);
  const stock = useMemo(() => stockWindow(catalogItems, reservations), [catalogItems, reservations]);
  // Read the latest store value for fast taps and consecutive scanner events in the same render.
  const addItem = useCallback((line: Parameters<typeof appendItem>[0]) => {
    if (!stock.fits(line, usePosCartStore.getState().items)) {
      setScanNotice(`Stok ${line.name} tidak cukup.`);
      return false;
    }
    appendItem(line);
    return true;
  }, [stock, appendItem]);
  const overLimit = items.find(item => stock.remaining(item, items).lt(0));
  const stockWarning = overLimit ? `Periksa stok ${overLimit.name}. Kurangi jumlah sebelum membayar.` : "";

  const localKey = checkoutSuccess?.localKey;
  useEffect(() => {
    if (!localKey || !offlineScope) return;
    const subscription = liveQuery(() => offlineDb.offlineOrders.get(localKey)).subscribe({
      next(row) {
        if (!row?.server_invoice || row.sync_status !== "synced" ||
          row.business_id !== offlineScope.businessId || row.outlet_id !== offlineScope.outletId ||
          row.cashier_id !== offlineScope.userId) return;
        setCheckoutSuccess((prev) => prev?.localKey === localKey
          ? { ...prev, invoice: row.server_invoice!, offline: false, localKey: undefined }
          : prev);
      },
      error() { setStorageError(true); },
    });
    return () => subscription.unsubscribe();
  }, [localKey, offlineScope]);

  const queueGeneration = useRef(0);
  const refreshOfflineCount = useCallback(async () => {
    const generation = ++queueGeneration.current;
    try {
      const counts = await getOfflineQueueCounts(offlineScope);
      if (generation !== queueGeneration.current) return;
      if (offlineScope && !demoMode) {
        try {
          // Public recovery screen gets only counts for this tab, never a cart or a receipt.
          sessionStorage.setItem("lumapos:queue-summary", JSON.stringify({
            ...counts, at: Date.now(), businessId: offlineScope.businessId, userId: offlineScope.userId,
          }));
        } catch { /* The queue itself lives in IndexedDB. */ }
      }
      setStorageError(false);
      setPendingOfflineCount(counts.pending);
      setConflictOfflineCount(counts.conflicts);
      if (counts.conflicts > 0) {
        const list = await listConflictOfflineOrders(offlineScope);
        if (generation === queueGeneration.current) setConflictRecords(list);
      } else {
        setConflictRecords([]);
      }
    } catch {
      setStorageError(true);
    }
  }, [offlineScope, demoMode]);

  const handleManualOfflineSync = useCallback(async () => {
    if (syncingOffline || !navigator.onLine) return;
    setSyncingOffline(true);
    try {
      if (demoMode) {
        await offlineDb.offlineOrders
          .where("business_id")
          .equals("demo-biz")
          .modify({ sync_status: "synced", payload: {} });
        await refreshOfflineCount();
        return;
      }
      const res = await syncOfflineOrdersQueue(offlineScope);
      setPendingOfflineCount(res.remaining);
      setConflictOfflineCount(res.conflicts);
      await refreshOfflineCount();
      if (res.synced > 0) {
        invalidatePos();
      }
    } catch {
      setStorageError(true);
    } finally {
      setSyncingOffline(false);
    }
  }, [syncingOffline, demoMode, offlineScope, invalidatePos, refreshOfflineCount]);

  // Monitor status online/offline browser & event sync dari engine layout
  useEffect(() => {
    const generation = queueGeneration;
    void refreshOfflineCount();
    const onUp = () => { void refreshOfflineCount(); };
    const onSyncUpdated = () => {
      void refreshOfflineCount();
      invalidatePos();
    };
    const onOtherTab = (event: StorageEvent) => {
      if (event.key === OFFLINE_SYNC_EVENT) onSyncUpdated();
    };
    window.addEventListener("storage", onOtherTab);
    window.addEventListener("online", onUp);
    window.addEventListener(OFFLINE_SYNC_EVENT, onSyncUpdated);
    return () => {
      generation.current += 1;
      window.removeEventListener("storage", onOtherTab);
      window.removeEventListener("online", onUp);
      window.removeEventListener(OFFLINE_SYNC_EVENT, onSyncUpdated);
    };
  }, [refreshOfflineCount, invalidatePos]);

  const calculator = useRef<HTMLButtonElement>(null);
  const favoritesKey = offlineScope ? "lumapos:products:" +
    [offlineScope.businessId, offlineScope.userId, me?.role, offlineScope.outletId].join(":") : "";
  const favorites = useDeviceList(favoritesKey);
  const starred = useMemo(() => new Set(favorites.ids), [favorites.ids]);
  const [favoriteScope, setFavoriteScope] = useState("");
  const onlyFavorites = !!favoritesKey && favoriteScope === favoritesKey;
  const toggleFavorites = useCallback(() => {
    setActiveCategory("Semua");
    setFavoriteScope(prev => prev === favoritesKey ? "" : favoritesKey);
  }, [favoritesKey]);
  const categoryRef = useActiveRail<HTMLDivElement>(onlyFavorites ? "favorites" : activeCategory, categories.length);
  const gridRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    gridRef.current?.scrollTo({ top: 0 });
  }, [onlyFavorites, activeCategory, searchQuery, effectiveOutletId]);

  useEffect(() => {
    if (!categories.includes(activeCategory)) setActiveCategory("Semua");
  }, [categories, activeCategory]);

  useEffect(() => {
    if (!mobileCartOpen) return;
    const desktop = window.matchMedia("(min-width: 768px)");
    const resetSheet = () => {
      if (desktop.matches) setMobileCartOpen(false);
    };
    desktop.addEventListener("change", resetSheet);
    return () => desktop.removeEventListener("change", resetSheet);
  }, [mobileCartOpen]);

  const dialog = cameraScanOpen ? "camera" : conflictModalOpen ? "conflict"
    : payModalOpen || checkoutSuccess ? "payment" : optionPickerProduct ? "options"
    : memberModalOpen && !demoMode ? "member" : mobileCartOpen ? "cart" : null;

  useEffect(() => {
    if (!dialog) return;
    const panel = document.getElementById(`pos-${dialog}`);
    if (!panel) return;
    const previous = document.activeElement;
    const background: HTMLElement[] = [];
    // Keep keyboard navigation inside the top layer, including nested checkout.
    for (let node = panel; node.parentElement && !node.hasAttribute("data-performance-mode"); node = node.parentElement) {
      for (const sibling of Array.from(node.parentElement.children)) {
        if (sibling instanceof HTMLElement && sibling !== node && !(sibling instanceof HTMLDialogElement) && !sibling.inert) {
          sibling.inert = true;
          background.push(sibling);
        }
      }
    }
    panel.focus({ preventScroll: true });
    return () => {
      for (const element of background) element.inert = false;
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
  }, [dialog]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || submittingPay || btPrinting || document.querySelector("dialog[open]")) return;
      if (dialog === "camera") setCameraScanOpen(false);
      else if (dialog === "conflict") setConflictModalOpen(false);
      else if (dialog === "payment") {
        if (checkoutSuccess) setMobileCartOpen(false);
        setPayModalOpen(false);
        setCheckoutSuccess(null);
      } else if (dialog === "options") setOptionPickerProduct(null);
      else if (dialog === "member") {
        setMemberSearch("");
        setQuickMemberOpen(false);
        setMemberModalOpen(false);
      } else if (promoInputOpen) setPromoInputOpen(false);
      else if (dialog === "cart") setMobileCartOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dialog, submittingPay, checkoutSuccess, promoInputOpen, btPrinting]);

  const hasCatalogFilter = onlyFavorites || Boolean(searchQuery.trim()) || activeCategory !== "Semua";
  const filteredProducts = useMemo(() => {
    return catalogItems.filter((p) => {
      const matchCat = onlyFavorites ? starred.has(p.id) : activeCategory === "Semua" || p.category === activeCategory;
      const q = searchQuery.trim().toLowerCase();
      const matchQuery =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q);
      return matchCat && matchQuery;
    });
  }, [catalogItems, activeCategory, searchQuery, onlyFavorites, starred]);

  const handleSelectProduct = (p: PosCatalogItem) => {
    const hasVariants = (p.variants?.length ?? 0) > 0;
    const isOut = stock.soldOut(p, items);
    if (isOut) return;
    if (hasVariants || (p.uomConversions?.length ?? 0) > 0) {
      setOptionPickerProduct(p);
      return;
    }
    const existingQty = items.find((i) => i.productId === p.id && !i.variantId && !i.unitId)?.qty ?? 0;
    const effectivePrice = resolveCatalogPrice(p, { qty: existingQty + 1 });
    addItem({
      productId: p.id,
      name: p.name,
      unitPrice: effectivePrice,
    });
  };

  const matchAndAddBarcode = useCallback(
    (raw: string): { ok: boolean; label?: string; reason?: string } => {
      const q = raw.trim().toLowerCase();
      if (!q) return { ok: false };

      for (const p of catalogItems) {
        const matchedVariant = p.variants?.find(
          (v) =>
            (v.barcode && v.barcode.toLowerCase() === q) || v.sku.toLowerCase() === q
        );
        if (matchedVariant) {
          if (!stock.fits({ productId: p.id, variantId: matchedVariant.id }, usePosCartStore.getState().items)) {
            return { ok: false, reason: `Stok ${p.name} (${matchedVariant.variantName}) habis.` };
          }
          const existingQty =
            items.find((i) => i.productId === p.id && i.variantId === matchedVariant.id)?.qty ?? 0;
          addItem({
            productId: p.id,
            variantId: matchedVariant.id,
            variantName: matchedVariant.variantName,
            name: `${p.name} (${matchedVariant.variantName})`,
            unitPrice: resolveCatalogPrice(p, {
              variantId: matchedVariant.id,
              qty: existingQty + 1,
            }),
          });
          playScanBeep();
          return { ok: true, label: `${p.name} (${matchedVariant.variantName})` };
        }

        if ((p.barcode && p.barcode.toLowerCase() === q) || p.sku.toLowerCase() === q) {
          if ((p.variants?.length ?? 0) > 0) {
            setCameraScanOpen(false);
            setOptionPickerProduct(p);
            playScanBeep();
            return { ok: true, label: `Pilih varian ${p.name}` };
          }
          if (!stock.fits({ productId: p.id }, usePosCartStore.getState().items)) {
            return { ok: false, reason: `Stok ${p.name} habis.` };
          }
          const existingQty =
            items.find((i) => i.productId === p.id && !i.variantId && !i.unitId)?.qty ?? 0;
          const effectivePrice = resolveCatalogPrice(p, { qty: existingQty + 1 });
          addItem({
            productId: p.id,
            name: p.name,
            unitPrice: effectivePrice,
          });
          playScanBeep();
          return { ok: true, label: p.name };
        }
      }
      return { ok: false, reason: `Barcode "${raw.trim()}" tidak terdaftar di katalog.` };
    },
    [catalogItems, addItem, items, resolveCatalogPrice, stock]
  );

  const lastCameraCode = useRef("");
  const matchRef = useRef(matchAndAddBarcode);
  useEffect(() => { matchRef.current = matchAndAddBarcode; }, [matchAndAddBarcode]);

  useEffect(() => {
    if (!cameraScanOpen) { lastCameraCode.current = ""; return; }
    let stopped = false;
    let stream: MediaStream | undefined;
    let timer: number | undefined;
    let seen = performance.now();
    const video = videoRef.current;
    setCameraScanError(null);
    setCameraScanStatus("Arahkan kamera ke barcode atau QR produk.");
    if (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext) {
      setCameraScanError("Buka kasir melalui HTTPS dan izinkan akses kamera.");
      return;
    }
    const release = () => {
      stream?.getTracks().forEach(t => t.stop());
      if (video && video.srcObject === stream) video.srcObject = null;
    };
    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: cameraFacing }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (stopped || !video) return release();
        const track = stream.getVideoTracks()[0];
        const caps = track.getCapabilities?.() as { focusMode?: string[] } | undefined;
        if (caps?.focusMode?.includes("continuous")) {
          void track.applyConstraints({ advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet] })
            .catch(() => undefined);
        }
        video.srcObject = stream;
        await video.play();
        const read = await makeBarcodeReader();
        while (!stopped) {
          if (video.readyState >= 2 && video.videoWidth) {
            const code = await read(video);
            if (stopped) return;
            const now = performance.now();
            if (code) {
              if (code !== lastCameraCode.current) {
                const outcome = matchRef.current(code);
                setCameraScanStatus(outcome.ok ? `${outcome.label} · Jauhkan kode sebelum memindai lagi.`
                  : outcome.reason ?? "Kode tidak dikenal.");
              }
              lastCameraCode.current = code;
              seen = now;
            } else if (now - seen > 800) lastCameraCode.current = "";
          }
          await new Promise<void>(resolve => { timer = window.setTimeout(resolve, 190); });
        }
      } catch (error) {
        release();
        if (!stopped) setCameraScanError(error instanceof Error && error.name === "NotAllowedError"
          ? "Izinkan akses kamera pada pengaturan situs, lalu buka lagi pemindai."
          : "Kamera atau pembaca kode belum siap. Periksa koneksi, tutup aplikasi kamera lain atau gunakan scanner USB/Bluetooth.");
      }
    }
    void start();
    return () => { stopped = true; window.clearTimeout(timer); release(); };
  }, [cameraScanOpen, cameraFacing]);

  // Keyboard-wedge readers send a burst ending in Enter or Tab. Leave form fields alone.
  useEffect(() => {
    if (dialog || promoInputOpen) return;
    let buffer = "";
    let at = 0;
    function capture(event: KeyboardEvent) {
      if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.isComposing ||
          event.repeat || document.querySelector("dialog[open]") ||
          (event.target instanceof Element && event.target.closest("input,select,textarea,[contenteditable]"))) {
        buffer = "";
        return;
      }
      const now = performance.now();
      if (now - at > 100) buffer = "";
      at = now;
      if (event.key.length === 1) {
        buffer = (buffer + event.key).slice(-128);
      } else if (event.key === "Enter" || event.key === "Tab") {
        if (buffer.length >= 3) {
          event.preventDefault();
          const res = matchRef.current(buffer);
          setScanNotice(res.label ?? res.reason ?? "Kode tidak dikenal.");
        }
        buffer = "";
      } else if (event.key !== "Shift") buffer = "";
    }
    window.addEventListener("keydown", capture, true);
    return () => window.removeEventListener("keydown", capture, true);
  }, [dialog, promoInputOpen]);

  const handleBarcodeEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" && e.key !== "Tab") return;
    const raw = e.currentTarget.value.trim();
    if (!raw) return;
    const res = matchAndAddBarcode(raw);
    if (e.key === "Tab" && !res.ok && !res.reason?.startsWith("Stok ")) return;
    e.preventDefault();
    setScanNotice(res.ok ? res.label ?? "Produk ditambahkan" : res.reason ?? "Kode tidak dikenal.");
    if (res.ok) setSearchQuery("");
    else e.currentTarget.select();
  };

  const focusScan = useCallback(() => {
    searchInputRef.current?.focus();
    searchInputRef.current?.select();
  }, []);
  const beginPayment = useCallback(() => {
    if (!items.length || submittingRef.current) return;
    if (stockWarning) { setScanNotice(stockWarning); return; }
    setPayError(null);
    setSplitEnabled(false);
    setSplitAmount1(0);
    setCashTendered(totals.netAmount);
    setQrisOverride(null);
    setPayModalOpen(true);
  }, [items.length, totals.netAmount, stockWarning]);

  useEffect(() => {
    if (!scanNotice) return;
    const timer = window.setTimeout(() => setScanNotice(""), 3000);
    return () => clearTimeout(timer);
  }, [scanNotice]);
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.repeat || e.isComposing ||
          dialog || promoInputOpen || document.querySelector("dialog[open]")) return;
      if (e.key === "F2") focusScan();
      else if (e.key === "F3" && favorites.ready) toggleFavorites();
      else if (e.key === "F4") setCameraScanOpen(true);
      else if (e.key === "F7") calculator.current?.click();
      else if (e.key === "F8") beginPayment();
      else return;
      e.preventDefault();
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [dialog, promoInputOpen, focusScan, beginPayment, toggleFavorites, favorites.ready]);

  const handleQuickCreateMember = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newMemberName.trim();
    const rawDigits = newMemberPhone.replace(/\D/g, "");
    const cleanPhone = rawDigits.startsWith("0") ? `62${rawDigits.slice(1)}` : rawDigits;
    if (!cleanName || cleanPhone.length < 8) {
      setMemberErr("Nama member & nomor WA (minimal 8 digit) wajib diisi.");
      return;
    }
    setMemberErr(null);
    setSavingMember(true);
    try {
      const created = (await lumaposApi.mutatePosOperations({
        action: "quick_create_customer",
        name: cleanName,
        phoneWa: cleanPhone,
      })) as { id: string; name: string };
      setCustomer(created.id, created.name);
      setNewMemberName("");
      setNewMemberPhone("");
      setQuickMemberOpen(false);
      setMemberSearch("");
      setMemberModalOpen(false);
      invalidatePos();
    } catch (err) {
      setMemberErr((err as Error).message || "Gagal mendaftarkan member baru.");
    } finally {
      setSavingMember(false);
    }
  };

  const handleDecreaseItem = (item: CartItem) => {
    const current = usePosCartStore.getState().items.find((i) => i.id === item.id) ?? item;
    const removedQty = Decimal.min(current.qty, 1).toDecimalPlaces(4).toNumber();
    logSilentCartCancel(current.qty <= 1 ? "item_removed" : "qty_decreased", current, removedQty);
    updateQty(current.id, -1);
  };

  const handleRemoveItem = (item: CartItem) => {
    const current = usePosCartStore.getState().items.find((i) => i.id === item.id) ?? item;
    logSilentCartCancel("item_removed", current, current.qty);
    removeItem(current.id);
  };

  const { account: qrisAccount, field: qrisField, message: qrisMessage } = useQrisAccount(ops?.financialAccounts);
  const { account: bankAccount, field: bankField, message: bankMessage } = useBankAccount(ops?.financialAccounts);
  const qrisMdrRate = Number(qrisAccount?.mdr_rate_pct ?? 0);
  const qrisMdrMin = Number(qrisAccount?.mdr_min_amount ?? 0);
  const bankMdrRate = Number(bankAccount?.mdr_rate_pct ?? 0);
  const bankMdrMin = Number(bankAccount?.mdr_min_amount ?? 0);
  const qrisButtonLabel = "QRIS";

  const qrisBaseAmount = splitEnabled
    ? payMethod === "qris"
      ? splitAmount1
      : splitMethod2 === "qris"
      ? Decimal.max(0, new Decimal(totals.netAmount).minus(splitAmount1)).toNumber()
      : 0
    : payMethod === "qris"
    ? totals.netAmount
    : 0;
  const edcBaseAmount = splitEnabled
    ? payMethod === "bank_transfer"
      ? splitAmount1
      : splitMethod2 === "bank_transfer"
      ? Decimal.max(0, new Decimal(totals.netAmount).minus(splitAmount1)).toNumber()
      : 0
    : payMethod === "bank_transfer"
    ? totals.netAmount
    : 0;

  // MDR reduces merchant proceeds only. The QR always carries the QRIS portion of the bill.
  const canEditQris = !!qrisAccount && (me?.role === "owner" || qrisAccount.allow_pos_qris_mdr === true);
  const draft = canEditQris && qrisOverride?.accountId === qrisAccount.id ? qrisOverride : null;
  const qrisPolicy = {
    manual: !!draft,
    ratePct: draft?.ratePct ?? qrisMdrRate,
    freeThrough: draft?.freeThrough ?? qrisMdrMin,
  };
  function editQrisRate(ratePct: number, freeThrough: number) {
    if (canEditQris) setQrisOverride({ accountId: qrisAccount.id, ratePct, freeThrough });
  }
  const nativeConfig = !demoMode ? ops?.outlet?.native_qris : null;
  const nativeAccount = !!nativeConfig && qrisAccount?.id === nativeConfig.accountId;
  const defaultEdcSurchargePct =
    bankMdrRate > 0 && edcBaseAmount > bankMdrMin ? bankMdrRate : 0;
  const activeEdcSurchargePct = edcMdrTouched
    ? normalizeRatePct(manualEdcMdrPct)
    : normalizeRatePct(defaultEdcSurchargePct);
  const edcSurchargeAmount = computeSurchargeAmount(edcBaseAmount, activeEdcSurchargePct);
  const edcPayAmount = new Decimal(edcBaseAmount).plus(edcSurchargeAmount).toNumber();
  const paymentSurchargeAmount = edcSurchargeAmount;
  const grandTotalDue = new Decimal(totals.netAmount).plus(paymentSurchargeAmount).toNumber();
  const qrisMdrPreview = computeMdrPreview(qrisBaseAmount, qrisPolicy.ratePct, qrisPolicy.freeThrough);
  const bankMdrPreview = computeMdrPreview(edcPayAmount, bankMdrRate, bankMdrMin);
  const qrisPresetRates = useMemo(() => buildMdrPresetRates(qrisMdrRate, 50), [qrisMdrRate]);
  const edcPresetRates = useMemo(() => buildMdrPresetRates(bankMdrRate), [bankMdrRate]);

  const cashShortfall =
    !splitEnabled && payMethod === "cash" && totals.netAmount > 0
      ? Math.max(0, new Decimal(totals.netAmount).minus(cashTendered || 0).toNumber())
      : 0;
  const isCashInsufficient = cashShortfall > 0;
  const liveCashChange =
    !splitEnabled && payMethod === "cash"
      ? Math.max(0, new Decimal(cashTendered || 0).minus(totals.netAmount).toNumber())
      : 0;
  const smartCashPresets = useMemo(
    () => buildSmartCashPresets(totals.netAmount),
    [totals.netAmount]
  );

  const needsConnection = splitEnabled || payMethod === "qris" || payMethod === "bank_transfer";
  const nativeQr = useMemo(() => {
    if (!nativeAccount || !nativeConfig || !payModalOpen || checkoutSuccess ||
        (splitEnabled && (payMethod === splitMethod2 || splitAmount1 <= 0 || splitAmount1 >= totals.netAmount))) {
      return null;
    }
    try {
      return convertQris(nativeConfig.payload, qrisBaseAmount);
    } catch {
      return null;
    }
  }, [nativeAccount, nativeConfig, payModalOpen, checkoutSuccess, qrisBaseAmount,
    splitEnabled, payMethod, splitMethod2, splitAmount1, totals.netAmount]);
  const handleCompletePayment = async () => {
    if (stockWarning) { setPayError(stockWarning); return; }
    if (submittingPay || submittingRef.current) return;
    if ((!navigator.onLine || !isOnline) && needsConnection) {
      setPayError("QRIS, transfer dan pembayaran campuran memerlukan koneksi.");
      return;
    }
    setPayError(null);
    setBtFeedback(null);
    setDrawerSent(false);
    setDrawerTransport("usb" in navigator ? "usb" : "ble");
    const methodLabel = (m: string) =>
      m === "cash"
        ? "Tunai"
        : m === "qris"
        ? "QRIS"
        : m === "bank_transfer"
        ? "Transfer/EDC"
        : "Kasbon";

    if (!shiftIsOpen) {
      setPayError("Shift kasir belum dibuka. Buka shift di menu Shift sebelum memproses pembayaran.");
      return;
    }

    if (voucherIneligibleReason) {
      setPayError(`${voucherIneligibleReason} Lepas voucher atau tambah belanja terlebih dahulu.`);
      return;
    }

    if (splitEnabled) {
      if (payMethod === "kasbon") {
        setPayError("Split payment tidak bisa digabung dengan Kasbon.");
        return;
      }
      if (splitMethod2 === payMethod) {
        setPayError("Pilih 2 metode pembayaran yang berbeda untuk Split Payment.");
        return;
      }
      if (splitAmount1 <= 0 || splitAmount1 >= totals.netAmount) {
        setPayError("Nominal pembayaran pertama harus lebih dari Rp0 dan kurang dari total tagihan.");
        return;
      }
    }

    // Validasi ketat nominal tunai: DILARANG lolos bila uang diterima < total tagihan!
    if (!splitEnabled && payMethod === "cash" && totals.netAmount > 0 && cashTendered < totals.netAmount) {
      setPayError(
        `Uang tunai diterima (${formatIDR(cashTendered)}) kurang ${formatIDR(
          totals.netAmount - cashTendered
        )} dari total tagihan (${formatIDR(totals.netAmount)}).`
      );
      return;
    }

    const splitAmount2 = splitEnabled
      ? Decimal.max(0, new Decimal(totals.netAmount).minus(splitAmount1)).toNumber()
      : 0;
    const paid = splitEnabled
      ? grandTotalDue
      : payMethod === "cash"
      ? cashTendered
      : grandTotalDue;
    const change = splitEnabled
      ? 0
      : Math.max(0, new Decimal(paid).minus(grandTotalDue).toNumber());
    const activePayLabel = splitEnabled
      ? `${methodLabel(payMethod)} + ${methodLabel(splitMethod2)}`
      : methodLabel(payMethod);
    const idempotencyKey = crypto.randomUUID();

    const itemSnapshots = items.map((i) => ({
      name: i.name,
      qty: i.qty,
      unitPrice: i.unitPrice,
      modifiersTotal: i.modifiersTotal,
      itemDiscountPct: i.itemDiscountPct,
      kitchenNotes: i.kitchenNotes,
    }));

    if (demoMode) {
      if (payMethod === "kasbon" && !customerName) {
        setPayError("Pembayaran Kasbon wajib memilih Member/Pelanggan terlebih dahulu.");
        return;
      }
      const invoiceNo = isOnline
        ? `INV-CBG1-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${idempotencyKey.slice(0, 4).toUpperCase()}`
        : `OFF-${idempotencyKey.slice(0, 6).toUpperCase()}`;

      if (!isOnline) {
        await offlineDb.offlineOrders.add({
          idempotency_key: idempotencyKey,
          business_id: "demo-biz",
          outlet_id: "demo-outlet",
          cashier_id: "demo",
          shift_id: "demo-shift",
          payload: { items, payments: [{ method: payMethod, amount: paid }] },
          local_invoice_ref: invoiceNo,
          net_amount: grandTotalDue,
          sync_status: "pending",
          retry_count: 0,
          local_created_at: new Date().toISOString(),
        });
        void refreshOfflineCount();
      }

      demoShift.recordOrder({
        invoiceNumber: invoiceNo,
        orderType,
        paymentMethod: payMethod,
        itemsSummary: items.map((i) => `${i.qty}x ${i.name}`).join(", "),
        itemCount: sumCartQty(items),
        netAmount: grandTotalDue,
        paidAmount: paid,
        changeAmount: change,
      });

      setCheckoutSuccess({
        invoice: invoiceNo,
        change,
        paid,
        netAmount: grandTotalDue,
        grossAmount: totals.grossAmount,
        discountAmount: totals.discountAmount,
        serviceChargeAmount: totals.serviceChargeAmount,
        taxAmount: totals.taxAmount,
        roundingAmount: totals.roundingAmount,
        paymentSurchargeAmount,
        payMethod,
        payLabel: activePayLabel,
        cashReceipt: !splitEnabled && payMethod === "cash" && paid > 0,
        orderType,
        items: itemSnapshots,
        offline: !isOnline,
      });
      clearCart();
      setSelectedTableNumber("");
      setDineInGuestName("");
      setDineInGuestCount(2);
      setCashTendered(0);
      setSplitEnabled(false);
      setSplitAmount1(0);
      setQrisOverride(null);
      setEdcMdrTouched(false);
      setManualEdcMdrPct(0);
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

    if ((payMethod === "qris" || (splitEnabled && splitMethod2 === "qris")) && !qrisAccount) {
      setPayError(qrisMessage);
      return;
    }
    if ((payMethod === "bank_transfer" || (splitEnabled && splitMethod2 === "bank_transfer")) && !bankAccount) {
      setPayError(bankMessage);
      return;
    }
    const drawer = ops?.financialAccounts.find(a => a.account_type === "cash_drawer" && a.coa_code === "1101");
    const resolveAccountId = (method: string) =>
      method === "qris" ? qrisAccount?.id :
      method === "cash" ? drawer?.id :
      method === "bank_transfer" ? bankAccount?.id : null;

    const buildLeg = (method: "cash" | "qris" | "bank_transfer" | "kasbon", baseAmt: number, actualAmt: number) => {
      const leg: Record<string, unknown> = {
        method,
        amount: actualAmt,
        financial_account_id: resolveAccountId(method) ?? null,
      };
      if (method === "qris") leg.qris_mdr = qrisPolicy;
      const surchargePct = method === "bank_transfer" ? activeEdcSurchargePct : 0;
      if (surchargePct > 0 && baseAmt > 0) {
        leg.base_amount = baseAmt;
        leg.surcharge_pct = surchargePct;
      }
      return leg;
    };
    const surchargeFor = (method: string) =>
      method === "bank_transfer" ? edcSurchargeAmount : 0;

    const paymentLegs = splitEnabled
      ? [
          buildLeg(
            payMethod,
            splitAmount1,
            new Decimal(splitAmount1).plus(surchargeFor(payMethod)).toNumber()
          ),
          buildLeg(
            splitMethod2,
            splitAmount2,
            new Decimal(splitAmount2).plus(surchargeFor(splitMethod2)).toNumber()
          ),
        ]
      : [buildLeg(payMethod, totals.netAmount, paid)];

    if (grandTotalDue > 0 && paymentLegs.some(leg => leg.method !== "kasbon" && !leg.financial_account_id)) {
      setPayError("Rekening pembayaran cabang belum tersedia. Periksa kas laci atau rekening transfer dengan pemilik.");
      return;
    }
    const localCreatedAt = new Date().toISOString();
    const rpcPayload: Record<string, unknown> = {
      business_id: me.businessId,
      outlet_id: effectiveOutletId,
      shift_id: liveShift.id,
      idempotency_key: idempotencyKey,
      customer_id: selectedCustomerId,
      order_type: orderType,
      table_number: orderType === "dine_in" && selectedTableNumber.trim() ? selectedTableNumber.trim() : null,
      dine_in_guest_name:
        orderType === "dine_in" && selectedTableNumber.trim()
          ? (dineInGuestName.trim() || customerName || `Meja ${selectedTableNumber.trim()}`)
          : null,
      dine_in_guest_count:
        orderType === "dine_in" && selectedTableNumber.trim()
          ? Math.max(1, Math.round(dineInGuestCount || 1))
          : null,
      voucher_code: voucherCode && !voucherIneligibleReason ? voucherCode : null,
      items: items.map((i) => ({
        product_id: i.productId,
        variant_id: i.variantId ?? null,
        unit_id: i.unitId ?? null,
        conversion_factor: i.conversionFactor ?? 1,
        qty: i.qty,
        item_discount_pct: i.itemDiscountPct,
        kitchen_notes: i.kitchenNotes?.trim() || null,
      })),
      payments: paymentLegs,
    };

    if (nativeConfig && paymentLegs.some(p => p.method === "qris")) {
      if (!nativeQr) {
        setPayError("Periksa rekening QRIS, nominal dan metode pembayaran.");
        return;
      }
      if (!window.confirm(`Sudah memeriksa pembayaran ${formatIDR(nativeQr.amount)} untuk ${nativeQr.merchant} di aplikasi merchant? Pastikan transaksi ini belum dipakai untuk nota lain.`)) return;
      rpcPayload.native_qris_revision = nativeConfig.revision;
    }
    const key = idempotencyKey;
    const localRef = `OFF-${key.slice(0, 6).toUpperCase()}`;
    const online = navigator.onLine && isOnline;
    if (!online && needsConnection) {
      setPayError("Pembayaran ini memerlukan koneksi.");
      return;
    }
    const record: OfflineOrderRecord = {
      idempotency_key: key, business_id: me.businessId!, cashier_id: me.userId,
      outlet_id: effectiveOutletId, shift_id: liveShift.id, payload: rpcPayload,
      local_invoice_ref: localRef, net_amount: grandTotalDue, retry_count: 0,
      local_created_at: localCreatedAt, sync_status: online ? "confirming" : "pending",
      // If the tab disappears mid-request, only look up the original receipt.
      verify_only: online, confirm_after: online ? Date.now() + 45000 : undefined,
    };
    const showPending = (verifyOnly: boolean) => {
      emitOfflineSyncUpdate();
      window.dispatchEvent(new Event("lumapos:offline-enqueued"));
      setCheckoutSuccess({
        invoice: localRef,
        localKey: key,
        verificationOnly: verifyOnly,
        change,
        paid,
        netAmount: grandTotalDue,
        grossAmount: totals.grossAmount,
        discountAmount: totals.discountAmount,
        serviceChargeAmount: totals.serviceChargeAmount,
        taxAmount: totals.taxAmount,
        roundingAmount: totals.roundingAmount,
        paymentSurchargeAmount,
        payMethod,
        payLabel: activePayLabel,
        cashReceipt: !splitEnabled && payMethod === "cash" && paid > 0,
        orderType,
        items: itemSnapshots,
        offline: true,
      });
      clearCart();
      setSelectedTableNumber("");
      setDineInGuestName("");
      setDineInGuestCount(2);
      setCashTendered(0);
      setSplitEnabled(false);
      setSplitAmount1(0);
      setQrisOverride(null);
      setEdcMdrTouched(false);
      setManualEdcMdrPct(0);
    };

    submittingRef.current = true;
    setSubmittingPay(true);
    let stored = false;
    let confirmed = false;
    try {
      await offlineDb.offlineOrders.add(record);
      stored = true;
      usePosCartStore.setState({ checkoutPending: true });
      if (!online) {
        showPending(false);
        return;
      }
      void refreshOfflineCount();
      const original = () => offlineDb.offlineOrders.where("idempotency_key").equals(key)
        .filter(row => row.sync_status === "confirming");
      const res = await lumaposApi.checkoutPos(rpcPayload).catch(async (err) => {
        if (isTransportFailure(err)) {
          window.dispatchEvent(new Event("lumapos:check-server"));
          await original().modify({ sync_status: "pending", verify_only: needsConnection });
          showPending(needsConnection);
        } else {
          await original().delete();
          stored = false;
          emitOfflineSyncUpdate();
          setPayError((err as Error).message || "Transaksi ditolak server.");
        }
        return null;
      }) as null | {
        invoice_number: string;
        public_receipt_token?: string;
        gross_amount?: number | string;
        discount_amount?: number | string;
        service_charge_amount?: number | string;
        tax_amount?: number | string;
        rounding_amount?: number | string;
        payment_surcharge_amount?: number | string;
        net_amount?: number | string;
        paid_amount?: number | string;
        change_amount?: number | string;
      };
      if (!res) return;
      confirmed = true;
      // Once confirmed, keep no payment payload. If cleanup fails the saved key remains verify-only.
      await offlineDb.offlineOrders.delete(key).catch(() => {
        setStorageError(true);
        window.dispatchEvent(new Event("lumapos:offline-enqueued"));
      });
      stored = false;
      void refreshOfflineCount();
      // Gunakan seluruh nominal otoritatif dari respons PostgreSQL agar struk thermal & digital 100% identik
      setCheckoutSuccess({
        invoice: res.invoice_number,
        publicToken: res.public_receipt_token,
        change: Number(res.change_amount ?? change),
        paid: Number(res.paid_amount ?? paid),
        netAmount: Number(res.net_amount ?? grandTotalDue),
        grossAmount: Number(res.gross_amount ?? totals.grossAmount),
        discountAmount: Number(res.discount_amount ?? totals.discountAmount),
        serviceChargeAmount: Number(res.service_charge_amount ?? totals.serviceChargeAmount),
        taxAmount: Number(res.tax_amount ?? totals.taxAmount),
        roundingAmount: Number(res.rounding_amount ?? totals.roundingAmount),
        paymentSurchargeAmount: Number(res.payment_surcharge_amount ?? paymentSurchargeAmount),
        payMethod,
        payLabel: activePayLabel,
        cashReceipt: !splitEnabled && payMethod === "cash" && paid > 0,
        orderType,
        items: itemSnapshots,
        offline: false,
      });
      clearCart();
      setSelectedTableNumber("");
      setDineInGuestName("");
      setDineInGuestCount(2);
      setCashTendered(0);
      setSplitEnabled(false);
      setSplitAmount1(0);
      setQrisOverride(null);
      setEdcMdrTouched(false);
      setManualEdcMdrPct(0);
      invalidatePos();
    } catch {
      setStorageError(true);
      if (confirmed) {
        setPayError("Transaksi diterima. Jangan bayar ulang. Periksa nota di Riwayat.");
      } else if (stored) {
        showPending(true);
      } else {
        setPayError("Antrean gagal disimpan. Transaksi belum dikirim. Periksa ruang penyimpanan dan izin browser.");
      }
    } finally {
      submittingRef.current = false;
      setSubmittingPay(false);
      if (usePosCartStore.getState().checkoutPending) {
        try { usePosCartStore.setState({ checkoutPending: false }); }
        catch { setStorageError(true); }
      }
    }
  };

  const buildThermalPayload = (): ThermalReceiptPayload | null => {
    if (!checkoutSuccess) return null;
    return {
      outletName: outletTitle,
      address: ops?.outlet?.address,
      phone: ops?.outlet?.phone,
      invoice: checkoutSuccess.offline ? `SEMENTARA ${checkoutSuccess.invoice}` : checkoutSuccess.invoice,
      cashierName: cashierTitle,
      orderType: checkoutSuccess.orderType,
      payLabel: checkoutSuccess.payLabel,
      items: checkoutSuccess.items,
      grossAmount: checkoutSuccess.grossAmount,
      discountAmount: checkoutSuccess.discountAmount,
      serviceChargeAmount: checkoutSuccess.serviceChargeAmount,
      taxAmount: checkoutSuccess.taxAmount,
      roundingAmount: checkoutSuccess.roundingAmount,
      paymentSurchargeAmount: checkoutSuccess.paymentSurchargeAmount,
      netAmount: checkoutSuccess.netAmount,
      paidAmount: checkoutSuccess.paid,
      changeAmount: checkoutSuccess.change,
      footer: ops?.outlet?.receipt_footer,
    };
  };

  const canPulse = !demoMode && !!checkoutSuccess?.cashReceipt && !checkoutSuccess.offline && checkoutSuccess.netAmount > 0;
  const handleDevice = async (method: string, drawer = false) => {
    const payload = buildThermalPayload();
    if (printLock.current || !payload || !checkoutSuccess) return;
    if (drawer) {
      if (!canPulse || pulsedInvoice.current === checkoutSuccess.invoice ||
          !window.confirm("Buka laci untuk nota tunai " + checkoutSuccess.invoice + "?")) return;
      pulsedInvoice.current = checkoutSuccess.invoice;
      setDrawerSent(true);
    }
    printLock.current = true;
    setBtFeedback(null);
    setBtPrinting(true);
    try {
      const bytes = drawer ? drawerBytes() : receiptBytes(payload, paper);
      await (method === "usb" ? sendUsb : sendBluetooth)(bytes);
      setDrawerTransport(method);
      setBtFeedback(drawer ? "Perintah buka laci dikirim." : `Data struk ${paper} mm dikirim. Periksa hasil cetak.`);
    } catch (err) {
      if (err instanceof Error && err.name === "NotFoundError") {
        setBtFeedback("Tidak ada printer yang dipilih.");
        if (drawer) { pulsedInvoice.current = ""; setDrawerSent(false); }
      } else {
        setBtFeedback(drawer ? "Periksa laci secara langsung. Perintah tidak diulang otomatis."
          : "Periksa printer dan izin perangkat. Gunakan cetak browser jika perlu.");
      }
    } finally {
      printLock.current = false;
      setBtPrinting(false);
    }
  };

  const handleShareWhatsappReceipt = () => {
    const payload = buildThermalPayload();
    if (!payload || !checkoutSuccess) return;
    const receiptUrl = checkoutSuccess.publicToken
      ? `${window.location.origin}/receipt/${checkoutSuccess.publicToken}`
      : undefined;
    const msg = buildWhatsappReceiptMessage(payload, receiptUrl);
    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, "_blank", "noopener,noreferrer");
  };

  const handlePrintThermalReceipt = () => {
    if (!checkoutSuccess) return;
    const win = window.open("", "_blank", "width=340,height=640");
    if (!win) { setBtFeedback("Izinkan pop-up untuk mencetak struk."); return; }
    const esc = (s: string) =>
      s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const payLabel =
      checkoutSuccess.payLabel ||
      (checkoutSuccess.payMethod === "cash"
        ? "Tunai"
        : checkoutSuccess.payMethod === "qris"
        ? "QRIS"
        : checkoutSuccess.payMethod === "bank_transfer"
        ? "Transfer / EDC"
        : "Kasbon");
    const rowsHtml = checkoutSuccess.items
      .map((it) => {
        const unitWithMod = new Decimal(it.unitPrice).plus(it.modifiersTotal ?? 0);
        const lineNet = unitWithMod
          .times(it.qty)
          .times(new Decimal(1).minus(new Decimal(it.itemDiscountPct).div(100)))
          .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
          .toNumber();
        return `<tr>
          <td style="padding:3px 0;">${esc(it.name)}<br/><span style="color:#666;font-size:10px;">${it.qty} x ${formatIDR(unitWithMod.toNumber())}${it.itemDiscountPct > 0 ? ` (Disc ${it.itemDiscountPct}%)` : ""}</span>${it.kitchenNotes ? `<br/><span style="color:#444;font-size:10px;font-style:italic;">* ${esc(it.kitchenNotes)}</span>` : ""}</td>
          <td style="text-align:right;vertical-align:top;padding:3px 0;">${formatIDR(lineNet)}</td>
        </tr>`;
      })
      .join("");
    const footerText = ops?.outlet?.receipt_footer || "Terima kasih telah berbelanja!";
    const logoUrl = ops?.outlet?.receipt_logo_path
      ? `${window.location.origin}${lumaposApi.getUploadUrl(ops.outlet.receipt_logo_path)}`
      : "";
    const html = `<!doctype html><html><head><meta charset="utf-8"/><title>Struk ${esc(checkoutSuccess.invoice)}</title>
      <style>@page{size:auto;margin:2mm;}body{font-family:ui-monospace,monospace;font-size:11px;color:#111;width:${widePaper ? 76 : 54}mm;overflow-wrap:anywhere;margin:0 auto;}h1{font-size:14px;margin:0 0 2px;text-align:center;}p{margin:2px 0;text-align:center;}hr{border:0;border-top:1px dashed #333;margin:6px 0;}table{width:100%;border-collapse:collapse;}td{font-size:11px;}.logo{display:block;max-height:44px;max-width:44mm;margin:0 auto 5px;object-fit:contain;}</style>
      </head><body>
      ${logoUrl ? `<img class="logo" src="${esc(logoUrl)}" alt="Logo"/>` : ""}
      <h1>${esc(outletTitle)}</h1>
      ${checkoutSuccess.offline ? "<p>NOTA SEMENTARA · MENUNGGU KONFIRMASI</p>" : ""}
      ${ops?.outlet?.address ? `<p>${esc(ops.outlet.address)}</p>` : ""}
      ${ops?.outlet?.phone ? `<p>Telp: ${esc(ops.outlet.phone)}</p>` : ""}
      <hr/>
      <p style="text-align:left;">No: ${esc(checkoutSuccess.invoice)}<br/>Kasir: ${esc(cashierTitle)} • ${esc(checkoutSuccess.orderType.toUpperCase())}<br/>Waktu: ${new Date().toLocaleString("id-ID")}</p>
      <hr/>
      <table>${rowsHtml}</table>
      <hr/>
      <table>
        <tr><td>Subtotal</td><td style="text-align:right;">${formatIDR(checkoutSuccess.grossAmount)}</td></tr>
        ${checkoutSuccess.discountAmount > 0 ? `<tr><td>Diskon</td><td style="text-align:right;">-${formatIDR(checkoutSuccess.discountAmount)}</td></tr>` : ""}
        ${checkoutSuccess.serviceChargeAmount > 0 ? `<tr><td>Service</td><td style="text-align:right;">${formatIDR(checkoutSuccess.serviceChargeAmount)}</td></tr>` : ""}
        ${checkoutSuccess.taxAmount > 0 ? `<tr><td>Pajak</td><td style="text-align:right;">${formatIDR(checkoutSuccess.taxAmount)}</td></tr>` : ""}
        ${checkoutSuccess.roundingAmount !== 0 ? `<tr><td>Pembulatan</td><td style="text-align:right;">${formatIDR(checkoutSuccess.roundingAmount)}</td></tr>` : ""}
        ${checkoutSuccess.paymentSurchargeAmount > 0 ? `<tr><td>Biaya Admin QRIS / EDC</td><td style="text-align:right;">${formatIDR(checkoutSuccess.paymentSurchargeAmount)}</td></tr>` : ""}
        <tr style="font-weight:bold;font-size:12px;"><td style="padding-top:4px;">TOTAL</td><td style="text-align:right;padding-top:4px;">${formatIDR(checkoutSuccess.netAmount)}</td></tr>
        <tr><td>Bayar (${esc(payLabel)})</td><td style="text-align:right;">${formatIDR(checkoutSuccess.paid)}</td></tr>
        <tr><td>Kembalian</td><td style="text-align:right;">${formatIDR(checkoutSuccess.change)}</td></tr>
      </table>
      <hr/>
      <p>${esc(footerText)}</p>
      <script>window.onload=function(){window.print();};</script>
      </body></html>`;
    win.document.open();
    win.document.write(html);
    win.document.close();
  };

  return (
    <div className="flex flex-1 flex-col md:flex-row min-h-0 md:min-h-[22rem] md:overflow-hidden">
      {/* LEFT PANE (65%): Katalog Produk & Filter */}
      <section className="flex flex-1 flex-col min-h-0 min-w-0 border-b border-white/60 p-3 sm:p-4 md:border-b-0 md:border-r">
        {!shiftIsOpen && (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-semantic-warn/30 bg-semantic-warnBg px-3.5 py-2 text-xs font-semibold text-semantic-warn">
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
              <span>Shift kasir belum dibuka. Buka shift terlebih dahulu sebelum memproses pembayaran.</span>
            </span>
            <Link
              href="/pos/shift"
              className="rounded-full bg-white px-3 py-1 text-[11px] font-bold text-accent-violet shadow-sm hover:bg-pastel-lilac/40"
            >
              Buka Shift Sekarang
            </Link>
          </div>
        )}

        {storageError && (
          <p role="alert" className="mb-2 rounded-control bg-semantic-warnBg p-3 text-xs text-semantic-warn">
            Penyimpanan antrean bermasalah. Jangan hapus data browser. Periksa koneksi dan ruang perangkat.
          </p>
        )}
        {/* Header Bar Kasir */}
        <div className="mb-3 flex flex-col gap-2.5">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="break-words text-lg font-bold tracking-tight text-ink-primary">
                {outletTitle}
              </h1>
              {canSwitchBranch && switchableOutlets.length > 1 && (
                <div className="inline-flex items-center gap-1 rounded-full border border-pastel-lavender/80 bg-white/85 px-2.5 py-1 text-[11px] font-semibold text-accent-violet">
                  <Store className="h-3 w-3 shrink-0" strokeWidth={2} />
                  <select
                    aria-label="Pindah Cabang Kasir"
                    value={selectedOutletId || effectiveOutletId || ""}
                    onChange={(e) => {
                      setSelectedOutletId(e.target.value);
                      clearCart();
                      setSelectedTableNumber("");
                      setDineInGuestName("");
                      setDineInGuestCount(2);
                    }}
                    className="bg-transparent text-[11px] font-bold text-ink-primary focus:outline-none"
                  >
                    {switchableOutlets.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            <p className="break-words text-xs text-ink-secondary">
              {shiftIsOpen ? shiftBadgeLabel : "Shift Ditutup — Buka di Menu Shift"} · {cashierTitle}
            </p>
            </div>
            <RegisterTools key={JSON.stringify([offlineScope, liveShift?.id])}
              scope={offlineScope} status={connection} pending={pendingOfflineCount}
              busy={syncingOffline} sync={handleManualOfflineSync} focusScan={focusScan}
              paper={paper} setPaper={width => saveWidePaper(width === 80)}
              view={{
                outlet: outletTitle,
                qris: submittingPay ? null : nativeQr,
                state: checkoutSuccess ? checkoutSuccess.offline ? "pending" : "confirmed" : "cart",
                total: checkoutSuccess?.netAmount ?? (payModalOpen ? grandTotalDue : totals.netAmount),
                change: checkoutSuccess?.change ?? 0,
                lines: (checkoutSuccess?.items ?? items).map(line => {
                  const gross = new Decimal(line.unitPrice).plus(line.modifiersTotal ?? 0).times(line.qty).toDecimalPlaces(2);
                  return { name: line.name, qty: line.qty,
                    amount: gross.minus(gross.times(line.itemDiscountPct).div(100).toDecimalPlaces(2)).toNumber() };
                }),
              }} />
          </div>
          <div className="flex w-full flex-wrap items-center gap-2">
            <div className="relative min-w-[10rem] flex-1">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                strokeWidth={1.75}
              />
              <input
                ref={searchInputRef}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={handleBarcodeEnter}
                aria-label="Cari produk atau pindai barcode"
                placeholder="Cari atau pindai kode" enterKeyHint="search"
                title="Cari produk atau masukkan barcode dan tekan Enter"
                className="h-11 w-full rounded-2xl border border-pastel-lavender bg-white pl-10 pr-12 text-base sm:text-sm text-ink-primary placeholder:text-ink-muted focus:border-accent-violet focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setCameraScanOpen(true)}
                aria-label="Pindai dengan kamera" title="Pindai dengan kamera (F4)"
                className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-pastel-lilac/80 text-accent-violet transition hover:bg-pastel-lavender"
              >
                <Camera className="h-3.5 w-3.5" strokeWidth={1.85} />
              </button>
            </div>
            <TillCalculator key={favoritesKey} trigger={calculator} />
            {pendingOfflineCount > 0 && (
              <button
                type="button"
                disabled={!isOnline || syncingOffline}
                onClick={() => void handleManualOfflineSync()}
                title="Sinkronkan transaksi offline ke server"
                className="inline-flex h-10 items-center gap-1.5 rounded-full border border-semantic-warn/30 bg-semantic-warnBg px-3 text-xs font-bold text-semantic-warn transition hover:bg-white disabled:opacity-60"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${syncingOffline ? "animate-spin" : ""}`}
                  strokeWidth={2}
                />
                <span className="tabular-nums">
                  {syncingOffline ? "Mengirim…" : `${pendingOfflineCount} Antrean · Kirim`}
                </span>
              </button>
            )}

            {conflictOfflineCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  void refreshOfflineCount();
                  setConflictModalOpen(true);
                }}
                title="Ada transaksi offline gagal sinkron — klik untuk tinjau atau coba ulang"
                className="inline-flex h-10 items-center gap-1.5 rounded-full border border-semantic-down/40 bg-semantic-downBg px-3 text-xs font-bold text-semantic-down transition hover:bg-white"
              >
                <AlertCircle className="h-3.5 w-3.5" strokeWidth={2} />
                <span className="tabular-nums">{conflictOfflineCount} Perlu ditinjau</span>
              </button>
            )}

          </div>
          {stockWarning && !scanNotice && <p role="alert" className="text-xs text-semantic-down">{stockWarning}</p>}
          {scanNotice && <p role="status" className="break-words rounded-control bg-pastel-lilac px-3 py-2 text-xs font-semibold">{scanNotice}</p>}
          {!isOnline && <p role="status" className="rounded-control bg-semantic-warnBg px-3 py-2 text-xs text-semantic-warn">
            Biarkan kasir terbuka. Tunai dan kasbon akan masuk antrean. Stok diperiksa saat terhubung.
          </p>}
        </div>

        {/* Category Filter Pills */}
        <div ref={categoryRef} className="scroll-panel mb-3 flex shrink-0 items-center gap-1.5 overflow-x-auto pb-1">
          <button type="button" aria-pressed={onlyFavorites} aria-keyshortcuts="F3" title="Produk favorit (F3)"
            disabled={!favorites.ready} onClick={toggleFavorites}
            className="flex shrink-0 items-center gap-1 rounded-full bg-white/75 px-4 py-2 text-xs font-semibold text-ink-secondary aria-pressed:bg-pastel-lilac aria-pressed:text-accent-violet">
            <Star size={15} strokeWidth={1.75} fill={onlyFavorites ? "currentColor" : "none"} /> Favorit
          </button>
          {categories.map((cat) => {
            const active = !onlyFavorites && activeCategory === cat;
            return (
              <button
                key={cat}
                aria-pressed={active}
                onClick={() => { setFavoriteScope(""); setActiveCategory(cat); }}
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
        ) : filteredProducts.length === 0 ? (
          <div className="mb-20 flex flex-1 flex-col items-center justify-center rounded-card border border-dashed border-pastel-lavender/70 bg-white/60 px-6 py-6 text-center md:mb-0 md:overflow-y-auto">
            <Package className="mb-2.5 h-8 w-8 text-accent-violet/60" strokeWidth={1.6} />
            <p className="text-sm font-bold text-ink-primary">
              {onlyFavorites && !searchQuery.trim() ? "Belum ada produk favorit di cabang ini" : hasCatalogFilter ? "Produk tidak ditemukan" : "Katalog cabang masih kosong"}
            </p>
            <p className="mt-1 max-w-xs text-xs text-ink-secondary">
              {onlyFavorites && !searchQuery.trim() ? "Tekan bintang pada produk untuk menambahkannya ke favorit." : hasCatalogFilter
                ? "Coba kata kunci atau kategori lain."
                : "Periksa cabang yang dipilih atau minta pemilik menambahkan produk untuk cabang ini."}
            </p>
            {!hasCatalogFilter && me?.role === "owner" && (
              <Link href="/owner/products" className="mt-3 rounded-control bg-pastel-lilac px-4 py-3 text-xs font-bold text-ink-primary">Kelola produk</Link>
            )}
            {hasCatalogFilter && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setActiveCategory("Semua");
                  setFavoriteScope("");
                }}
                className="mt-3 rounded-control bg-pastel-lilac px-3 py-2 text-xs font-semibold text-accent-violet"
              >
                Tampilkan semua produk
              </button>
            )}
          </div>
        ) : (
          <div ref={gridRef} className="scroll-panel grid flex-1 grid-cols-2 content-start gap-2.5 md:overflow-y-auto pb-[calc(7.5rem+env(safe-area-inset-bottom))] pr-1 sm:grid-cols-3 md:grid-cols-2 md:pb-0 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
            {filteredProducts.map((p) => {
              const hasVariants = (p.variants?.length ?? 0) > 0;
              const effectiveStock = hasVariants
                ? p.variants!.reduce((sum, v) => sum + Math.max(0, v.qtyOnHand), 0)
                : p.qtyOnHand;
              const isOut = stock.soldOut(p, items);
              const isLow =
                p.trackInventory && effectiveStock > 0 && effectiveStock <= p.reorderPoint;
              const inCartQty = sumCartQty(items.filter((i) => i.productId === p.id));

              return (
                <div key={p.id} className="relative min-w-0">
                <motion.button
                  whileTap={isOut ? undefined : { scale: 0.97 }}
                  transition={MOTION_SPRINGS.tactileTap}
                  onClick={() => handleSelectProduct(p)}
                  disabled={isOut}
                  className={`bento-card relative flex h-full w-full min-w-0 flex-col rounded-tile p-3 text-left ${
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
                    className="mb-3 flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-xl"
                    style={{ backgroundColor: `${p.accentBg}88` }}
                  >
                    {p.imageUrl ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={
                          /^https?:\/\//i.test(p.imageUrl)
                            ? p.imageUrl
                            : lumaposApi.getUploadUrl(p.imageUrl)
                        }
                        alt={p.name}
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <Package className="h-7 w-7 text-accent-violet/70" strokeWidth={1.6} />
                    )}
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
                        ? inCartQty ? "Batas stok" : "Habis"
                        : isLow
                        ? `Sisa ${effectiveStock}`
                        : hasVariants
                        ? `${p.variants!.length} Varian • ${effectiveStock}`
                        : `Stok ${effectiveStock}`}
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
                <button type="button" aria-label={"Favorit produk " + p.name} aria-pressed={starred.has(p.id)}
                  disabled={!favorites.ready} onClick={() => favorites.toggle(p.id)}
                  className="absolute left-2 top-2 z-10 grid size-10 place-items-center rounded-full bg-white/90 text-ink-secondary shadow-sm active:scale-90 aria-pressed:bg-ink-primary aria-pressed:text-white">
                  <Star size={17} strokeWidth={1.75} fill={starred.has(p.id) ? "currentColor" : "none"} />
                </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Bar Lanjutkan Hold (terisolasi per cabang, lindungi keranjang aktif) */}
        {holdNotice && <p className="text-xs text-ink-secondary" role="status">{holdNotice}</p>}
        {branchHeldOrders.length > 0 && (
          <div className="mt-auto flex items-center justify-end gap-2 border-t border-white/60 pt-2.5 text-[11px]">
            <span className="truncate">{branchHeldOrders[0].label}</span>
            <button disabled={holdBusy} onClick={() => void handleSavedOrder(true)}
              className="rounded-full bg-pastel-lilac px-3 py-1 font-semibold text-ink-primary">Hapus</button>
            <button disabled={holdBusy} onClick={() => void handleSavedOrder(false)}
              className="rounded-full bg-pastel-rose/80 px-3 py-1 font-semibold text-semantic-warn hover:bg-pastel-rose"
            >
              Lanjutkan Hold ({branchHeldOrders.length})
            </button>
          </div>
        )}
      </section>

      {/* Mobile Sticky Bottom Checkout Bar (< md) */}
      <div className="fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-30 md:hidden">
        <button
          type="button"
          aria-expanded={mobileCartOpen}
          aria-controls="pos-cart"
          onClick={() => setMobileCartOpen(true)}
          className="cta-pastel-gradient flex min-h-12 w-full items-center justify-between gap-2 rounded-2xl px-3 py-2 text-xs font-bold shadow-shell"
        >
          <span className="inline-flex items-center gap-2">
            <span className="flex h-6 min-w-[24px] items-center justify-center rounded-full bg-white/25 px-1.5 text-[11px] font-bold tabular-nums">
              {sumCartQty(items)}
            </span>
            <span>Lihat Keranjang<span className="hidden min-[380px]:inline"> &amp; Bayar</span></span>
          </span>
          <span className="text-sm font-bold tabular-nums">{formatIDR(totals.netAmount)}</span>
        </button>
      </div>

      {/* RIGHT PANE (35%): Frosted Cart Panel (Slide-up Sheet on Mobile < md) */}
      <aside
        id="pos-cart"
        role={mobileCartOpen ? "dialog" : undefined}
        aria-modal={mobileCartOpen || undefined}
        aria-label="Keranjang Kasir"
        tabIndex={-1}
        className={`${
          mobileCartOpen
            ? "cart-sheet fixed inset-0 z-40 flex bg-white/95 backdrop-blur-md"
            : "hidden md:flex"
        } w-full flex-col p-3.5 max-md:pb-[calc(0.875rem+env(safe-area-inset-bottom))] md:p-4 md:static md:z-auto md:w-[305px] md:shrink-0 md:bg-white/55 lg:w-[355px] xl:w-[380px] min-h-0`}
      >
        {/* Mobile Cart Sheet Header */}
        <div className="mb-3 flex shrink-0 items-center justify-between border-b border-pastel-lilac pb-2.5 md:hidden">
          <div>
            <p className="text-sm font-bold text-ink-primary">Keranjang Kasir</p>
            <p className="text-[11px] text-ink-secondary tabular-nums">
              {sumCartQty(items)} item • {formatIDR(totals.netAmount)}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setMobileCartOpen(false)}
            className="flex h-9 w-9 items-center justify-center rounded-full border border-pastel-lilac bg-white text-ink-secondary"
            aria-label="Tutup keranjang"
          >
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>
        <div className="scroll-panel flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain [&>*]:shrink-0">
          {/* Segmented Order Type Control */}
          <div
            className="mb-3 grid rounded-control border border-pastel-lilac bg-white/75 p-1"
            style={{ gridTemplateColumns: `repeat(${visibleOrderTypes.length}, minmax(0, 1fr))` }}
          >
            {visibleOrderTypes.map((t) => {
              const active = orderType === t.id;
              return (
                <button
                  key={t.id}
                  aria-pressed={active}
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

          {/* Pilih Meja Cepat untuk Mode Dine-In */}
          {orderType === "dine_in" && (
            <div className="mb-3 space-y-2 rounded-control border border-pastel-lilac bg-white/85 px-3 py-2 text-xs">
              <div className="flex items-center gap-2">
                <UtensilsCrossed className="h-3.5 w-3.5 shrink-0 text-accent-violet" strokeWidth={1.75} />
                {(ops?.tables ?? []).length > 0 ? (
                  <select
                    value={selectedTableNumber}
                    onChange={(e) => setSelectedTableNumber(e.target.value)}
                    className="h-7 flex-1 bg-transparent text-xs font-semibold text-ink-primary focus:outline-none"
                  >
                    <option value="">
                      Pilih Meja Kosong (
                      {(ops?.tables ?? []).filter((t) => t.status === "available").length} tersedia)
                    </option>
                    {(ops?.tables ?? []).map((t) => (
                      <option key={t.id} value={t.table_number}>
                        Meja {t.table_number} {t.zone_name ? `(${t.zone_name})` : ""} • Kap.{" "}
                        {t.capacity} —{" "}
                        {t.status === "available"
                          ? "Kosong"
                          : t.status === "awaiting_payment"
                          ? "Menunggu Bayar"
                          : "Terisi (Tautkan Bill)"}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    value={selectedTableNumber}
                    onChange={(e) => setSelectedTableNumber(e.target.value)}
                    placeholder="Nomor Meja (opsional, misal: M-01)"
                    className="h-7 flex-1 bg-transparent text-xs font-semibold text-ink-primary placeholder:text-ink-muted focus:outline-none"
                  />
                )}
              </div>
              {selectedTableNumber.trim() && (
                <div className="grid grid-cols-3 gap-1.5 border-t border-pastel-lilac/70 pt-2">
                  <input
                    value={dineInGuestName}
                    onChange={(e) => setDineInGuestName(e.target.value)}
                    placeholder={customerName ? `Tamu: ${customerName}` : "Nama tamu"}
                    className="col-span-2 h-7 rounded-lg border border-pastel-lilac bg-white px-2 text-[11px] text-ink-primary focus:border-accent-violet focus:outline-none"
                  />
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={dineInGuestCount}
                    onChange={(e) => setDineInGuestCount(Math.max(1, Number(e.target.value) || 1))}
                    title="Jumlah orang"
                    placeholder="Org"
                    className="h-7 rounded-lg border border-pastel-lilac bg-white px-2 text-center text-[11px] font-bold tabular-nums text-ink-primary focus:border-accent-violet focus:outline-none"
                  />
                </div>
              )}
            </div>
          )}

          {/* Member Selector */}
          <button
            type="button"
            onClick={() => {
              if (demoMode) {
                setCustomer(customerName ? null : "demo-member-1", customerName ? null : "Kak Nadia (Member Demo)");
              } else {
                setMemberModalOpen(true);
              }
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
          </button>

          {/* Cart Items List */}
          <div className="grow space-y-2.5 pr-1">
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
                    Pilih produk di katalog atau pindai barcode untuk memulai.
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
                    className="bento-card rounded-tile p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-xs font-semibold text-ink-primary">{item.name}</p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                          <p className="text-xs font-bold text-accent-violet tabular-nums">
                            {formatIDR(
                              new Decimal(item.unitPrice)
                                .times(item.qty)
                                .times(new Decimal(1).minus(new Decimal(item.itemDiscountPct).div(100)))
                                .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
                                .toNumber()
                            )}
                          </p>
                          {orderType === "ojol" && (
                            <span className="rounded bg-pastel-periwinkle/35 px-1.5 py-0.5 text-[9px] font-bold text-accent-periwinkle">
                              Ojol
                            </span>
                          )}
                          <label className="inline-flex items-center gap-0.5 text-[10px] text-ink-muted">
                            <span>Disc</span>
                            <input
                              type="number"
                              min={0}
                              max={100}
                              value={item.itemDiscountPct || ""}
                              placeholder="0"
                              onChange={(e) => setItemDiscount(item.id, Number(e.target.value))}
                              className="h-5 w-10 rounded border border-pastel-lilac bg-white px-1 text-right font-mono text-[10px] font-bold text-ink-primary tabular-nums"
                            />
                            <span>%</span>
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              setEditingNoteId(editingNoteId === item.id ? null : item.id)
                            }
                            title="Tambah catatan dapur / pesanan"
                            className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-semibold transition ${
                              item.kitchenNotes
                                ? "bg-pastel-lilac text-accent-violet"
                                : "text-ink-muted hover:bg-pastel-lilac/40 hover:text-accent-violet"
                            }`}
                          >
                            <StickyNote className="h-3 w-3" strokeWidth={1.75} />
                            <span>{item.kitchenNotes ? "Catatan" : "+Catatan"}</span>
                          </button>
                        </div>
                        {item.kitchenNotes && editingNoteId !== item.id && (
                          <p className="mt-1 truncate text-[10px] italic text-ink-secondary">
                            Catatan: {item.kitchenNotes}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <motion.button
                          whileTap={{ scale: 0.92 }}
                          aria-label={`Kurangi ${item.name}`}
                          onClick={() => handleDecreaseItem(item)}
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-pastel-lilac bg-white text-ink-primary hover:bg-pastel-lilac/60 disabled:opacity-40"
                        >
                          <Minus className="h-3.5 w-3.5" strokeWidth={2} />
                        </motion.button>
                        <CartQtyInput
                          item={item}
                          maxStock={stock.maxQty(item, items)}
                          onSetQty={setQty}
                          onAuditDecrease={(target, diff) =>
                            logSilentCartCancel("qty_decreased", target, diff)
                          }
                          onStockLimit={setScanNotice}
                        />
                        <motion.button
                          whileTap={{ scale: 0.92 }}
                          aria-label={`Tambah ${item.name}`}
                          disabled={!stock.fits(item, items)}
                          onClick={() => {
                            if (stock.fits(item, usePosCartStore.getState().items)) updateQty(item.id, 1);
                          }}
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-pastel-lilac bg-white text-ink-primary hover:bg-pastel-lilac/60 disabled:opacity-40"
                        >
                          <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                        </motion.button>
                        <button
                          onClick={() => handleRemoveItem(item)}
                          aria-label="Hapus item"
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted hover:bg-semantic-downBg hover:text-semantic-down"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                        </button>
                      </div>
                    </div>
                    {editingNoteId === item.id && (
                      <input
                        value={item.kitchenNotes ?? ""}
                        onChange={(e) => setItemMeta(item.id, { kitchenNotes: e.target.value })}
                        placeholder="Catatan dapur / pesanan (misal: less sugar, no ice)..."
                        className="h-8 w-full rounded-lg border border-pastel-lavender bg-white px-2.5 text-[11px] text-ink-primary focus:border-accent-violet focus:outline-none"
                      />
                    )}
                  </motion.div>
                ))
              )}
            </AnimatePresence>
          </div>

          <div className="mt-3 mb-3 grid grid-cols-2 gap-2">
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
              <span>Hold Order</span>
            </button>
          </div>

          {promoInputOpen && !demoMode && (
            <div className="mb-3 space-y-2">
              <div className="flex gap-2">
                <input
                  value={promoDraft}
                  onChange={(e) => {
                    setPromoError(null);
                    setPromoDraft(e.target.value.toUpperCase());
                  }}
                  placeholder="Kode voucher..."
                  className="h-9 flex-1 rounded-control border border-pastel-lavender bg-white px-3 font-mono text-xs uppercase text-ink-primary focus:border-accent-violet focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    const code = promoDraft.trim().toUpperCase();
                    if (!code) return;
                    const found = (ops?.vouchers ?? []).find((v) => v.code.toUpperCase() === code);
                    if (!found) {
                      setPromoError(`Voucher "${code}" tidak ditemukan atau sudah tidak aktif.`);
                      return;
                    }
                    if (cartBaseAfterItemDiscount.lt(new Decimal(found.min_order_amount ?? 0))) {
                      setPromoError(
                        `Minimal belanja ${formatIDR(Number(found.min_order_amount))} (setelah diskon item) untuk voucher ${code}.`
                      );
                      return;
                    }
                    setPromoError(null);
                    setVoucher(code, 0);
                    setPromoInputOpen(false);
                  }}
                  className="cta-pastel-gradient rounded-control px-3 text-xs font-semibold"
                >
                  Pakai
                </button>
              </div>
              {promoError && (
                <p className="text-[11px] font-semibold text-semantic-down">{promoError}</p>
              )}
              {(ops?.vouchers ?? []).length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {(ops?.vouchers ?? []).slice(0, 6).map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => {
                        if (cartBaseAfterItemDiscount.lt(new Decimal(v.min_order_amount ?? 0))) {
                          setPromoError(
                            `Minimal belanja ${formatIDR(Number(v.min_order_amount))} untuk voucher ${v.code}.`
                          );
                          return;
                        }
                        setPromoError(null);
                        setVoucher(v.code.toUpperCase(), 0);
                        setPromoInputOpen(false);
                      }}
                      className="rounded-full border border-pastel-lavender bg-pastel-lilac/40 px-2.5 py-1 font-mono text-[10px] font-bold text-accent-violet hover:bg-pastel-lilac"
                    >
                      {v.code} (
                      {v.discount_type === "percentage"
                        ? `${Number(v.discount_value)}%`
                        : formatIDR(Number(v.discount_value))}
                      )
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="space-y-1.5 text-xs">
            <div className="flex justify-between text-ink-secondary">
              <span>Subtotal{orderType === "ojol" ? " (Harga Ojol)" : ""}</span>
              <span className="font-medium tabular-nums">{formatIDR(totals.grossAmount)}</span>
            </div>
            {totals.discountAmount > 0 && (
              <div className="flex justify-between text-semantic-up">
                <span>Diskon{voucherCode ? ` (${voucherCode})` : ""}</span>
                <span className="font-semibold tabular-nums">
                  -{formatIDR(totals.discountAmount)}
                </span>
              </div>
            )}
            {totals.serviceChargeAmount > 0 && (
              <div className="flex justify-between text-ink-secondary">
                <span>Service Charge ({serviceChargePct}%)</span>
                <span className="font-medium tabular-nums">
                  {formatIDR(totals.serviceChargeAmount)}
                </span>
              </div>
            )}
            <div className="flex justify-between text-ink-secondary">
              <span>
                Pajak ({taxRatePct}%{taxInclusive ? " Inklusif" : ""})
              </span>
              <span className="font-medium tabular-nums">{formatIDR(totals.taxAmount)}</span>
            </div>
            {totals.roundingAmount !== 0 && (
              <div className="flex justify-between text-ink-muted">
                <span>Pembulatan</span>
                <span className="tabular-nums">{formatIDR(totals.roundingAmount)}</span>
              </div>
            )}
          </div>
        </div>

        <div className="mt-2 shrink-0 border-t border-pastel-lilac pt-2">
          <div className="flex flex-wrap items-center justify-between gap-x-2 text-base font-bold text-ink-primary">
            <span>Total Bayar</span>
            <AnimatedNumber value={totals.netAmount} />
          </div>

          {voucherIneligibleReason && (
            <p className="mb-2 rounded-control border border-semantic-warn/30 bg-semantic-warnBg px-2.5 py-1.5 text-[11px] font-semibold text-semantic-warn">
              {voucherIneligibleReason}
            </p>
          )}

          <motion.button
            whileTap={{ scale: 0.985 }}
            disabled={items.length === 0}
            onClick={beginPayment}
            className="cta-pastel-gradient mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-control text-sm font-bold shadow-bento disabled:opacity-45"
          >
            <span>Bayar Sekarang</span><kbd className="hidden rounded border border-white/60 px-1.5 text-xs xl:inline">F8</kbd>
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
            id="pos-member"
            role="dialog"
            aria-modal="true"
            aria-label="Pilih pelanggan"
            tabIndex={-1}
            className="pos-dialog fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
          >
            <motion.div
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain w-full max-w-md space-y-3 p-6"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-ink-primary">Pilih Member / Pelanggan</h2>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setMemberErr(null);
                      setQuickMemberOpen((prev) => !prev);
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-full border border-pastel-lavender bg-pastel-lilac/50 px-2.5 text-[11px] font-bold text-accent-violet hover:bg-pastel-lilac"
                  >
                    {!quickMemberOpen && <Plus className="h-3.5 w-3.5" strokeWidth={2} />}
                    <span>{quickMemberOpen ? "Tutup Form" : "Member Baru"}</span>
                  </button>
                  <button
                    aria-label="Tutup pilihan pelanggan"
                    onClick={() => {
                      setMemberSearch("");
                      setQuickMemberOpen(false);
                      setMemberModalOpen(false);
                    }}
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-ink-secondary"
                  >
                    <X className="h-4 w-4" strokeWidth={1.75} />
                  </button>
                </div>
              </div>

              {quickMemberOpen && (
                <form
                  onSubmit={(e) => void handleQuickCreateMember(e)}
                  className="space-y-2 rounded-2xl border border-pastel-lavender bg-pastel-lilac/30 p-3"
                >
                  <p className="text-[11px] font-bold text-accent-violet">
                    Daftar Member Baru Cepat
                  </p>
                  {memberErr && (
                    <p className="text-[11px] font-semibold text-semantic-down">{memberErr}</p>
                  )}
                  <input
                    required
                    value={newMemberName}
                    onChange={(e) => setNewMemberName(e.target.value)}
                    placeholder="Nama lengkap member..."
                    className="h-9 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-semibold text-ink-primary focus:border-accent-violet focus:outline-none"
                  />
                  <div className="flex gap-2">
                    <input
                      required
                      value={newMemberPhone}
                      onChange={(e) => setNewMemberPhone(e.target.value.replace(/[^\d+]/g, ""))}
                      placeholder="No. WhatsApp (628... / 08...)"
                      className="h-9 flex-1 rounded-control border border-pastel-lilac bg-white px-3 font-mono text-xs text-ink-primary focus:border-accent-violet focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={savingMember}
                      className="cta-pastel-gradient rounded-control px-3.5 text-xs font-bold disabled:opacity-55"
                    >
                      {savingMember ? "Menyimpan..." : "Simpan"}
                    </button>
                  </div>
                </form>
              )}
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                  strokeWidth={1.75}
                />
                <input
                  value={memberSearch}
                  onChange={(e) => setMemberSearch(e.target.value)}
                  placeholder="Cari nama member atau nomor WA..."
                  className="h-10 w-full rounded-control border border-pastel-lavender bg-white pl-9 pr-3 text-xs text-ink-primary placeholder:text-ink-muted focus:border-accent-violet focus:outline-none"
                />
              </div>
              <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                <button
                  type="button"
                  onClick={() => {
                    setCustomer(null, null);
                    setMemberSearch("");
                    setMemberModalOpen(false);
                  }}
                  className="w-full rounded-tile border border-pastel-lilac bg-white/85 p-3 text-left text-xs font-semibold text-ink-secondary hover:border-pastel-lavender"
                >
                  Pelanggan Umum (Tanpa Member)
                </button>
                {(() => {
                  const q = memberSearch.trim().toLowerCase();
                  const matched = (ops?.customers ?? []).filter(
                    (c) =>
                      !q ||
                      c.name.toLowerCase().includes(q) ||
                      (c.phone_wa ?? "").toLowerCase().includes(q)
                  );
                  if (matched.length === 0) {
                    return (
                      <p className="py-6 text-center text-xs text-ink-muted">
                        Member tidak ditemukan.
                      </p>
                    );
                  }
                  return matched.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setCustomer(c.id, c.name);
                        setMemberSearch("");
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
                  ));
                })()}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Variant & Multi-UoM Picker Modal */}
      <AnimatePresence>
        {optionPickerProduct && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            id="pos-options"
            role="dialog"
            aria-modal="true"
            aria-label="Pilihan produk"
            tabIndex={-1}
            className="pos-dialog fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
          >
            <motion.div
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain w-full max-w-md space-y-3.5 p-6"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Layers className="h-4 w-4 text-accent-violet" strokeWidth={1.75} />
                  <div>
                    <h2 className="text-sm font-bold text-ink-primary">
                      {optionPickerProduct.name}
                    </h2>
                    <p className="text-[11px] text-ink-secondary">
                      Pilih varian atau satuan grosir
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Tutup pilihan produk"
                  onClick={() => setOptionPickerProduct(null)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>

              <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                {(optionPickerProduct.variants?.length ?? 0) === 0 && (
                  <button
                    type="button"
                    disabled={!stock.fits({ productId: optionPickerProduct.id }, items)}
                    onClick={() => {
                      const basePrice =
                        orderType === "ojol"
                          ? optionPickerProduct.ojolPrice
                          : optionPickerProduct.sellPrice;
                      addItem({
                        productId: optionPickerProduct.id,
                        name: optionPickerProduct.name,
                        unitPrice: basePrice,
                      });
                      setOptionPickerProduct(null);
                    }}
                    className="flex w-full items-center justify-between rounded-tile border border-pastel-lilac bg-white/90 p-3 text-left text-xs transition hover:border-accent-violet"
                  >
                    <div>
                      <p className="font-bold text-ink-primary">Satuan Dasar (1x)</p>
                      <p className="text-[11px] text-ink-muted">Harga normal satuan</p>
                    </div>
                    <span className="font-bold text-accent-violet tabular-nums">
                      {formatIDR(
                        orderType === "ojol"
                          ? optionPickerProduct.ojolPrice
                          : optionPickerProduct.sellPrice
                      )}
                    </span>
                  </button>
                )}

                {(optionPickerProduct.variants ?? []).map((v) => {
                  const out = !stock.fits({ productId: optionPickerProduct.id, variantId: v.id }, items);
                  const varPrice = resolveCatalogPrice(optionPickerProduct, {
                    variantId: v.id,
                    qty:
                      (items.find(
                        (i) => i.productId === optionPickerProduct.id && i.variantId === v.id
                      )?.qty ?? 0) + 1,
                  });
                  return (
                    <button
                      key={v.id}
                      type="button"
                      disabled={out}
                      onClick={() => {
                        addItem({
                          productId: optionPickerProduct.id,
                          variantId: v.id,
                          variantName: v.variantName,
                          name: `${optionPickerProduct.name} (${v.variantName})`,
                          unitPrice: varPrice,
                        });
                        setOptionPickerProduct(null);
                      }}
                      className="flex w-full items-center justify-between rounded-tile border border-pastel-lilac bg-white/90 p-3 text-left text-xs transition hover:border-accent-violet disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <div>
                        <p className="font-bold text-ink-primary">{v.variantName}</p>
                        <p className="font-mono text-[10px] text-ink-muted">
                          {v.sku}
                          {optionPickerProduct.trackInventory ? ` • Stok ${v.qtyOnHand}` : ""}
                        </p>
                      </div>
                      <span className="font-bold text-accent-violet tabular-nums">
                        {formatIDR(varPrice)}
                      </span>
                    </button>
                  );
                })}

                {(optionPickerProduct.uomConversions ?? []).map((u) => {
                  const uomPrice = resolveCatalogPrice(optionPickerProduct, {
                    unitId: u.unitId,
                  });
                  return (
                    <button
                      key={u.unitId}
                      disabled={!stock.fits({ productId: optionPickerProduct.id, conversionFactor: u.conversionFactor }, items)}
                      type="button"
                      onClick={() => {
                        addItem({
                          productId: optionPickerProduct.id,
                          unitId: u.unitId,
                          unitLabel: u.unitShort,
                          conversionFactor: u.conversionFactor,
                          name: `${optionPickerProduct.name} (${u.unitShort})`,
                          unitPrice: uomPrice,
                        });
                        setOptionPickerProduct(null);
                      }}
                      className="flex w-full items-center justify-between rounded-tile border border-pastel-periwinkle/60 bg-pastel-periwinkle/15 p-3 text-left text-xs transition hover:border-accent-periwinkle"
                    >
                      <div>
                        <p className="font-bold text-ink-primary">
                          Satuan {u.unitShort} (Isi {u.conversionFactor})
                        </p>
                        <p className="text-[10px] text-ink-secondary">
                          Otomatis memotong {u.conversionFactor} satuan dasar
                        </p>
                      </div>
                      <span className="font-bold text-accent-periwinkle tabular-nums">
                        {formatIDR(uomPrice)}
                      </span>
                    </button>
                  );
                })}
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
            id="pos-payment"
            role="dialog"
            aria-modal="true"
            aria-label="Pembayaran"
            tabIndex={-1}
            className="pos-dialog fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
          >
            <motion.div
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden"
            >
              {checkoutSuccess ? (
                <div className="overflow-y-auto p-6 text-center sm:p-7">
                  <div className={`mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full ${checkoutSuccess.offline ? "bg-semantic-warnBg text-semantic-warn" : "bg-semantic-upBg text-semantic-up"}`}>
                    <motion.div
                      initial={{ scale: 0.6, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={{ duration: 0.3, ease: SILKY_EASE }}
                    >
                      {checkoutSuccess.offline ? <Clock className="h-8 w-8" strokeWidth={1.75} /> : <Check className="h-8 w-8" strokeWidth={2.5} />}
                    </motion.div>
                  </div>
                  <h2 role="status" className="text-xl font-bold text-ink-primary">
                    {checkoutSuccess.offline ? "Menunggu konfirmasi" : "Transaksi Berhasil"}
                  </h2>
                  <p className="mt-1 font-mono text-xs text-ink-secondary">
                    {checkoutSuccess.invoice}
                  </p>
                  {checkoutSuccess.offline && (
                    <p className="mt-2 rounded-full bg-semantic-warnBg px-3 py-1 text-xs font-semibold text-semantic-warn">
                      {checkoutSuccess.verificationOnly
                        ? "Respons terputus. Periksa riwayat dan mutasi. Jangan tagih ulang."
                        : "Nota sementara tersimpan di perangkat. Periksa antrean saat terhubung."}
                    </p>
                  )}
                  <div className="my-5 rounded-2xl border border-pastel-lilac bg-white/90 p-4">
                    <p className="text-xs text-ink-secondary">Kembalian</p>
                    <p className="mt-1 text-2xl font-bold text-ink-primary tabular-nums">
                      {formatIDR(checkoutSuccess.change)}
                    </p>
                  </div>
                  {btFeedback && (
                    <p role="status" className="mb-3 rounded-xl bg-pastel-lilac/50 px-3 py-2 text-[11px] font-semibold text-accent-violet">
                      {btFeedback}
                    </p>
                  )}
                  <div className="mb-3 flex items-center justify-between gap-2 text-xs">
                    <label htmlFor="paper-width">Lebar struk</label>
                    <select id="paper-width" className="h-11 rounded-control border border-pastel-lavender bg-white px-3" value={paper}
                      disabled={btPrinting} onChange={e => saveWidePaper(e.target.value === "80")}>
                      <option value="58">58 mm</option><option value="80">80 mm</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <button disabled={btPrinting}
                      onClick={handlePrintThermalReceipt}
                      className="flex h-10 items-center justify-center gap-1.5 rounded-control border border-pastel-lavender bg-white text-xs font-semibold text-ink-primary hover:bg-pastel-lilac/30"
                    >
                      <Printer className="h-4 w-4 text-accent-violet" strokeWidth={1.75} />
                      <span>Cetak {paper} mm</span>
                    </button>
                    <button
                      type="button"
                      disabled={btPrinting || !("bluetooth" in navigator)}
                      onClick={() => void handleDevice("ble")}
                      className="flex h-10 items-center justify-center gap-1.5 rounded-control border border-pastel-periwinkle bg-pastel-periwinkle/20 text-xs font-semibold text-accent-periwinkle hover:bg-pastel-periwinkle/35 disabled:opacity-55"
                    >
                      <Bluetooth className="h-4 w-4" strokeWidth={1.75} />
                      <span>{btPrinting ? "Mencetak..." : "Bluetooth"}</span>
                    </button>
                    <button type="button" disabled={btPrinting || !("usb" in navigator)} onClick={() => void handleDevice("usb")}
                      className="flex min-h-11 items-center justify-center gap-2 rounded-control border border-pastel-lavender bg-white text-xs font-bold disabled:opacity-50">
                      <Usb size={16} strokeWidth={1.75} />USB
                    </button>
                    <button
                      type="button"
                      disabled={checkoutSuccess.offline}
                      onClick={handleShareWhatsappReceipt}
                      className="flex h-10 items-center justify-center gap-1.5 rounded-control border border-semantic-up/30 bg-semantic-upBg text-xs font-semibold text-semantic-up disabled:opacity-50"
                    >
                      <MessageCircle className="h-4 w-4" strokeWidth={1.75} />
                      <span>Kirim WA</span>
                    </button>
                    {canPulse && <div className="col-span-2 flex gap-2">
                      <select aria-label="Sambungan laci" disabled={btPrinting || drawerSent}
                        className="min-w-0 rounded-control border border-pastel-lavender bg-white px-2 text-xs"
                        value={drawerTransport} onChange={e => setDrawerTransport(e.target.value)}>
                        <option value="usb">USB</option><option value="ble">Bluetooth</option>
                      </select>
                      <button type="button" disabled={btPrinting || drawerSent || !((drawerTransport === "usb" ? "usb" : "bluetooth") in navigator)}
                        className="min-h-11 flex-1 rounded-control bg-pastel-lilac text-xs font-bold disabled:opacity-50"
                        onClick={() => void handleDevice(drawerTransport, true)}>Buka laci kas</button>
                    </div>}
                    <button disabled={btPrinting}
                      onClick={() => {
                        setMobileCartOpen(false);
                        setCheckoutSuccess(null);
                        setPayModalOpen(false);
                      }}
                      className="cta-pastel-gradient flex h-10 items-center justify-center rounded-control text-xs font-semibold"
                    >
                      Transaksi Baru
                    </button>
                  </div>
                  {checkoutSuccess.publicToken && (
                    <a
                      href={`/receipt/${checkoutSuccess.publicToken}`}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-3 inline-block text-xs font-semibold text-accent-violet underline"
                    >
                      Buka Tautan Struk Digital
                    </a>
                  )}
                </div>
              ) : (
                <>
                  <div className="flex shrink-0 items-center justify-between border-b border-pastel-lilac/70 px-5 pt-5 pb-3.5 sm:px-6 sm:pt-6">
                    <div>
                      <h2 className="text-lg font-bold text-ink-primary">Pembayaran</h2>
                      <p className="text-xs text-ink-secondary">
                        Total tagihan:{" "}
                        <strong className="text-ink-primary tabular-nums">
                          {formatIDR(grandTotalDue)}
                        </strong>
                        {paymentSurchargeAmount > 0 && (
                          <span className="ml-1.5 rounded-full bg-pastel-lilac px-2 py-0.5 text-[10px] font-bold text-accent-violet tabular-nums">
                            +Biaya Admin {formatIDR(paymentSurchargeAmount)}
                          </span>
                        )}
                      </p>
                    </div>
                    <button
                      aria-label="Tutup pembayaran"
                      disabled={submittingPay}
                      onClick={() => setPayModalOpen(false)}
                      className="flex h-9 w-9 items-center justify-center rounded-full bg-white/80 text-ink-secondary hover:text-ink-primary"
                    >
                      <X className="h-4 w-4" strokeWidth={1.75} />
                    </button>
                  </div>

                  <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-6">
                  {/* Pilihan Meja Kosong & Info Tamu Dine-In langsung di Menu Bayar */}
                  {orderType === "dine_in" && (
                    <div className="mb-4 space-y-2 rounded-2xl border border-pastel-lavender/70 bg-pastel-lilac/35 p-3">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="inline-flex items-center gap-1.5 font-bold text-accent-violet">
                          <UtensilsCrossed className="h-3.5 w-3.5" strokeWidth={1.75} />
                          Meja Dine-In
                        </span>
                        <span className="font-semibold text-ink-secondary tabular-nums">
                          {(ops?.tables ?? []).filter((t) => t.status === "available").length} meja kosong
                        </span>
                      </div>
                      {(ops?.tables ?? []).length > 0 ? (
                        <select
                          value={selectedTableNumber}
                          onChange={(e) => setSelectedTableNumber(e.target.value)}
                          className="h-9 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-semibold text-ink-primary focus:border-accent-violet focus:outline-none"
                        >
                          <option value="">-- Pilih Meja Kosong --</option>
                          {(ops?.tables ?? []).map((t) => (
                            <option key={t.id} value={t.table_number}>
                              Meja {t.table_number} {t.zone_name ? `(${t.zone_name})` : ""} • Kap.{" "}
                              {t.capacity} org —{" "}
                              {t.status === "available"
                                ? "Kosong"
                                : t.status === "awaiting_payment"
                                ? "Menunggu Bayar"
                                : "Terisi (Tautkan Bill)"}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          value={selectedTableNumber}
                          onChange={(e) => setSelectedTableNumber(e.target.value)}
                          placeholder="Nomor Meja (opsional, misal: M-01)"
                          className="h-9 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs text-ink-primary focus:border-accent-violet focus:outline-none"
                        />
                      )}
                      {selectedTableNumber.trim() && (
                        <div className="grid grid-cols-3 gap-2">
                          <div className="col-span-2">
                            <label className="mb-0.5 block text-[10px] font-semibold text-ink-secondary">
                              Nama Pemesan / Tamu
                            </label>
                            <input
                              value={dineInGuestName}
                              onChange={(e) => setDineInGuestName(e.target.value)}
                              placeholder={customerName || "Contoh: Kak Budi"}
                              className="h-8 w-full rounded-lg border border-pastel-lilac bg-white px-2.5 text-xs text-ink-primary focus:border-accent-violet focus:outline-none"
                            />
                          </div>
                          <div>
                            <label className="mb-0.5 block text-[10px] font-semibold text-ink-secondary">
                              Jumlah Org
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={50}
                              value={dineInGuestCount}
                              onChange={(e) =>
                                setDineInGuestCount(Math.max(1, Number(e.target.value) || 1))
                              }
                              className="h-8 w-full rounded-lg border border-pastel-lilac bg-white px-2 text-center text-xs font-bold tabular-nums text-ink-primary focus:border-accent-violet focus:outline-none"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="mb-5 grid grid-cols-2 gap-2.5">
                    {[
                      { id: "cash" as const, label: "Tunai", icon: Banknote, bg: "#F4E7F8" },
                      { id: "qris" as const, label: qrisButtonLabel, icon: QrCode, bg: "#C3C7F4" },
                      { id: "bank_transfer" as const, label: bankMdrRate > 0 ? `Transfer / EDC (${bankMdrRate}%)` : "Transfer / EDC", icon: CreditCard, bg: "#E3AADD" },
                      { id: "kasbon" as const, label: "Kasbon Member", icon: UserPlus, bg: "#F2DDDC" },
                    ].map((m) => {
                      const Icon = m.icon;
                      const active = payMethod === m.id;
                      return (
                        <button
                          key={m.id}
                          onClick={() => {
                            setPayMethod(m.id);
                            setPayError(null);
                            if (m.id === "kasbon" && splitEnabled) {
                              setSplitEnabled(false);
                              setSplitAmount1(0);
                            }
                            if (m.id === "cash" && cashTendered === 0) {
                              setCashTendered(totals.netAmount);
                            }
                          }}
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

                  <div className="mb-3 flex items-center justify-between rounded-control border border-pastel-lilac bg-white/80 px-3 py-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-primary">
                      <Split className="h-3.5 w-3.5 text-accent-violet" strokeWidth={1.75} />
                      Bayar Campuran (Split Payment)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const next = !splitEnabled;
                        setSplitEnabled(next);
                        if (next) {
                          if (payMethod === "kasbon") setPayMethod("cash");
                          setSplitAmount1(Math.floor(totals.netAmount / 2));
                          setSplitMethod2(payMethod === "qris" ? "cash" : "qris");
                        }
                      }}
                      className={`rounded-full px-3 py-1 text-[11px] font-bold transition ${
                        splitEnabled
                          ? "bg-accent-violet text-white"
                          : "bg-pastel-lilac text-accent-violet"
                      }`}
                    >
                      {splitEnabled ? "Aktif" : "Nonaktif"}
                    </button>
                  </div>

                  {splitEnabled && (
                    <div className="mb-4 space-y-2.5 rounded-tile border border-pastel-lavender bg-pastel-lilac/25 p-3.5 text-xs">
                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">
                            Nominal Metode 1 ({payMethod === "cash" ? "Tunai" : payMethod === "qris" ? "QRIS" : "Transfer/EDC"})
                          </label>
                          <NumericInput
                            value={splitAmount1}
                            onChange={(v) => setSplitAmount1(v)}
                            placeholder="0"
                            className="h-10 w-full rounded-control border border-pastel-lavender bg-white px-3 text-sm font-bold text-ink-primary tabular-nums focus:border-accent-violet focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">
                            Metode 2 (Sisa Otomatis)
                          </label>
                          <select
                            value={splitMethod2}
                            onChange={(e) =>
                              setSplitMethod2(e.target.value as "cash" | "qris" | "bank_transfer")
                            }
                            className="h-10 w-full rounded-control border border-pastel-lavender bg-white px-2.5 text-xs font-bold text-ink-primary focus:border-accent-violet focus:outline-none"
                          >
                            <option value="qris">{qrisButtonLabel}</option>
                            <option value="bank_transfer">Transfer / EDC</option>
                            <option value="cash">Tunai</option>
                          </select>
                        </div>
                      </div>
                      <div className="flex items-center justify-between border-t border-pastel-lilac pt-2 text-[11px]">
                        <span className="text-ink-secondary">Sisa dibayar via Metode 2:</span>
                        <strong className="text-sm text-accent-violet tabular-nums">
                          {formatIDR(Decimal.max(0, new Decimal(totals.netAmount).minus(splitAmount1)).toNumber())}
                        </strong>
                      </div>
                    </div>
                  )}

                  {!splitEnabled && payMethod === "cash" && (
                    <div className="mb-5">
                      <label className="mb-1.5 block text-xs font-semibold text-ink-secondary">
                        Uang Diterima (Tunai)
                      </label>
                      <NumericInput
                        value={cashTendered}
                        onChange={(v) => {
                          setPayError(null);
                          setCashTendered(v);
                        }}
                        placeholder={String(totals.netAmount)}
                        className={`h-12 w-full rounded-control border bg-white px-4 text-base font-bold text-ink-primary tabular-nums focus:outline-none ${
                          isCashInsufficient
                            ? "border-semantic-down focus:border-semantic-down"
                            : "border-pastel-lavender focus:border-accent-violet"
                        }`}
                      />
                      <div className="mt-2 flex items-center justify-between rounded-xl px-3 py-1.5 text-xs font-bold tabular-nums bg-white/80 border border-pastel-lilac">
                        {isCashInsufficient ? (
                          <>
                            <span className="text-semantic-down">Kurang Bayar</span>
                            <span className="text-semantic-down">-{formatIDR(cashShortfall)}</span>
                          </>
                        ) : (
                          <>
                            <span className="text-ink-secondary">Kembalian</span>
                            <span className="text-semantic-up">{formatIDR(liveCashChange)}</span>
                          </>
                        )}
                      </div>
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        {smartCashPresets.map((preset) => (
                          <button
                            key={`preset-${preset}`}
                            type="button"
                            onClick={() => {
                              setPayError(null);
                              setCashTendered(preset);
                            }}
                            className={`rounded-full border px-3 py-1 text-xs font-semibold tabular-nums transition ${
                              cashTendered === preset
                                ? "border-accent-violet bg-pastel-lilac text-accent-violet"
                                : "border-pastel-lilac bg-white/85 text-ink-primary hover:bg-pastel-lilac"
                            }`}
                          >
                            {preset === totals.netAmount ? "Uang Pas" : formatIDR(preset)}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {(payMethod === "qris" || (splitEnabled && splitMethod2 === "qris")) && (
                    <div className="mb-5 rounded-tile border border-pastel-lilac bg-white/85 p-4 text-center">
                      {!demoMode && qrisField}
                      {qrisAccount && (
                        <div className="mb-3 space-y-2 text-left text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <strong>MDR toko · {draft ? "Transaksi ini" : "Sesuai rekening"}</strong>
                            {draft && <button type="button" onClick={() => setQrisOverride(null)}
                              className="py-2 font-semibold text-accent-violet">Ikuti rekening</button>}
                          </div>
                          <p className="text-ink-secondary">MDR mengurangi penerimaan toko. Tagihan pelanggan tetap.</p>
                          {canEditQris ? (
                            <>
                              <MdrRateField id="qris-rate" limit={50} label="Tarif MDR QRIS (%)"
                                value={qrisPolicy.ratePct} presets={qrisPresetRates}
                                onChange={(v) => editQrisRate(v, qrisPolicy.freeThrough)} />
                              <label className="flex items-center justify-between gap-2">
                                Bebas MDR sampai (Rp)
                                <NumericInput value={qrisPolicy.freeThrough}
                                  onChange={(v) => editQrisRate(qrisPolicy.ratePct, v)}
                                  className="h-9 w-28 rounded-lg border border-pastel-lavender px-2 text-right tabular-nums" />
                              </label>
                            </>
                          ) : (
                            <p className="text-ink-secondary">
                              {qrisPolicy.ratePct}% di atas {formatSettlementIDR(qrisPolicy.freeThrough)}.
                              Pemilik dapat memberi izin edit di Keuangan.
                            </p>
                          )}
                          <dl aria-live="polite" className="space-y-1 rounded-xl bg-pastel-lilac/40 p-3 tabular-nums">
                            <div className="flex justify-between gap-2">
                              <dt>Dibayar via QRIS</dt><dd>{formatSettlementIDR(qrisBaseAmount)}</dd>
                            </div>
                            <div className="flex justify-between gap-2">
                              <dt>MDR toko ({qrisMdrPreview.isFreeByThreshold ? "bebas" : qrisPolicy.ratePct + "%"})</dt>
                              <dd>{formatSettlementIDR(qrisMdrPreview.fee)}</dd>
                            </div>
                            <div className="flex justify-between gap-2 border-t border-pastel-lavender pt-1 font-bold">
                              <dt>Bersih ke settlement</dt><dd>{formatSettlementIDR(qrisMdrPreview.netSettle)}</dd>
                            </div>
                          </dl>
                        </div>
                      )}
                      {nativeConfig ? (
                        <div className="space-y-2 text-xs">
                          {!nativeAccount ? <p>Pilih rekening QRIS yang telah dihubungkan pemilik.</p>
                            : nativeQr ? (
                              <>
                                <b>{nativeQr.merchant} · {nativeQr.city}</b>
                                {!submittingPay && <QRCodeSVG title="QRIS nominal kasir" value={nativeQr.code} size={272}
                                  level="M" marginSize={4} className="mx-auto h-auto max-w-full" />}
                                <p className="text-ink-secondary">Cek pembayaran di aplikasi merchant. Kode tidak kedaluwarsa otomatis.</p>
                              </>
                            ) : <p role="alert">Periksa pembagian pembayaran dan nominal QRIS Rp1 sampai Rp10.000.000 tanpa desimal.</p>}
                        </div>
                      ) : ops?.outlet?.qris_image_path ? (
                        <>
                          <p className="text-[11px] font-semibold text-ink-secondary">
                            Tunjukkan QRIS berikut ke pelanggan • Nominal{" "}
                            <strong className="text-ink-primary tabular-nums">
                              {formatIDR(qrisBaseAmount)}
                            </strong>
                          </p>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={lumaposApi.getUploadUrl(ops.outlet.qris_image_path)}
                            alt="QRIS Statis Toko"
                            className="mx-auto mt-2.5 max-h-44 rounded-xl border border-pastel-lilac bg-white object-contain p-1.5"
                          />
                          <p className="mt-2 text-[11px] text-ink-muted">
                            Pastikan notifikasi masuk sesuai nominal sebelum menekan konfirmasi.
                          </p>
                        </>
                      ) : (
                        <p className="text-xs text-ink-secondary">
                          Gambar QRIS statis cabang belum diunggah. Owner dapat mengunggahnya di{" "}
                          <strong>Staf &amp; Cabang &rarr; Struk &amp; QRIS</strong>. Anda tetap
                          dapat menyelesaikan transaksi setelah pembayaran QRIS terverifikasi.
                        </p>
                      )}
                    </div>
                  )}

                  {(payMethod === "bank_transfer" || (splitEnabled && splitMethod2 === "bank_transfer")) && (
                    <div className="mb-5 rounded-tile border border-pastel-lilac bg-white/85 p-4 text-xs text-ink-secondary">
                      <p className="font-bold text-ink-primary">Mode Transfer Bank / Mesin EDC</p>
                      {!demoMode && bankField}
                      {/* Biaya Admin / MDR EDC manual dibebankan ke pelanggan */}
                      <MdrRateField
                        label="Biaya Admin / MDR EDC (%)"
                        value={activeEdcSurchargePct}
                        presets={edcPresetRates}
                        onChange={(v) => {
                          setEdcMdrTouched(true);
                          setManualEdcMdrPct(v);
                        }}
                      />
                      <div className="mb-3 rounded-xl border border-pastel-lavender/60 bg-pastel-lilac/35 px-3 py-2 text-left text-[11px]">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-ink-secondary">
                            Tagihan Belanja ({bankAccount?.name || "Bank/EDC"})
                          </span>
                          <strong className="text-ink-primary tabular-nums">
                            {formatIDR(edcBaseAmount)}
                          </strong>
                        </div>
                        <div className="mt-1 flex items-center justify-between">
                          <span className="tabular-nums text-ink-secondary">
                            Biaya Admin EDC ({activeEdcSurchargePct}%)
                          </span>
                          <strong
                            className={`tabular-nums ${
                              edcSurchargeAmount > 0 ? "text-accent-violet" : "text-ink-secondary"
                            }`}
                          >
                            {edcSurchargeAmount > 0 ? `+ ${formatIDR(edcSurchargeAmount)}` : "Rp 0"}
                          </strong>
                        </div>
                        <div className="mt-1 flex items-center justify-between border-t border-pastel-lavender/50 pt-1">
                          <span className="font-bold text-ink-primary">
                            Total Dibayar Pelanggan (Mesin EDC)
                          </span>
                          <strong className="text-sm font-bold text-accent-violet tabular-nums">
                            {formatIDR(edcPayAmount)}
                          </strong>
                        </div>
                        {bankMdrRate > 0 && (
                          <div className="mt-1 flex items-center justify-between border-t border-dashed border-pastel-lavender/50 pt-1 text-[10px] text-ink-muted">
                            <span>
                              Est. potongan penyedia EDC{" "}
                              {bankMdrPreview.isFreeByThreshold
                                ? `(<= ${formatIDR(bankMdrMin)} gratis)`
                                : `(${bankMdrRate}%: -${formatIDR(bankMdrPreview.fee)})`}
                            </span>
                            <span className="font-semibold text-ink-secondary tabular-nums">
                              Cair: {formatIDR(bankMdrPreview.netSettle)}
                            </span>
                          </div>
                        )}
                      </div>
                      <p className="mt-2">
                        Gesek kartu di mesin EDC toko atau cek mutasi m-Banking sebesar{" "}
                        <strong className="text-ink-primary tabular-nums">
                          {formatIDR(edcPayAmount)}
                        </strong>
                        , lalu klik Konfirmasi. Pembukuan otomatis masuk ke akun{" "}
                        <strong>{bankAccount?.name || "Bank/EDC"}</strong>.
                      </p>
                    </div>
                  )}
                  </div>

                  <div className="shrink-0 border-t border-pastel-lilac/70 bg-white/80 px-5 py-3.5 sm:px-6">
                  {!isOnline && (
                    <p role="status" className="mb-2 rounded-control bg-semantic-warnBg p-2 text-xs text-semantic-warn">
                      Offline. Hanya tunai atau kasbon yang dapat diantrekan. Stok dan harga diperiksa saat sinkronisasi.
                    </p>
                  )}
                  {payError && (
                    <div
                      role="alert"
                      className="mb-3 flex items-center gap-2 rounded-control border border-semantic-down/30 bg-semantic-downBg px-3 py-2 text-xs font-medium text-semantic-down"
                    >
                      <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                      <span>{payError}</span>
                    </div>
                  )}

                  <motion.button
                    whileTap={{ scale: 0.985 }}
                    disabled={submittingPay || isCashInsufficient || (!isOnline && needsConnection) ||
                      (!!nativeConfig && (payMethod === "qris" || (splitEnabled && splitMethod2 === "qris")) && !nativeQr)}
                    onClick={() => void handleCompletePayment()}
                    className="cta-pastel-gradient flex h-12 w-full items-center justify-center gap-2 rounded-control text-sm font-bold disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span>
                      {submittingPay
                        ? "Memproses Transaksi..."
                        : isCashInsufficient
                        ? `Uang Tunai Kurang ${formatIDR(cashShortfall)}`
                        : !isOnline ? (needsConnection ? "Perlu koneksi" : "Simpan ke antrean")
                        : nativeQr ? "Konfirmasi pembayaran QRIS"
                        : "Konfirmasi & Selesaikan Transaksi"}
                    </span>
                    <ArrowRight className="h-4 w-4" strokeWidth={2} />
                  </motion.button>
                  </div>
                </>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      {/* Modal Antrean Offline Bermasalah (Conflict Recovery) */}
      <AnimatePresence>
        {conflictModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            id="pos-conflict"
            role="dialog"
            aria-modal="true"
            aria-label="Antrean offline"
            tabIndex={-1}
            className="pos-dialog fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/40 p-4 backdrop-blur-sm"
            onClick={() => setConflictModalOpen(false)}
          >
            <motion.div
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              onClick={(e) => e.stopPropagation()}
              className="glass-app-shell max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain w-full max-w-md rounded-card p-5"
            >
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-bold text-ink-primary">
                    Nota perlu ditinjau ({conflictOfflineCount})
                  </h2>
                  <p className="text-[11px] text-ink-secondary">
                    Periksa alasan dan riwayat transaksi. Setelah penyebab diperbaiki, coba lagi dengan nomor yang sama.
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Tutup antrean offline"
                  onClick={() => setConflictModalOpen(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>
              <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                {conflictOfflineCount > conflictRecords.length && (
                  <p className="text-xs">Ada nota lama tanpa identitas kasir. Periksa riwayat bersama pemilik. Jangan hapus data browser.</p>
                )}
                {conflictRecords.map((rec) => (
                  <div
                    key={rec.idempotency_key}
                    className="flex items-center justify-between gap-2 rounded-xl border border-semantic-down/25 bg-white p-3 text-xs"
                  >
                    <div>
                      <p className="font-mono font-bold text-ink-primary">{rec.local_invoice_ref}</p>
                      {rec.last_error && <p className="break-words text-xs text-semantic-down">{rec.last_error}</p>}
                      <p className="text-[11px] text-ink-secondary tabular-nums">
                        {formatIDR(rec.net_amount)} •{" "}
                        {new Date(rec.local_created_at).toLocaleString("id-ID")}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col gap-1">
                      <button type="button" disabled={!isOnline || syncingOffline}
                        className="rounded-lg bg-pastel-lavender px-3 py-2 font-bold text-ink-primary disabled:opacity-50"
                        onClick={async () => {
                          setSyncingOffline(true);
                          try {
                            await retryConflictOfflineOrders(offlineScope, rec.idempotency_key);
                            await refreshOfflineCount();
                            invalidatePos();
                          } catch { setStorageError(true); }
                          finally { setSyncingOffline(false); }
                        }}>
                        {rec.verify_only ? "Cek nota" : "Coba lagi"}
                      </button>
                      <button disabled={syncingOffline}
                        type="button"
                        onClick={async () => {
                          if (
                            typeof window !== "undefined" &&
                            !window.confirm(
                              `Hapus antrean ${rec.local_invoice_ref} dari perangkat ini? Pastikan Anda sudah mencatat transaksi secara manual bila diperlukan.`
                            )
                          ) {
                            return;
                          }
                          await dismissConflictOfflineOrder(offlineScope, rec.idempotency_key);
                          await refreshOfflineCount();
                        }}
                        className="rounded-lg border border-semantic-down/30 bg-semantic-downBg px-2.5 py-1 text-[11px] font-bold text-semantic-down"
                      >
                        Hapus
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-4 flex gap-2">
                <button
                  type="button"
                  disabled={!isOnline || syncingOffline || conflictRecords.length === 0}
                  onClick={async () => {
                    setSyncingOffline(true);
                    try {
                      await retryConflictOfflineOrders(offlineScope);
                      await refreshOfflineCount();
                      invalidatePos();
                    } catch {
                      setStorageError(true);
                    } finally {
                      setSyncingOffline(false);
                    }
                  }}
                  className="cta-pastel-gradient flex h-10 flex-1 items-center justify-center gap-1.5 rounded-control text-xs font-bold disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncingOffline ? "animate-spin" : ""}`} strokeWidth={2} />
                  <span>Coba Sinkron Ulang Semua</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal Kamera Scan Barcode */}
      <AnimatePresence>
        {cameraScanOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            id="pos-camera"
            role="dialog"
            aria-modal="true"
            aria-label="Pindai barcode"
            tabIndex={-1}
            className="pos-dialog fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/40 p-4 backdrop-blur-sm"
            onClick={() => setCameraScanOpen(false)}
          >
            <motion.div
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              onClick={(e) => e.stopPropagation()}
              className="glass-app-shell max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain w-full max-w-sm rounded-card p-5"
            >
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="flex h-8 w-8 items-center justify-center rounded-full bg-pastel-lilac text-accent-violet">
                    <ScanBarcode className="h-4 w-4" strokeWidth={1.85} />
                  </div>
                  <div>
                    <h2 className="text-sm font-bold text-ink-primary">Scan Barcode Kamera</h2>
                    <p className="text-[11px] text-ink-secondary">
                      Otomatis tambah produk ke keranjang
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Tutup kamera"
                  onClick={() => setCameraScanOpen(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-ink-secondary hover:text-ink-primary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>

              <button type="button" onClick={() => setCameraFacing(cameraFacing === "user" ? "environment" : "user")}
                className="mb-2 min-h-10 rounded-control bg-pastel-lilac px-3 text-xs font-semibold">
                Gunakan kamera {cameraFacing === "user" ? "belakang" : "depan"}
              </button>
              {cameraScanError && (
                <div className="rounded-tile border border-semantic-down/30 bg-semantic-downBg p-3.5 text-xs text-semantic-down">
                  <p className="font-semibold">{cameraScanError}</p>
                </div>
              )}
                <div hidden={!!cameraScanError} className="relative overflow-hidden rounded-tile border border-pastel-lavender/70 bg-ink-primary/90">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="aspect-[4/3] w-full object-cover"
                  />
                  <div className="pointer-events-none absolute inset-x-6 top-1/2 h-0.5 -translate-y-1/2 bg-accent-violet/80 shadow-[0_0_8px_#7C5CBF]" />
                </div>

              {cameraScanStatus && !cameraScanError && (
                <p className="mt-3 rounded-control bg-white/85 px-3 py-2 text-center text-xs font-semibold text-ink-primary">
                  {cameraScanStatus}
                </p>
              )}

              <button
                type="button"
                onClick={() => setCameraScanOpen(false)}
                className="mt-3 h-10 w-full rounded-control border border-pastel-lavender/70 bg-white text-xs font-bold text-ink-primary hover:bg-pastel-lilac/40"
              >
                Tutup Kamera
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
