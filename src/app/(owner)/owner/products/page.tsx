'use client';

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Decimal from "decimal.js";
import { AnimatePresence, motion } from "framer-motion";
import {
  Plus,
  Search,
  Layers,
  ChefHat,
  Scale,
  Tag,
  Edit3,
  Trash2,
  X,
  Lock,
  TrendingUp,
  AlertCircle,
} from "lucide-react";
import { lumaposApi } from "@/lib/api/client";
import { useOwnerFilterStore, useOwnerSession } from "@/hooks/useOwnerLiveData";
import { formatIDR } from "@/lib/utils";
import { bentoCardVariants, bentoContainerVariants, modalVariants } from "@/lib/motion/presets";

interface BomIngredient {
  id: string;
  componentProductId?: string;
  name: string;
  unit: string;
  qtyRequired: number;
  yieldFactor: number;
  unitCost: number;
  isPackaging?: boolean;
}

interface PriceTier {
  minQty: number;
  tierPrice: number;
}

interface UomConversion {
  unitId?: string;
  unitName: string;
  factor: number;
  sellPrice: number;
}

interface OwnerProductItem {
  id: string;
  isNew?: boolean;
  sku: string;
  barcode: string;
  name: string;
  category: string;
  productType: "single" | "variant" | "bundle" | "service";
  sellPrice: number;
  ojolPrice: number;
  directHpp: number;
  stockQty: number;
  hasBom: boolean;
  bomItems: BomIngredient[];
  priceTiers: PriceTier[];
  uomConversions: UomConversion[];
}

interface LiveProductsPayload {
  products: {
    id: string;
    sku: string;
    barcode: string | null;
    name: string;
    category_name: string | null;
    base_unit_short: string | null;
    product_type: string;
    sell_price: string | number;
    ojol_price: string | number | null;
    has_bom_recipe: boolean;
    inventory_balances: { qty_on_hand: string | number; avg_cost: string | number }[];
    recipes_bom: {
      id: string;
      component_product_id: string;
      component_name: string;
      qty_required: string | number;
      yield_factor: string | number;
      is_packaging: boolean;
    }[];
    price_tiers: { min_qty: string | number; tier_price: string | number }[];
    uom_conversions: {
      unit_id: string;
      unit_short: string;
      conversion_factor: string | number;
      sell_price: string | number | null;
    }[];
  }[];
}

const INITIAL_OWNER_PRODUCTS: OwnerProductItem[] = [
  {
    id: "prod-1",
    sku: "FNB-001",
    barcode: "8991001001",
    name: "Iced Matcha Oat Latte",
    category: "Minuman",
    productType: "variant",
    sellPrice: 32000,
    ojolPrice: 38000,
    directHpp: 0,
    stockQty: 28,
    hasBom: true,
    bomItems: [
      { id: "b1", name: "Bubuk Matcha Ceremonial", unit: "gr", qtyRequired: 8, yieldFactor: 0.95, unitCost: 650 },
      { id: "b2", name: "Susu Oat Barista", unit: "ml", qtyRequired: 160, yieldFactor: 1.0, unitCost: 38 },
      { id: "b3", name: "Simple Syrup", unit: "ml", qtyRequired: 15, yieldFactor: 1.0, unitCost: 22 },
      { id: "b4", name: "Cup PET 16oz + Lid + Sedotan", unit: "set", qtyRequired: 1, yieldFactor: 1.0, unitCost: 1350, isPackaging: true },
    ],
    priceTiers: [],
    uomConversions: [],
  },
  {
    id: "prod-2",
    sku: "RTL-005",
    barcode: "8991001005",
    name: "Air Mineral 600ml",
    category: "Grosir",
    productType: "single",
    sellPrice: 5000,
    ojolPrice: 6000,
    directHpp: 2650,
    stockQty: 120,
    hasBom: false,
    bomItems: [],
    priceTiers: [
      { minQty: 6, tierPrice: 4000 },
      { minQty: 24, tierPrice: 3500 },
    ],
    uomConversions: [
      { unitName: "Pack (6 Pcs)", factor: 6, sellPrice: 24000 },
      { unitName: "Karton (24 Pcs)", factor: 24, sellPrice: 84000 },
    ],
  },
  {
    id: "prod-3",
    sku: "SRV-006",
    barcode: "8991001006",
    name: "Jasa Laundry Express 3kg",
    category: "Jasa",
    productType: "service",
    sellPrice: 45000,
    ojolPrice: 45000,
    directHpp: 0,
    stockQty: 999,
    hasBom: true,
    bomItems: [
      { id: "b5", name: "Deterjen Cair Konsentrat", unit: "ml", qtyRequired: 60, yieldFactor: 1.0, unitCost: 45 },
      { id: "b6", name: "Parfum Laundry Sakura", unit: "ml", qtyRequired: 20, yieldFactor: 1.0, unitCost: 85 },
      { id: "b7", name: "Plastik Packing + Label", unit: "pcs", qtyRequired: 1, yieldFactor: 1.0, unitCost: 1200, isPackaging: true },
    ],
    priceTiers: [],
    uomConversions: [],
  },
];

function computeProductHpp(p: OwnerProductItem): number {
  if (!p.hasBom || p.bomItems.length === 0) return p.directHpp;
  let total = new Decimal(0);
  for (const b of p.bomItems) {
    const effQty = new Decimal(b.qtyRequired).div(Math.max(0.01, b.yieldFactor));
    total = total.plus(effQty.times(b.unitCost));
  }
  return total.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber();
}

export default function OwnerProductsPage() {
  const { demoMode, me } = useOwnerSession();
  const { selectedOutletId } = useOwnerFilterStore();
  const queryClient = useQueryClient();

  const [demoProducts, setDemoProducts] = useState<OwnerProductItem[]>(INITIAL_OWNER_PRODUCTS);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<"all" | "single" | "variant" | "bundle" | "service">("all");
  const [editing, setEditing] = useState<OwnerProductItem | null>(null);
  const [editorTab, setEditorTab] = useState<"basic" | "bom" | "tiers" | "uom">("basic");
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const productsQuery = useQuery({
    queryKey: ["owner-products", selectedOutletId],
    queryFn: () =>
      lumaposApi.getOwnerProducts(selectedOutletId || undefined) as Promise<LiveProductsPayload>,
    enabled: !demoMode && Boolean(me?.businessId),
  });

  const products: OwnerProductItem[] = useMemo(() => {
    if (demoMode) return demoProducts;
    const rawList = productsQuery.data?.products ?? [];
    const costByProductId = new Map<string, { cost: number; unit: string }>();
    for (const r of rawList) {
      const avg = Number(r.inventory_balances?.[0]?.avg_cost ?? 0);
      costByProductId.set(r.id, { cost: avg, unit: r.base_unit_short ?? "pcs" });
    }

    return rawList.map((r) => {
      const stockSum = (r.inventory_balances ?? []).reduce(
        (s, b) => s + Number(b.qty_on_hand ?? 0),
        0
      );
      const directCost = Number(r.inventory_balances?.[0]?.avg_cost ?? 0);
      const pType: OwnerProductItem["productType"] =
        r.product_type === "variant" ||
        r.product_type === "bundle" ||
        r.product_type === "service"
          ? r.product_type
          : "single";

      return {
        id: r.id,
        sku: r.sku,
        barcode: r.barcode ?? "",
        name: r.name,
        category: r.category_name ?? "Umum",
        productType: pType,
        sellPrice: Number(r.sell_price),
        ojolPrice: Number(r.ojol_price ?? r.sell_price),
        directHpp: directCost,
        stockQty: Number(stockSum.toFixed(2)),
        hasBom: r.has_bom_recipe,
        bomItems: (r.recipes_bom ?? []).map((b) => {
          const comp = costByProductId.get(b.component_product_id);
          return {
            id: b.id,
            componentProductId: b.component_product_id,
            name: b.component_name,
            unit: comp?.unit ?? "pcs",
            qtyRequired: Number(b.qty_required),
            yieldFactor: Number(b.yield_factor),
            unitCost: comp?.cost ?? 0,
            isPackaging: b.is_packaging,
          };
        }),
        priceTiers: (r.price_tiers ?? []).map((t) => ({
          minQty: Number(t.min_qty),
          tierPrice: Number(t.tier_price),
        })),
        uomConversions: (r.uom_conversions ?? []).map((u) => ({
          unitId: u.unit_id,
          unitName: u.unit_short,
          factor: Number(u.conversion_factor),
          sellPrice: Number(u.sell_price ?? r.sell_price),
        })),
      };
    });
  }, [demoMode, demoProducts, productsQuery.data]);

  const filtered = useMemo(() => {
    return products.filter((p) => {
      const matchType = typeFilter === "all" || p.productType === typeFilter;
      const q = search.trim().toLowerCase();
      const matchQ = !q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q);
      return matchType && matchQ;
    });
  }, [products, search, typeFilter]);

  const startCreateProduct = () => {
    setErrorMsg(null);
    setEditing({
      id: `prod-${Date.now()}`,
      isNew: true,
      sku: `PRD-${Math.floor(100 + Math.random() * 899)}`,
      barcode: "",
      name: "",
      category: "Minuman",
      productType: "single",
      sellPrice: 25000,
      ojolPrice: 30000,
      directHpp: 12000,
      stockQty: 0,
      hasBom: false,
      bomItems: [],
      priceTiers: [],
      uomConversions: [],
    });
    setEditorTab("basic");
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || !editing.name.trim()) return;
    setErrorMsg(null);

    if (demoMode) {
      setDemoProducts((prev) => {
        const exists = prev.some((p) => p.id === editing.id);
        return exists ? prev.map((p) => (p.id === editing.id ? editing : p)) : [editing, ...prev];
      });
      setEditing(null);
      return;
    }

    const recipesBom = editing.hasBom
      ? editing.bomItems
          .map((b) => {
            const matchedId =
              b.componentProductId ||
              products.find((p) => p.name.toLowerCase() === b.name.trim().toLowerCase())?.id;
            return matchedId
              ? {
                  componentProductId: matchedId,
                  qtyRequired: b.qtyRequired,
                  yieldFactor: Math.min(1, Math.max(0.01, b.yieldFactor || 1)),
                  isPackaging: Boolean(b.isPackaging),
                }
              : null;
          })
          .filter((x): x is NonNullable<typeof x> => x !== null)
      : [];

    if (editing.hasBom && editing.bomItems.length > 0 && recipesBom.length !== editing.bomItems.length) {
      setErrorMsg("Pilih komponen BOM dari produk/bahan baku yang sudah terdaftar di katalog.");
      return;
    }

    const payload: Record<string, unknown> = {
      sku: editing.sku.trim(),
      barcode: editing.barcode.trim() || null,
      name: editing.name.trim(),
      categoryName: editing.category.trim() || "Umum",
      productType: editing.productType,
      sellPrice: editing.sellPrice,
      ojolPrice: editing.ojolPrice,
      trackInventory: editing.productType !== "service",
      hasBomRecipe: editing.hasBom && recipesBom.length > 0,
      directHpp: editing.directHpp,
      stockQty: editing.stockQty,
      outletId: selectedOutletId || undefined,
      recipesBom,
      priceTiers: editing.priceTiers.filter((t) => t.minQty > 0),
      uomConversions: editing.uomConversions
        .filter((u) => u.unitName.trim() && u.factor > 0)
        .map((u) => ({
          unitId: u.unitId,
          unitName: u.unitName.trim(),
          conversionFactor: u.factor,
          sellPrice: u.sellPrice,
        })),
    };

    setBusy(true);
    try {
      if (editing.isNew) {
        await lumaposApi.createOwnerProduct(payload);
      } else {
        await lumaposApi.updateOwnerProduct({ id: editing.id, ...payload });
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["owner-products"] }),
        queryClient.invalidateQueries({ queryKey: ["owner-inventory"] }),
        queryClient.invalidateQueries({ queryKey: ["pos-catalog"] }),
      ]);
      setEditing(null);
    } catch (err) {
      setErrorMsg((err as Error).message || "Gagal menyimpan produk.");
    } finally {
      setBusy(false);
    }
  };

  const editingHpp = editing ? computeProductHpp(editing) : 0;
  const editingMarginPct =
    editing && editing.sellPrice > 0
      ? Number((((editing.sellPrice - editingHpp) / editing.sellPrice) * 100).toFixed(1))
      : 0;

  return (
    <motion.div
      variants={bentoContainerVariants}
      initial="hidden"
      animate="visible"
      className="flex flex-col gap-5"
    >
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-bold tracking-tight text-ink-primary">
              Master Produk, Multi-Satuan &amp; Resep BOM
            </h2>
            <span className="inline-flex items-center gap-1 rounded-full bg-pastel-lilac px-2.5 py-0.5 text-[10px] font-bold text-accent-violet">
              <Lock className="h-3 w-3" strokeWidth={2} />
              HPP Khusus Owner
            </span>
          </div>
          <p className="text-xs text-ink-secondary">
            Kelola katalog universal (Ritel, Grosir, F&amp;B BOM, Jasa) dengan kalkulasi HPP &amp; Margin otomatis
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
              strokeWidth={1.75}
            />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari produk atau SKU..."
              className="h-10 w-52 rounded-full border border-white/90 bg-white/85 pl-10 pr-4 text-xs text-ink-primary focus:border-accent-violet focus:outline-none"
            />
          </div>
          <button
            onClick={startCreateProduct}
            className="cta-pastel-gradient flex h-10 items-center gap-1.5 rounded-full px-4 text-xs font-bold shadow-bento"
          >
            <Plus className="h-4 w-4" strokeWidth={2} />
            <span>Tambah Produk</span>
          </button>
        </div>
      </div>

      {/* Type Filter Pills */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: "all" as const, label: "Semua Tipe" },
          { id: "single" as const, label: "Produk Tunggal / Grosir" },
          { id: "variant" as const, label: "Varian & F&B BOM" },
          { id: "service" as const, label: "Jasa / Layanan" },
          { id: "bundle" as const, label: "Paket Bundling" },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTypeFilter(t.id)}
            className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
              typeFilter === t.id
                ? "border border-pastel-lavender bg-pastel-lilac text-accent-violet"
                : "bg-white/75 text-ink-secondary hover:bg-white"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Products Table Card */}
      <motion.div variants={bentoCardVariants} className="bento-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-pastel-lilac bg-pastel-lilac/35 text-[11px] font-bold uppercase tracking-wider text-ink-secondary">
              <tr>
                <th className="px-5 py-3.5">Produk &amp; SKU</th>
                <th className="px-4 py-3.5">Tipe &amp; Fitur</th>
                <th className="px-4 py-3.5 text-right">Harga Jual</th>
                <th className="px-4 py-3.5 text-right">HPP (Terisolasi)</th>
                <th className="px-4 py-3.5 text-right">Margin (GPM)</th>
                <th className="px-4 py-3.5 text-right">Stok</th>
                <th className="px-5 py-3.5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pastel-lilac/70">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-xs text-ink-muted">
                    {!demoMode && productsQuery.isLoading
                      ? "Memuat katalog produk dari PostgreSQL..."
                      : "Belum ada produk terdaftar. Klik Tambah Produk untuk membuat katalog."}
                  </td>
                </tr>
              ) : (
                filtered.map((p) => {
                  const hpp = computeProductHpp(p);
                  const gpm = p.sellPrice > 0 ? ((p.sellPrice - hpp) / p.sellPrice) * 100 : 0;
                  return (
                    <tr key={p.id} className="transition hover:bg-pastel-lilac/25">
                      <td className="px-5 py-4">
                        <p className="font-bold text-ink-primary">{p.name}</p>
                        <p className="mt-0.5 font-mono text-[11px] text-ink-muted">
                          {p.sku} • {p.category}
                        </p>
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex flex-wrap gap-1.5">
                          <span className="rounded-full bg-pastel-periwinkle/35 px-2.5 py-0.5 text-[10px] font-semibold capitalize text-accent-periwinkle">
                            {p.productType}
                          </span>
                          {p.hasBom && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-pastel-lilac px-2.5 py-0.5 text-[10px] font-semibold text-accent-violet">
                              <ChefHat className="h-3 w-3" strokeWidth={1.75} />
                              BOM ({p.bomItems.length})
                            </span>
                          )}
                          {p.priceTiers.length > 0 && (
                            <span className="rounded-full bg-pastel-rose/70 px-2.5 py-0.5 text-[10px] font-semibold text-semantic-warn">
                              Grosir ({p.priceTiers.length})
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-4 text-right font-bold text-ink-primary tabular-nums">
                        {formatIDR(p.sellPrice)}
                        <p className="text-[10px] font-normal text-ink-muted">
                          Ojol: {formatIDR(p.ojolPrice)}
                        </p>
                      </td>
                      <td className="px-4 py-4 text-right font-semibold text-ink-secondary tabular-nums">
                        {formatIDR(hpp)}
                      </td>
                      <td className="px-4 py-4 text-right tabular-nums">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                            gpm >= 45
                              ? "bg-semantic-upBg text-semantic-up"
                              : gpm >= 25
                              ? "bg-semantic-warnBg text-semantic-warn"
                              : "bg-semantic-downBg text-semantic-down"
                          }`}
                        >
                          <TrendingUp className="h-3 w-3" strokeWidth={2} />
                          {gpm.toFixed(1)}%
                        </span>
                      </td>
                      <td className="px-4 py-4 text-right font-semibold text-ink-primary tabular-nums">
                        {p.productType === "service" ? "Non-Stok" : p.stockQty}
                      </td>
                      <td className="px-5 py-4 text-right">
                        <button
                          onClick={() => {
                            setErrorMsg(null);
                            setEditing(JSON.parse(JSON.stringify(p)));
                            setEditorTab(p.hasBom ? "bom" : "basic");
                          }}
                          className="inline-flex h-8 items-center gap-1.5 rounded-control border border-pastel-lilac bg-white px-3 text-xs font-semibold text-accent-violet transition hover:border-pastel-lavender hover:bg-pastel-lilac/40"
                        >
                          <Edit3 className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>Edit &amp; BOM</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </motion.div>

      {/* Slide-Over / Glass Editor Modal */}
      <AnimatePresence>
        {editing && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
          >
            <motion.form
              onSubmit={(e) => void handleSaveProduct(e)}
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden"
            >
              {/* Modal Header */}
              <div className="flex items-center justify-between border-b border-white/70 px-6 py-4">
                <div>
                  <h3 className="text-base font-bold text-ink-primary">
                    {editing.name || "Produk Baru"}
                  </h3>
                  <p className="text-xs text-ink-secondary">
                    HPP Otomatis:{" "}
                    <strong className="text-ink-primary tabular-nums">{formatIDR(editingHpp)}</strong>{" "}
                    • Margin:{" "}
                    <strong className="text-semantic-up tabular-nums">{editingMarginPct}%</strong>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>

              {/* Editor Tabs */}
              <div className="flex flex-wrap gap-2 border-b border-white/70 bg-white/50 px-6 py-3">
                {[
                  { id: "basic" as const, label: "Info & Harga", icon: Layers },
                  { id: "bom" as const, label: "Resep BOM & HPP", icon: ChefHat },
                  { id: "tiers" as const, label: "Harga Grosir", icon: Tag },
                  { id: "uom" as const, label: "Multi-Satuan (UoM)", icon: Scale },
                ].map((t) => {
                  const Icon = t.icon;
                  const active = editorTab === t.id;
                  return (
                    <button
                      type="button"
                      key={t.id}
                      onClick={() => setEditorTab(t.id)}
                      className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                        active
                          ? "bg-pastel-lilac text-accent-violet"
                          : "bg-white/80 text-ink-secondary hover:text-ink-primary"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" strokeWidth={1.75} />
                      <span>{t.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Tab Content */}
              <div className="flex-1 overflow-y-auto p-6 space-y-4">
                {errorMsg && (
                  <div
                    role="alert"
                    className="flex items-center gap-2 rounded-control border border-semantic-down/30 bg-semantic-downBg px-3.5 py-2.5 text-xs font-medium text-semantic-down"
                  >
                    <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                    <span>{errorMsg}</span>
                  </div>
                )}

                {editorTab === "basic" && (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                        Nama Produk / Layanan
                      </label>
                      <input
                        required
                        value={editing.name}
                        onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                        className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3.5 text-sm font-semibold text-ink-primary focus:border-accent-violet focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-ink-secondary">SKU</label>
                      <input
                        required
                        value={editing.sku}
                        onChange={(e) => setEditing({ ...editing, sku: e.target.value })}
                        className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3.5 font-mono text-xs text-ink-primary focus:border-accent-violet focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                        Kategori
                      </label>
                      <input
                        value={editing.category}
                        onChange={(e) => setEditing({ ...editing, category: e.target.value })}
                        placeholder="Minuman / Makanan / Grosir / Jasa"
                        className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3.5 text-xs text-ink-primary focus:border-accent-violet focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                        Tipe Produk
                      </label>
                      <select
                        value={editing.productType}
                        onChange={(e) =>
                          setEditing({
                            ...editing,
                            productType: e.target.value as OwnerProductItem["productType"],
                          })
                        }
                        className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-medium text-ink-primary focus:border-accent-violet focus:outline-none"
                      >
                        <option value="single">Produk Tunggal / Ritel</option>
                        <option value="variant">Produk Varian (F&amp;B / Fashion)</option>
                        <option value="bundle">Paket Bundling</option>
                        <option value="service">Produk Jasa (Non-Stok)</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                        Barcode (Opsional)
                      </label>
                      <input
                        value={editing.barcode}
                        onChange={(e) => setEditing({ ...editing, barcode: e.target.value })}
                        className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3.5 font-mono text-xs text-ink-primary focus:border-accent-violet focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                        Harga Jual Normal (Rp)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={editing.sellPrice}
                        onChange={(e) => setEditing({ ...editing, sellPrice: Number(e.target.value) })}
                        className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3.5 text-sm font-bold text-ink-primary tabular-nums focus:border-accent-violet focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                        Harga Channel Ojol (Markup)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={editing.ojolPrice}
                        onChange={(e) => setEditing({ ...editing, ojolPrice: Number(e.target.value) })}
                        className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3.5 text-sm font-bold text-ink-primary tabular-nums focus:border-accent-violet focus:outline-none"
                      />
                    </div>
                    {!editing.hasBom && (
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                          HPP Langsung / Moving Avg (Rp)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={editing.directHpp}
                          onChange={(e) => setEditing({ ...editing, directHpp: Number(e.target.value) })}
                          className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3.5 text-sm font-bold text-ink-primary tabular-nums focus:border-accent-violet focus:outline-none"
                        />
                      </div>
                    )}
                    {editing.isNew && editing.productType !== "service" && (
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                          Saldo Stok Awal
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={editing.stockQty}
                          onChange={(e) => setEditing({ ...editing, stockQty: Number(e.target.value) })}
                          className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3.5 text-sm font-bold text-ink-primary tabular-nums focus:border-accent-violet focus:outline-none"
                        />
                      </div>
                    )}
                  </div>
                )}

                {editorTab === "bom" && (
                  <div className="space-y-4">
                    <label className="flex items-center justify-between rounded-2xl border border-pastel-lilac bg-white/85 p-3.5">
                      <div>
                        <p className="text-xs font-bold text-ink-primary">Aktifkan Resep / Bill of Materials (BOM)</p>
                        <p className="text-[11px] text-ink-secondary">
                          Stok bahan baku &amp; kemasan otomatis terpotong setiap produk terjual di POS
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={editing.hasBom}
                        onChange={(e) => setEditing({ ...editing, hasBom: e.target.checked })}
                        className="h-4 w-4 accent-[#7C5CBF]"
                      />
                    </label>

                    {editing.hasBom && (
                      <>
                        <div className="space-y-2.5">
                          {editing.bomItems.map((b, idx) => (
                            <div
                              key={b.id}
                              className="grid grid-cols-12 items-center gap-2 rounded-xl border border-pastel-lilac bg-white p-2.5 text-xs"
                            >
                              {!demoMode && products.length > 0 ? (
                                <select
                                  value={b.componentProductId ?? ""}
                                  onChange={(e) => {
                                    const picked = products.find((p) => p.id === e.target.value);
                                    const next = [...editing.bomItems];
                                    next[idx] = {
                                      ...b,
                                      componentProductId: picked?.id,
                                      name: picked?.name ?? "",
                                      unitCost: picked?.directHpp ?? b.unitCost,
                                    };
                                    setEditing({ ...editing, bomItems: next });
                                  }}
                                  className="col-span-4 h-9 rounded-lg border border-pastel-lilac bg-white px-2 font-medium"
                                >
                                  <option value="">-- Pilih Bahan --</option>
                                  {products
                                    .filter((p) => p.id !== editing.id)
                                    .map((p) => (
                                      <option key={p.id} value={p.id}>
                                        {p.name}
                                      </option>
                                    ))}
                                </select>
                              ) : (
                                <input
                                  value={b.name}
                                  placeholder="Nama Bahan / Kemasan"
                                  onChange={(e) => {
                                    const next = [...editing.bomItems];
                                    next[idx] = { ...b, name: e.target.value };
                                    setEditing({ ...editing, bomItems: next });
                                  }}
                                  className="col-span-4 h-9 rounded-lg border border-pastel-lilac px-2.5 font-medium"
                                />
                              )}
                              <input
                                type="number"
                                step="0.1"
                                value={b.qtyRequired}
                                onChange={(e) => {
                                  const next = [...editing.bomItems];
                                  next[idx] = { ...b, qtyRequired: Number(e.target.value) };
                                  setEditing({ ...editing, bomItems: next });
                                }}
                                className="col-span-2 h-9 rounded-lg border border-pastel-lilac px-2 text-center tabular-nums"
                                title="Takaran"
                              />
                              <input
                                value={b.unit}
                                onChange={(e) => {
                                  const next = [...editing.bomItems];
                                  next[idx] = { ...b, unit: e.target.value };
                                  setEditing({ ...editing, bomItems: next });
                                }}
                                className="col-span-2 h-9 rounded-lg border border-pastel-lilac px-2 text-center"
                                placeholder="gr/ml"
                              />
                              <input
                                type="number"
                                value={b.unitCost}
                                onChange={(e) => {
                                  const next = [...editing.bomItems];
                                  next[idx] = { ...b, unitCost: Number(e.target.value) };
                                  setEditing({ ...editing, bomItems: next });
                                }}
                                className="col-span-3 h-9 rounded-lg border border-pastel-lilac px-2 text-right tabular-nums"
                                title="HPP per Satuan"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setEditing({
                                    ...editing,
                                    bomItems: editing.bomItems.filter((x) => x.id !== b.id),
                                  })
                                }
                                className="col-span-1 flex h-9 items-center justify-center text-ink-muted hover:text-semantic-down"
                              >
                                <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                              </button>
                            </div>
                          ))}
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            const firstComp = products.find((p) => p.id !== editing.id);
                            setEditing({
                              ...editing,
                              bomItems: [
                                ...editing.bomItems,
                                {
                                  id: `b-${Date.now()}`,
                                  componentProductId: firstComp?.id,
                                  name: firstComp?.name ?? "",
                                  unit: "pcs",
                                  qtyRequired: 1,
                                  yieldFactor: 1,
                                  unitCost: firstComp?.directHpp ?? 100,
                                },
                              ],
                            });
                          }}
                          className="inline-flex items-center gap-1.5 rounded-control border border-dashed border-pastel-lavender bg-pastel-lilac/35 px-3.5 py-2 text-xs font-semibold text-accent-violet"
                        >
                          <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                          <span>Tambah Bahan Baku / Kemasan</span>
                        </button>
                      </>
                    )}
                  </div>
                )}

                {editorTab === "tiers" && (
                  <div className="space-y-3">
                    <p className="text-xs text-ink-secondary">
                      Harga otomatis turun saat kasir menjual melebihi kuantitas minimal grosir.
                    </p>
                    {editing.priceTiers.map((tier, idx) => (
                      <div key={idx} className="flex items-center gap-3 rounded-xl border border-pastel-lilac bg-white p-3">
                        <div className="flex-1">
                          <label className="text-[10px] font-semibold text-ink-muted">Minimal Qty</label>
                          <input
                            type="number"
                            value={tier.minQty}
                            onChange={(e) => {
                              const next = [...editing.priceTiers];
                              next[idx] = { ...tier, minQty: Number(e.target.value) };
                              setEditing({ ...editing, priceTiers: next });
                            }}
                            className="mt-1 h-9 w-full rounded-lg border border-pastel-lilac px-3 text-xs font-bold tabular-nums"
                          />
                        </div>
                        <div className="flex-1">
                          <label className="text-[10px] font-semibold text-ink-muted">Harga Satuan Grosir (Rp)</label>
                          <input
                            type="number"
                            value={tier.tierPrice}
                            onChange={(e) => {
                              const next = [...editing.priceTiers];
                              next[idx] = { ...tier, tierPrice: Number(e.target.value) };
                              setEditing({ ...editing, priceTiers: next });
                            }}
                            className="mt-1 h-9 w-full rounded-lg border border-pastel-lilac px-3 text-xs font-bold tabular-nums"
                          />
                        </div>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setEditing({
                          ...editing,
                          priceTiers: [...editing.priceTiers, { minQty: 12, tierPrice: Math.max(0, editing.sellPrice - 2000) }],
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-control border border-dashed border-pastel-lavender bg-pastel-lilac/35 px-3.5 py-2 text-xs font-semibold text-accent-violet"
                    >
                      <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                      <span>Tambah Tingkat Grosir</span>
                    </button>
                  </div>
                )}

                {editorTab === "uom" && (
                  <div className="space-y-3">
                    <p className="text-xs text-ink-secondary">
                      Definisikan konversi satuan beli/jual (misal 1 Karton = 24 Pcs) agar stok dasar terkonversi otomatis.
                    </p>
                    {editing.uomConversions.map((u, idx) => (
                      <div key={idx} className="grid grid-cols-3 gap-2.5 rounded-xl border border-pastel-lilac bg-white p-3">
                        <input
                          value={u.unitName}
                          placeholder="Nama Satuan (Karton)"
                          onChange={(e) => {
                            const next = [...editing.uomConversions];
                            next[idx] = { ...u, unitName: e.target.value };
                            setEditing({ ...editing, uomConversions: next });
                          }}
                          className="h-9 rounded-lg border border-pastel-lilac px-2.5 text-xs font-medium"
                        />
                        <input
                          type="number"
                          value={u.factor}
                          placeholder="Isi Base Unit"
                          onChange={(e) => {
                            const next = [...editing.uomConversions];
                            next[idx] = { ...u, factor: Number(e.target.value) };
                            setEditing({ ...editing, uomConversions: next });
                          }}
                          className="h-9 rounded-lg border border-pastel-lilac px-2.5 text-xs font-bold tabular-nums"
                        />
                        <input
                          type="number"
                          value={u.sellPrice}
                          placeholder="Harga Jual Satuan"
                          onChange={(e) => {
                            const next = [...editing.uomConversions];
                            next[idx] = { ...u, sellPrice: Number(e.target.value) };
                            setEditing({ ...editing, uomConversions: next });
                          }}
                          className="h-9 rounded-lg border border-pastel-lilac px-2.5 text-xs font-bold tabular-nums"
                        />
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setEditing({
                          ...editing,
                          uomConversions: [...editing.uomConversions, { unitName: "Karton", factor: 24, sellPrice: editing.sellPrice * 22 }],
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-control border border-dashed border-pastel-lavender bg-pastel-lilac/35 px-3.5 py-2 text-xs font-semibold text-accent-violet"
                    >
                      <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                      <span>Tambah Konversi Satuan</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Modal Footer */}
              <div className="flex items-center justify-end gap-2.5 border-t border-white/70 bg-white/60 px-6 py-4">
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="h-10 rounded-control border border-pastel-lilac bg-white px-4 text-xs font-semibold text-ink-secondary"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="cta-pastel-gradient h-10 rounded-control px-5 text-xs font-bold disabled:opacity-55"
                >
                  {busy ? "Menyimpan..." : "Simpan & Sinkron ke Kasir"}
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
