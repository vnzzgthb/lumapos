'use client';

import { Term, useBeginner } from "@/components/owner/Beginner";
import { RecordAction } from "@/components/owner/RecordAction";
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
  Download,
  Upload,
  Check,
  CheckCircle2,
  ImagePlus,
  Package,
  Printer,
} from "lucide-react";
import { lumaposApi } from "@/lib/api/client";
import { useOwnerFilterStore, useOwnerSession } from "@/hooks/useOwnerLiveData";
import { formatIDR } from "@/lib/utils";
import { NumericInput } from "@/components/ui/NumericInput";
import { bentoCardVariants, bentoContainerVariants, modalVariants } from "@/lib/motion/presets";

const PASTEL_SWATCHES = [
  { hex: "#F4E7F8", label: "Lilac" },
  { hex: "#F2DDDC", label: "Rose" },
  { hex: "#F6BCBA", label: "Peach" },
  { hex: "#E3AADD", label: "Orchid" },
  { hex: "#C8A8E9", label: "Lavender" },
  { hex: "#C3C7F4", label: "Periwinkle" },
];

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

interface ProductVariantDraft {
  id?: string;
  sku: string;
  barcode?: string;
  variantName: string;
  sellPrice: number;
  ojolPrice?: number;
}

interface OwnerProductItem {
  id: string;
  isNew?: boolean;
  sku: string;
  barcode: string;
  name: string;
  category: string;
  categoryColor?: string;
  imageUrl?: string;
  productType: "single" | "variant" | "bundle" | "service" | "raw_material" | "semi_finished";
  sellPrice: number;
  ojolPrice: number;
  directHpp: number;
  stockQty: number;
  hasBom: boolean;
  bomItems: BomIngredient[];
  priceTiers: PriceTier[];
  uomConversions: UomConversion[];
  variants?: ProductVariantDraft[];
  isActive?: boolean;
  // [] is the explicit all-outlets scope. null is an unfinished form choice.
  allowedOutletIds?: string[] | null;
}

interface LiveProductsPayload {
  outlets: { id: string; name: string; enabled_modes?: string[] }[];
  categories?: {
    id: string;
    name: string;
    color_token: string | null;
    kitchen_station?: string | null;
  }[];
  products: {
    id: string;
    sku: string;
    barcode: string | null;
    name: string;
    image_url?: string | null;
    category_id?: string | null;
    category_name: string | null;
    base_unit_short: string | null;
    product_type: string;
    sell_price: string | number;
    ojol_price: string | number | null;
    has_bom_recipe: boolean;
    is_active?: boolean;
    outlet_overrides?: { allowed_outlet_ids?: string[] } | null;
    inventory_balances: { outlet_id: string; variant_id: string | null; qty_on_hand: string | number; avg_cost: string | number; stock_unit_cost?: string | number }[];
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
      unit_name?: string;
      unit_short: string;
      conversion_factor: string | number;
      sell_price: string | number | null;
    }[];
    variants?: {
      id: string;
      sku: string;
      barcode: string | null;
      variant_name: string;
      sell_price: string | number;
      ojol_price: string | number | null;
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
  const beginner = useBeginner();
  const { demoMode, me } = useOwnerSession();
  const { selectedOutletId } = useOwnerFilterStore();
  const queryClient = useQueryClient();

  const [demoProducts, setDemoProducts] = useState<OwnerProductItem[]>(INITIAL_OWNER_PRODUCTS);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<
    "all" | "single" | "variant" | "bundle" | "service" | "raw_material" | "semi_finished"
  >("all");
  const [editing, setEditing] = useState<OwnerProductItem | null>(null);
  const [editorTab, setEditorTab] = useState<"basic" | "variants" | "bom" | "tiers" | "uom">("basic");
  const [busy, setBusy] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [newCatName, setNewCatName] = useState("");
  const [newCatColor, setNewCatColor] = useState("#C8A8E9");
  const [newCatStation, setNewCatStation] = useState<"kitchen" | "bar" | "none">("kitchen");
  const [demoCategories, setDemoCategories] = useState<
    { id: string; name: string; color: string; kitchenStation: "kitchen" | "bar" | "none" }[]
  >([
    { id: "cat-1", name: "Minuman", color: "#C3C7F4", kitchenStation: "bar" },
    { id: "cat-2", name: "Makanan", color: "#F6BCBA", kitchenStation: "kitchen" },
    { id: "cat-3", name: "Grosir", color: "#C8A8E9", kitchenStation: "none" },
    { id: "cat-4", name: "Jasa", color: "#E3AADD", kitchenStation: "none" },
  ]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [restockId, setRestockId] = useState("");
  const [stockSource, setStockSource] = useState("");
  const [restockTarget, setRestockTarget] = useState<OwnerProductItem | null>(null);
  const [restockQty, setRestockQty] = useState<number>(10);
  const [restockCost, setRestockCost] = useState<number>(0);
  const [restockOutletId, setRestockOutletId] = useState<string>("");
  const [restockVariantId, setRestockVariantId] = useState<string>("");

  const handlePrintBarcodeLabels = (targets: OwnerProductItem[]) => {
    if (targets.length === 0) return;
    const win = window.open("", "_blank", "width=760,height=680");
    if (!win) return;
    const esc = (s: string) =>
      s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const renderBarsSvg = (code: string) => {
      const seed = (code || "0000").replace(/\s+/g, "");
      let x = 4;
      const rects: string[] = [];
      for (let i = 0; i < seed.length; i += 1) {
        const v = seed.charCodeAt(i);
        const w1 = (v % 2) + 1;
        const w2 = ((v >> 1) % 2) + 1;
        const w3 = ((v >> 2) % 2) + 1;
        rects.push(`<rect x="${x}" y="0" width="${w1}" height="28" fill="#111"/>`);
        x += w1 + w2;
        rects.push(`<rect x="${x}" y="0" width="${w3}" height="28" fill="#111"/>`);
        x += w3 + 2;
      }
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${Math.max(80, x + 4)} 28" style="width:100%;height:28px;">${rects.join("")}</svg>`;
    };
    const cardsHtml = targets
      .map((p) => {
        const code = p.barcode || p.sku;
        return `<div class="lbl">
          <div class="name">${esc(p.name)}</div>
          <div class="price">${formatIDR(p.sellPrice)}</div>
          ${renderBarsSvg(code)}
          <div class="code">${esc(code)}</div>
        </div>`;
      })
      .join("");
    const html = `<!doctype html><html><head><meta charset="utf-8"/><title>Label Barcode & Harga Rak</title>
      <style>@page{margin:8mm;}body{font-family:system-ui,sans-serif;margin:0;color:#111;}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;}.lbl{border:1px dashed #999;border-radius:8px;padding:8px 10px;text-align:center;page-break-inside:avoid;}.name{font-size:11px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}.price{font-size:14px;font-weight:800;margin:3px 0 4px;}.code{font-family:ui-monospace,monospace;font-size:10px;letter-spacing:1px;margin-top:2px;}</style>
      </head><body><div class="grid">${cardsHtml}</div><script>window.onload=function(){window.print();};</script></body></html>`;
    win.document.open();
    win.document.write(html);
    win.document.close();
  };

  const handleDownloadCsvTemplate = () => {
    const csv = [
      "SKU,Nama Produk,Kategori,Tipe,Harga Jual,HPP Modal,Stok Awal,Barcode",
      "RTL-101,Teh Botol 350ml,Minuman,single,6000,3800,48,8991002001",
      "FNB-201,Nasi Goreng Spesial,Makanan,single,25000,12000,20,",
      "SRV-301,Cuci Motor Express,Jasa,service,15000,3000,0,",
    ].join("\r\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "template-produk-lumapos.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const parseCsvLine = (line: string, delim: string): string[] => {
    const out: string[] = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delim && !inQuotes) {
        out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const handleImportCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setErrorMsg(null);
    setFeedback(null);

    try {
      const text = (await file.text()).replace(/^\uFEFF/, "");
      const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length < 2) {
        setErrorMsg("File CSV kosong atau belum memiliki baris data produk.");
        return;
      }
      const delim = lines[0].includes(";") && !lines[0].includes(",") ? ";" : ",";
      const parseCsvNumber = (raw?: string): number => {
        const s = (raw || "").replace(/[^0-9.,-]/g, "").trim();
        if (!s) return 0;
        // Format ribuan Indonesia: "25.000" atau "1.250.000" atau "25.000,50"
        if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) {
          return Number(s.replace(/\./g, "").replace(",", ".")) || 0;
        }
        // Format desimal koma Indonesia: "1,5"
        if (/^\d+,\d+$/.test(s)) {
          return Number(s.replace(",", ".")) || 0;
        }
        return Number(s.replace(/,/g, "")) || 0;
      };
      const parsedItems = lines.slice(1).map((line, idx) => {
        const cols = parseCsvLine(line, delim);
        const sku = cols[0] || `SKU-${Date.now()}-${idx}`;
        const name = cols[1] || "";
        const categoryName = cols[2] || "Umum";
        const rawType = (cols[3] || "single").toLowerCase();
        const productType: OwnerProductItem["productType"] =
          rawType === "service" ||
          rawType === "variant" ||
          rawType === "bundle" ||
          rawType === "raw_material" ||
          rawType === "semi_finished"
            ? rawType
            : "single";
        const sellPrice = parseCsvNumber(cols[4]);
        const directHpp = parseCsvNumber(cols[5]);
        const stockQty = parseCsvNumber(cols[6]);
        const barcode = cols[7] || "";
        return { sku, name, categoryName, productType, sellPrice, directHpp, stockQty, barcode };
      }).filter((r) => r.name.length > 0);

      if (parsedItems.length === 0) {
        setErrorMsg("Tidak ada baris produk valid yang dapat diimpor.");
        return;
      }

      if (demoMode) {
        setDemoProducts((prev) => [
          ...parsedItems.map((it, i) => ({
            id: `csv-${Date.now()}-${i}`,
            sku: it.sku,
            barcode: it.barcode,
            name: it.name,
            category: it.categoryName,
            productType: it.productType,
            sellPrice: it.sellPrice,
            ojolPrice: it.sellPrice,
            directHpp: it.directHpp,
            stockQty: it.stockQty,
            hasBom: false,
            bomItems: [],
            priceTiers: [],
            uomConversions: [],
          })),
          ...prev,
        ]);
        setFeedback(`Berhasil mengimpor ${parsedItems.length} produk dari CSV.`);
        return;
      }

      setBusy(true);
      const res = (await lumaposApi.createOwnerProduct({
        action: "bulk_import",
        outletId: selectedOutletId || undefined,
        items: parsedItems,
      })) as { importedCount?: number; skippedCount?: number };
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["owner-products"] }),
        queryClient.invalidateQueries({ queryKey: ["owner-inventory"] }),
        queryClient.invalidateQueries({ queryKey: ["owner-accounting"] }),
        queryClient.invalidateQueries({ queryKey: ["owner-overview"] }),
        queryClient.invalidateQueries({ queryKey: ["pos-catalog"] }),
      ]);
      setFeedback(
        `Import selesai: ${res.importedCount ?? parsedItems.length} produk tersimpan ke PostgreSQL${
          res.skippedCount ? ` (${res.skippedCount} baris dilewati)` : ""
        }.`
      );
    } catch (err) {
      setErrorMsg((err as Error).message || "Gagal mengimpor file CSV.");
    } finally {
      setBusy(false);
    }
  };

  const productsQuery = useQuery({
    queryKey: ["owner-products", selectedOutletId, me?.businessId, me?.userId, me?.outletId],
    queryFn: () =>
      lumaposApi.getOwnerProducts(selectedOutletId || undefined) as Promise<LiveProductsPayload>,
    enabled: !demoMode && Boolean(me?.businessId),
  });

  const businessOutlets = productsQuery.data?.outlets ?? [];
  const restockOutlets = businessOutlets.filter(o =>
    (!selectedOutletId || selectedOutletId === o.id) &&
    (!restockTarget?.allowedOutletIds?.length || restockTarget.allowedOutletIds.includes(o.id))
  );
  const targetOutlet = restockOutlets.length === 1 ? restockOutlets[0].id
    : restockOutlets.find(o => o.id === restockOutletId)?.id ?? "";
  const targetBalance = productsQuery.data?.products.find(p => p.id === restockTarget?.id)
    ?.inventory_balances.find(b => b.outlet_id === targetOutlet && (b.variant_id ?? "") === restockVariantId);
  const initialOutlets = editing?.allowedOutletIds === null ? [] : businessOutlets.filter(o =>
    !editing?.allowedOutletIds?.length || editing.allowedOutletIds.includes(o.id)
  );
  const initialTargets = !editing?.isNew && initialOutlets.some(o => o.id === selectedOutletId)
    ? initialOutlets.filter(o => o.id === selectedOutletId) : initialOutlets;

  const products: OwnerProductItem[] = useMemo(() => {
    if (demoMode) return demoProducts;
    const rawList = productsQuery.data?.products ?? [];
    const costByProductId = new Map<string, { cost: number; unit: string }>();
    for (const r of rawList) {
      // Weight all visible branches and variants. A first row is not representative.
      let units = new Decimal(0);
      let value = new Decimal(0);
      for (const balance of r.inventory_balances) {
        const qty = new Decimal(balance.qty_on_hand);
        if (qty.lte(0)) continue;
        units = units.plus(qty);
        value = value.plus(qty.times(balance.stock_unit_cost ?? balance.avg_cost));
      }
      const avg = units.gt(0) ? value.div(units).toDecimalPlaces(4).toNumber()
        : Number(r.inventory_balances[0]?.avg_cost ?? 0);
      costByProductId.set(r.id, { cost: avg, unit: r.base_unit_short ?? "pcs" });
    }

    const catColorByName = new Map(
      (productsQuery.data?.categories ?? []).map((c) => [
        c.name.toLowerCase(),
        c.color_token || "#C8A8E9",
      ])
    );

    return rawList.map((r) => {
      const stockSum = (r.inventory_balances ?? []).reduce(
        (s, b) => s.plus(b.qty_on_hand ?? 0),
        new Decimal(0)
      );
      const directCost = costByProductId.get(r.id)?.cost ?? 0;
      const pType: OwnerProductItem["productType"] =
        r.product_type === "variant" ||
        r.product_type === "bundle" ||
        r.product_type === "service" ||
        r.product_type === "raw_material" ||
        r.product_type === "semi_finished"
          ? r.product_type
          : "single";
      const catName = r.category_name ?? "Umum";

      return {
        id: r.id,
        sku: r.sku,
        barcode: r.barcode ?? "",
        name: r.name,
        category: catName,
        categoryColor: catColorByName.get(catName.toLowerCase()) ?? "#C8A8E9",
        imageUrl: r.image_url ?? undefined,
        productType: pType,
        sellPrice: Number(r.sell_price),
        ojolPrice: r.ojol_price !== null ? Number(r.ojol_price) : 0,
        directHpp: directCost,
        stockQty: stockSum.toNumber(),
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
          unitName: u.unit_name || u.unit_short,
          factor: Number(u.conversion_factor),
          sellPrice: u.sell_price !== null ? Number(u.sell_price) : 0,
        })),
        variants: (r.variants ?? []).map((v) => ({
          id: v.id,
          sku: v.sku,
          barcode: v.barcode ?? "",
          variantName: v.variant_name,
          sellPrice: Number(v.sell_price),
          ojolPrice: v.ojol_price !== null ? Number(v.ojol_price) : undefined,
        })),
        isActive: r.is_active !== false,
        allowedOutletIds: Array.isArray(r.outlet_overrides?.allowed_outlet_ids)
          ? r.outlet_overrides.allowed_outlet_ids.filter((id): id is string => typeof id === "string")
          : [],
      };
    });
  }, [demoMode, demoProducts, productsQuery.data]);

  const filtered = useMemo(() => {
    return products.filter((p) => {
      const active = p.isActive !== false;
      if (!showArchived && !active) return false;
      const matchType = typeFilter === "all" || p.productType === typeFilter;
      const q = search.trim().toLowerCase();
      const matchQ = !q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q);
      return matchType && matchQ;
    });
  }, [products, search, typeFilter, showArchived]);


  const handleQuickRestockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !restockTarget || restockQty <= 0 || (!demoMode && !stockSource)) return;
    setErrorMsg(null);
    if (demoMode) {
      setDemoProducts((prev) =>
        prev.map((item) =>
          item.id === restockTarget.id
            ? { ...item, stockQty: item.stockQty + restockQty }
            : item
        )
      );
      setFeedback(`Stok "${restockTarget.name}" bertambah +${restockQty}.`);
      setRestockTarget(null);
      return;
    }
    if (!targetOutlet) {
      setErrorMsg("Pilih cabang tujuan stok masuk terlebih dahulu.");
      return;
    }
    const targetVariants = restockTarget.variants ?? [];
    if (targetVariants.length > 0 && !restockVariantId) {
      setErrorMsg("Pilih varian produk yang akan ditambah stoknya.");
      return;
    }
    try {
      setBusy(true);
      await lumaposApi.createOwnerProduct({
        action: "quick_restock", stockSource, requestId: restockId,
        productId: restockTarget.id,
        variantId: restockVariantId || undefined,
        qtyAdd: restockQty,
        unitCost: restockCost > 0 ? restockCost : undefined,
        outletId: targetOutlet,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["owner-products"] }),
        queryClient.invalidateQueries({ queryKey: ["owner-inventory"] }),
        queryClient.invalidateQueries({ queryKey: ["owner-accounting"] }),
        queryClient.invalidateQueries({ queryKey: ["owner-overview"] }),
        queryClient.invalidateQueries({ queryKey: ["pos-catalog"] }),
      ]);
      setFeedback(`Stok "${restockTarget.name}" berhasil ditambah +${restockQty} di PostgreSQL.`);
      setRestockTarget(null);
      setRestockVariantId("");
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const availableCategories = useMemo(() => {
    if (demoMode) return demoCategories;
    return (productsQuery.data?.categories ?? []).map((c) => ({
      id: c.id,
      name: c.name,
      color: c.color_token || "#C8A8E9",
      kitchenStation: (c.kitchen_station === "bar" || c.kitchen_station === "none"
        ? c.kitchen_station
        : "kitchen") as "kitchen" | "bar" | "none",
    }));
  }, [demoMode, demoCategories, productsQuery.data?.categories]);

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newCatName.trim();
    if (!clean) return;
    setErrorMsg(null);
    if (demoMode) {
      setDemoCategories((prev) => {
        const exists = prev.some((c) => c.name.toLowerCase() === clean.toLowerCase());
        return exists
          ? prev.map((c) =>
              c.name.toLowerCase() === clean.toLowerCase()
                ? { ...c, name: clean, color: newCatColor, kitchenStation: newCatStation }
                : c
            )
          : [
              ...prev,
              {
                id: `cat-${Date.now()}`,
                name: clean,
                color: newCatColor,
                kitchenStation: newCatStation,
              },
            ];
      });
      setNewCatName("");
      setFeedback(`Kategori "${clean}" tersimpan.`);
      return;
    }
    try {
      setBusy(true);
      await lumaposApi.createOwnerProduct({
        action: "create_category",
        name: clean,
        colorToken: newCatColor,
        kitchenStation: newCatStation,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["owner-products"] }),
        queryClient.invalidateQueries({ queryKey: ["pos-operations"] }),
      ]);
      setNewCatName("");
      setFeedback(`Kategori "${clean}" tersimpan dan siap dipilih di dropdown produk.`);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };


  const handleUploadProductPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !editing) return;
    if (demoMode) {
      setErrorMsg("Upload foto produk hanya tersedia pada mode PostgreSQL live.");
      return;
    }
    try {
      setUploadingPhoto(true);
      setErrorMsg(null);
      const uploaded = await lumaposApi.uploadFile(file, "products");
      setEditing((prev) => (prev ? { ...prev, imageUrl: uploaded.path } : null));
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setUploadingPhoto(false);
    }
  };

  const startCreateProduct = () => {
    setErrorMsg(null);
    const targets = businessOutlets.filter(outlet => !selectedOutletId || outlet.id === selectedOutletId);
    const mode = targets[0]?.enabled_modes?.[0];
    const preset = beginner && targets.every(t => t.enabled_modes?.length === 1 && t.enabled_modes[0] === mode) ? mode : undefined;
    const category = preset === "service" ? "Jasa" : preset === "fnb" ? "Menu" : preset === "wholesale" ? "Grosir" : "Umum";
    const defaultCat = availableCategories[0];
    setEditing({
      id: `prod-${Date.now()}`,
      isNew: true,
      sku: `PRD-${Math.floor(100 + Math.random() * 899)}`,
      barcode: "",
      name: "",
      category: defaultCat?.name ?? category,
      categoryColor: defaultCat?.color ?? "#C8A8E9",
      imageUrl: "",
      productType: preset === "service" ? "service" : "single",
      sellPrice: 0,
      ojolPrice: 0,
      directHpp: 0,
      stockQty: 0,
      hasBom: false,
      bomItems: [],
      priceTiers: [],
      uomConversions: [],
      variants: [],
      allowedOutletIds: selectedOutletId ? [selectedOutletId] : [],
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

    if (editing.allowedOutletIds === null) {
      setEditorTab("basic");
      setErrorMsg("Pilih cabang produk atau pilih Semua Cabang.");
      return;
    }
    const variants = editing.variants ?? [];
    if ((editing.productType === "variant" && !variants.length) ||
        variants.some(v => !v.variantName.trim() || !v.sku.trim())) {
      setEditorTab("variants");
      setErrorMsg("Lengkapi nama dan SKU untuk setiap varian produk.");
      return;
    }
    if (editing.isNew && editing.productType !== "service" && !initialTargets.length) {
      setErrorMsg("Pilih cabang aktif untuk stok awal.");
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
      categoryColor: editing.categoryColor || "#C8A8E9",
      imageUrl: editing.imageUrl?.trim() || null,
      productType: editing.productType,
      sellPrice: editing.sellPrice,
      ojolPrice: editing.ojolPrice > 0 ? editing.ojolPrice : null,
      trackInventory: editing.productType !== "service",
      hasBomRecipe: editing.hasBom && recipesBom.length > 0,
      ...(editing.isNew || editing.directHpp !== products.find(p => p.id === editing.id)?.directHpp
        ? { directHpp: editing.directHpp } : {}),
      ...(editing.isNew ? { stockQty: editing.stockQty } : {}),
      outletId: initialTargets.length === 1 ? initialTargets[0].id : undefined,
      outletOverrides: {
        allowed_outlet_ids: editing.allowedOutletIds ?? [],
      },
      recipesBom,
      priceTiers: editing.priceTiers.filter((t) => t.minQty > 0),
      uomConversions: editing.uomConversions
        .filter((u) => u.unitName.trim() && u.factor > 0)
        .map((u) => ({
          unitId: u.unitId,
          unitName: u.unitName.trim(),
          conversionFactor: u.factor,
          sellPrice: u.sellPrice > 0 ? u.sellPrice : null,
        })),
      variants: (editing.variants ?? [])
        .filter((v) => v.variantName.trim() && v.sku.trim())
        .map((v) => ({
          id: v.id,
          sku: v.sku.trim(),
          barcode: v.barcode?.trim() || null,
          variantName: v.variantName.trim(),
          sellPrice: v.sellPrice,
          ojolPrice: v.ojolPrice && v.ojolPrice > 0 ? v.ojolPrice : null,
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
        queryClient.invalidateQueries({ queryKey: ["owner-accounting"] }),
        queryClient.invalidateQueries({ queryKey: ["owner-overview"] }),
        queryClient.invalidateQueries({ queryKey: ["pos-catalog"] }),
      ]);
      if (editing.isNew && selectedOutletId && editing.allowedOutletIds?.length && !editing.allowedOutletIds.includes(selectedOutletId)) {
        setFeedback(`Produk disimpan di ${initialTargets.map(o => o.name).join(", ")}. Ganti filter cabang untuk melihatnya.`);
      }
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
      className="flex flex-col gap-3.5"
    >
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-bold tracking-tight text-ink-primary">
              {beginner ? "Daftar produk" : "Master Produk, Kategori & Resep BOM"}
            </h2>
            <span className="inline-flex items-center gap-1 rounded-full bg-pastel-lilac px-2 py-0.5 text-[10px] font-bold text-accent-violet">
              <Lock className="h-3 w-3" strokeWidth={2} />
              {beginner ? "Biaya produk" : "HPP Khusus Owner"}
            </span>
          </div>
          <p className="text-[11px] text-ink-secondary">
            {beginner ? "Isi nama, harga jual dan biaya per unit. Gunakan tombol tambah stok jika barang sudah ada." : "Kelola katalog universal (Ritel, Grosir, F&B BOM, Jasa) dengan kategori warna & kalkulasi HPP otomatis"}
          </p>
          {beginner && <Term name="HPP" />}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
              strokeWidth={1.75}
            />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Cari produk atau SKU" placeholder="Cari produk atau SKU..."
              className="h-9 w-48 rounded-full border border-white/90 bg-white/85 pl-9 pr-3 text-xs text-ink-primary focus:border-accent-violet focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setCatModalOpen(true);
            }}
            className="flex h-9 items-center gap-1.5 rounded-full border border-pastel-lavender bg-white px-3 text-xs font-bold text-accent-violet hover:bg-pastel-lilac/40"
          >
            <Tag className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Kategori ({availableCategories.length})</span>
          </button>
          {!beginner && <>
          <button
            type="button"
            disabled={filtered.length === 0}
            onClick={() => handlePrintBarcodeLabels(filtered)}
            className="flex h-9 items-center gap-1.5 rounded-full border border-pastel-lilac bg-white px-3 text-xs font-semibold text-ink-secondary hover:border-pastel-lavender hover:text-accent-violet disabled:opacity-45"
          >
            <Printer className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Cetak Label</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadCsvTemplate}
            className="flex h-9 items-center gap-1.5 rounded-full border border-pastel-lilac bg-white px-3 text-xs font-semibold text-ink-secondary hover:border-pastel-lavender hover:text-accent-violet"
          >
            <Download className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Template CSV</span>
          </button>
          <label className="flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-pastel-lavender bg-pastel-lilac/50 px-3 text-xs font-bold text-accent-violet hover:bg-pastel-lilac">
            <Upload className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>{busy ? "Mengimpor..." : "Import CSV"}</span>
            <input
              type="file"
              accept=".csv,text/csv"
              disabled={busy}
              onChange={(e) => void handleImportCsv(e)}
              className="hidden"
            />
          </label>
          </>}
          <button
            disabled={!demoMode && productsQuery.isPending}
            onClick={startCreateProduct}
            className="cta-pastel-gradient flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-bold shadow-bento"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={2} />
            <span>Tambah Produk</span>
          </button>
          <label className="ml-auto flex cursor-pointer items-center gap-1.5 rounded-full border border-pastel-lilac bg-white/80 px-3 py-1.5 text-[11px] font-semibold text-ink-secondary">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#7C5CBF]"
            />
            <span>Tampilkan Arsip</span>
          </label>
        </div>
      </div>

      {feedback && (
        <div className="flex items-center justify-between rounded-2xl border border-semantic-up/30 bg-semantic-upBg px-4 py-3 text-xs font-semibold text-semantic-up">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={2} />
            {feedback}
          </span>
          <button onClick={() => setFeedback(null)} className="underline">
            Tutup
          </button>
        </div>
      )}

      {errorMsg && !editing && (
        <div className="flex items-center justify-between rounded-2xl border border-semantic-down/30 bg-semantic-downBg px-4 py-3 text-xs font-semibold text-semantic-down">
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={2} />
            {errorMsg}
          </span>
          <button onClick={() => setErrorMsg(null)} className="underline">
            Tutup
          </button>
        </div>
      )}

      {/* Type Filter Pills */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: "all" as const, label: "Semua Tipe" },
          { id: "single" as const, label: "Produk Tunggal / Grosir" },
          { id: "variant" as const, label: beginner ? "Varian" : "Varian & F&B BOM" },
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
        <div className="max-h-[calc(100vh-280px)] overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 z-10 border-b border-pastel-lilac bg-pastel-lilac/90 backdrop-blur-sm text-[11px] font-bold uppercase tracking-wider text-ink-secondary">
              <tr>
                <th className="px-5 py-3.5">Produk &amp; SKU</th>
                <th className="px-4 py-3.5">Tipe &amp; Fitur</th>
                <th className="px-4 py-3.5 text-right">Harga Jual</th>
                <th className="px-4 py-3.5 text-right">{beginner ? "Biaya per unit" : "HPP (Terisolasi)"}</th>
                <th className="px-4 py-3.5 text-right">{beginner ? "Margin kotor" : "Margin (GPM)"}</th>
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
                      <td className="px-3.5 py-3">
                        <div className="flex items-center gap-3">
                          {p.imageUrl ? (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={
                                /^https?:\/\//i.test(p.imageUrl)
                                  ? p.imageUrl
                                  : lumaposApi.getUploadUrl(p.imageUrl)
                              }
                              alt={p.name}
                              className="h-10 w-10 shrink-0 rounded-xl border border-pastel-lilac object-cover"
                            />
                          ) : (
                            <span
                              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-accent-violet"
                              style={{ backgroundColor: `${p.categoryColor || "#F4E7F8"}99` }}
                            >
                              <Package className="h-4 w-4" strokeWidth={1.75} />
                            </span>
                          )}
                          <div>
                            <p className="font-bold text-ink-primary">{p.name}</p>
                            <p className="mt-0.5 flex items-center gap-1.5 font-mono text-[11px] text-ink-muted">
                              <span>{p.sku}</span>
                              <span>•</span>
                              <span className="inline-flex items-center gap-1">
                                <span
                                  className="inline-block h-2 w-2 rounded-full border border-ink-primary/15"
                                  style={{ backgroundColor: p.categoryColor || "#C8A8E9" }}
                                />
                                {p.category}
                              </span>
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap gap-1">
                          <span className="rounded-full bg-pastel-periwinkle/35 px-2 py-0.5 text-[10px] font-semibold capitalize text-accent-periwinkle">
                            {p.productType}
                          </span>
                          {(p.variants?.length ?? 0) > 0 && (
                            <span className="rounded-full bg-pastel-lilac px-2 py-0.5 text-[10px] font-semibold text-accent-violet">
                              {p.variants?.length} Varian
                            </span>
                          )}
                          {p.uomConversions.length > 0 && (
                            <span className="rounded-full bg-pastel-lilac/80 px-2 py-0.5 text-[10px] font-semibold text-accent-violet">
                              UoM ({p.uomConversions.length})
                            </span>
                          )}
                          {p.hasBom && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-pastel-lilac px-2 py-0.5 text-[10px] font-semibold text-accent-violet">
                              <ChefHat className="h-3 w-3" strokeWidth={1.75} />
                              BOM ({p.bomItems.length})
                            </span>
                          )}
                          {p.priceTiers.length > 0 && (
                            <span className="rounded-full bg-pastel-rose/70 px-2 py-0.5 text-[10px] font-semibold text-semantic-warn">
                              Grosir ({p.priceTiers.length})
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right font-bold text-ink-primary tabular-nums">
                        {formatIDR(p.sellPrice)}
                        <p className="text-[10px] font-normal text-ink-muted">
                          Ojol: {formatIDR(p.ojolPrice > 0 ? p.ojolPrice : p.sellPrice)}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right font-semibold text-ink-secondary tabular-nums">
                        {formatIDR(hpp)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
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
                      <td className="whitespace-nowrap px-3 py-3 text-right font-semibold text-ink-primary tabular-nums">
                        {p.productType === "service" ? "Non-Stok" : p.stockQty}
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          {(demoMode || me?.role === "owner") && p.productType !== "service" && p.isActive !== false && (
                            <button
                              type="button"
                              onClick={() => {
                                setErrorMsg(null);
                                setRestockId(demoMode ? "" : crypto.randomUUID());
                                setStockSource("");
                                setRestockTarget(p);
                                setRestockQty(10);
                                setRestockCost(0);
                                setRestockOutletId("");
                                setRestockVariantId(p.variants?.length === 1 ? p.variants[0].id ?? "" : "");
                              }}
                              title="Tambah stok masuk cepat (Quick Restock)" aria-label={`Tambah stok ${p.name}`}
                              className="inline-flex h-8 items-center gap-1 rounded-control border border-semantic-up/30 bg-semantic-upBg px-2 text-[11px] font-bold text-semantic-up hover:brightness-95"
                            >
                              <Plus className="h-3 w-3" strokeWidth={2.2} />
                              <span>Stok</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handlePrintBarcodeLabels([p])}
                            title="Cetak label barcode & harga rak"
                            className="inline-flex h-8 items-center gap-1 rounded-control border border-pastel-lilac bg-white px-2 text-xs font-semibold text-ink-secondary transition hover:border-pastel-lavender hover:text-accent-violet"
                          >
                            <Printer className="h-3.5 w-3.5" strokeWidth={1.75} />
                          </button>
                          <button
                            onClick={() => {
                              setErrorMsg(null);
                              setEditing(JSON.parse(JSON.stringify(p)));
                              setEditorTab(p.hasBom ? "bom" : "basic");
                            }}
                            className="inline-flex h-8 items-center gap-1 rounded-control border border-pastel-lilac bg-white px-2.5 text-xs font-semibold text-accent-violet transition hover:border-pastel-lavender hover:bg-pastel-lilac/40"
                          >
                            <Edit3 className="h-3.5 w-3.5" strokeWidth={1.75} />
                            <span>Edit</span>
                          </button>
                          {(demoMode || me?.role === "owner") && (
                            <RecordAction kind="product" id={p.id} name={p.name} restore={p.isActive === false}
                              simulate={() => setDemoProducts(prev => prev.map(item =>
                                item.id === p.id ? { ...item, isActive: p.isActive === false } : item))} />
                      )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </motion.div>

      {/* Modal Quick Restock (Stok Masuk Cepat) */}
      <AnimatePresence>
        {restockTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
          >
            <motion.form
              onSubmit={(e) => void handleQuickRestockSubmit(e)}
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell max-h-[90dvh] w-full max-w-sm space-y-3.5 overflow-y-auto p-6"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-ink-primary">Stok Masuk Cepat</h3>
                  <p className="text-[11px] text-ink-secondary">
                    {restockTarget.name}
                    {demoMode ? ` · Stok ${restockTarget.stockQty}` :
                      targetOutlet && (!restockTarget.variants?.length || restockVariantId)
                        ? ` · Stok ${Number(targetBalance?.qty_on_hand ?? 0)}` : ""}
                  </p>
                </div>
                <button aria-label="Tutup penambahan stok"
                  type="button"
                  onClick={() => {
                    setRestockTarget(null);
                    setErrorMsg(null);
                  }}
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>
              {errorMsg && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-control border border-semantic-down/30 bg-semantic-downBg px-3 py-2 text-xs font-medium text-semantic-down"
                >
                  <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>{errorMsg}</span>
                </div>
              )}
              {!demoMode && (
                <label className="block text-xs font-semibold text-ink-primary">
                  Sumber barang
                  <select required value={stockSource} onChange={e => setStockSource(e.target.value)}
                    className="mt-1 h-11 w-full rounded-control border border-pastel-lilac bg-white px-3 text-sm">
                    <option value="">Pilih sumber barang</option>
                    <option value="capital">Setoran barang dari pemilik</option>
                    <option value="surplus">Kelebihan stok fisik (pendapatan lain)</option>
                  </select>
                  <span className="mt-1 block font-normal text-ink-secondary">
                    Jika membeli dari pemasok, gunakan menu Pembelian agar kas atau utang ikut tercatat.
                  </span>
                </label>
              )}
              {!demoMode && restockOutlets.length === 1 && (
                <p className="text-xs font-semibold text-ink-primary">Cabang tujuan · {restockOutlets[0].name}</p>
              )}
              {!demoMode && restockOutlets.length !== 1 && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                    Cabang Tujuan Stok Masuk
                  </label>
                  <select
                    required
                    value={targetOutlet}
                    onChange={(e) => setRestockOutletId(e.target.value)}
                    className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-semibold text-ink-primary focus:border-accent-violet focus:outline-none"
                  >
                    <option value="">-- Pilih Cabang --</option>
                    {restockOutlets.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {(restockTarget.variants?.length ?? 0) > 0 && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                    Pilih Varian Produk
                  </label>
                  <select
                    required
                    value={restockVariantId}
                    onChange={(e) => setRestockVariantId(e.target.value)}
                    className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-semibold text-ink-primary focus:border-accent-violet focus:outline-none"
                  >
                    <option value="">-- Pilih Varian --</option>
                    {(restockTarget.variants ?? []).map((v) => (
                      <option key={v.id ?? v.sku} value={v.id ?? ""}>
                        {v.variantName} ({v.sku})
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                  Jumlah Tambah Stok
                </label>
                <NumericInput
                  allowDecimal
                  value={restockQty}
                  onChange={setRestockQty}
                  placeholder="Contoh: 24"
                  className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-sm font-bold tabular-nums"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                  Biaya per unit (Rp, opsional)
                </label>
                <NumericInput
                  value={restockCost}
                  onChange={setRestockCost}
                  placeholder="Kosongkan untuk memakai HPP tersimpan"
                  className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-sm font-bold tabular-nums"
                />
                {!demoMode && restockCost === 0 && (
                  <p className="mt-1 text-xs text-ink-secondary tabular-nums">
                    {Number(targetBalance?.avg_cost) > 0
                      ? `HPP tersimpan ${formatIDR(Number(targetBalance?.avg_cost))} per unit.`
                      : "Biaya nol hanya menambah jumlah barang, tanpa jurnal nilai."}
                  </p>
                )}
              </div>
              <button
                type="submit"
                disabled={busy || restockQty <= 0 || (!demoMode && (!targetOutlet || !stockSource))}
                className="cta-pastel-gradient h-10 w-full rounded-control text-xs font-bold disabled:opacity-55"
              >
                {busy ? "Menyimpan..." : `Tambah +${restockQty} ke Stok`}
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal Kelola Kategori Manual & Warna Pastel */}
      <AnimatePresence>
        {catModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
          >
            <motion.div
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell w-full max-w-md space-y-4 p-5"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-ink-primary">Kelola Kategori &amp; Warna</h3>
                  <p className="text-[11px] text-ink-secondary">
                    Tambahkan kategori di sini agar muncul di dropdown saat tambah produk
                  </p>
                </div>
                <button aria-label="Tutup pengaturan kategori"
                  type="button"
                  onClick={() => {
                    setCatModalOpen(false);
                    setErrorMsg(null);
                  }}
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>
              {errorMsg && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-control border border-semantic-down/30 bg-semantic-downBg px-3 py-2 text-xs font-medium text-semantic-down"
                >
                  <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>{errorMsg}</span>
                </div>
              )}

              <form onSubmit={(e) => void handleSaveCategory(e)} className="space-y-3">
                <input
                  required
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  placeholder="Nama kategori baru (misal: Kopi, Snack, Paket)"
                  className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-semibold text-ink-primary focus:border-accent-violet focus:outline-none"
                />
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-ink-secondary">
                    Warna Kartu Kasir:
                  </span>
                  <div className="flex items-center gap-1.5">
                    {PASTEL_SWATCHES.map((sw) => {
                      const active = newCatColor === sw.hex;
                      return (
                        <button
                          key={sw.hex}
                          type="button"
                          title={sw.label}
                          onClick={() => setNewCatColor(sw.hex)}
                          className={`h-6 w-6 rounded-full border-2 transition ${
                            active
                              ? "scale-110 border-accent-violet ring-2 ring-accent-violet/30"
                              : "border-white shadow-sm"
                          }`}
                          style={{ backgroundColor: sw.hex }}
                        />
                      );
                    })}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-ink-secondary">
                    Tujuan KDS Dapur:
                  </span>
                  <select
                    value={newCatStation}
                    onChange={(e) =>
                      setNewCatStation(e.target.value as "kitchen" | "bar" | "none")
                    }
                    className="h-8 rounded-control border border-pastel-lilac bg-white px-2.5 text-[11px] font-semibold text-ink-primary focus:border-accent-violet focus:outline-none"
                  >
                    <option value="kitchen">Dapur (Masuk KDS Dapur)</option>
                    <option value="bar">Bar (Masuk KDS Bar)</option>
                    <option value="none">Non-Dapur / Barang Mati (Lewati KDS)</option>
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="cta-pastel-gradient h-9 w-full rounded-control text-xs font-bold disabled:opacity-60"
                >
                  Simpan Kategori
                </button>
              </form>

              <div className="max-h-52 space-y-1.5 overflow-y-auto border-t border-pastel-lilac pt-3">
                {availableCategories.length === 0 ? (
                  <p className="py-4 text-center text-xs text-ink-muted">
                    Belum ada kategori tersimpan.
                  </p>
                ) : (
                  availableCategories.map((cat) => (
                    <div
                      key={cat.id}
                      className="flex items-center justify-between rounded-xl border border-pastel-lilac bg-white/90 px-3 py-2"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setNewCatName(cat.name);
                          setNewCatColor(cat.color);
                          setNewCatStation(cat.kitchenStation);
                        }}
                        className="flex items-center gap-2 text-xs font-semibold text-ink-primary"
                        title="Klik untuk ubah warna & stasiun KDS kategori"
                      >
                        <span
                          className="h-3.5 w-3.5 rounded-full border border-ink-primary/15"
                          style={{ backgroundColor: cat.color }}
                        />
                        <span>{cat.name}</span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold ${
                            cat.kitchenStation === "none"
                              ? "bg-pastel-rose/60 text-ink-secondary"
                              : cat.kitchenStation === "bar"
                              ? "bg-pastel-periwinkle/35 text-accent-periwinkle"
                              : "bg-pastel-lilac text-accent-violet"
                          }`}
                        >
                          {cat.kitchenStation === "none"
                            ? "Non-Dapur"
                            : cat.kitchenStation === "bar"
                            ? "Bar"
                            : "Dapur"}
                        </span>
                      </button>
                      {(demoMode || me?.role === "owner") && (
                        <RecordAction kind="category" id={cat.id} name={cat.name}
                          simulate={() => setDemoCategories(prev => prev.filter(c => c.id !== cat.id))} />
                      )}
                    </div>
                  ))
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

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
                    {beginner ? "Biaya per unit" : "HPP Otomatis"}:{" "}
                    <strong className="text-ink-primary tabular-nums">{formatIDR(editingHpp)}</strong>{" "}
                    • Margin:{" "}
                    <strong className="text-semantic-up tabular-nums">{editingMarginPct}%</strong>
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Tutup editor produk"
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
                  { id: "variants" as const, label: `Varian (${editing.variants?.length ?? 0})`, icon: Package },
                  { id: "bom" as const, label: beginner ? "Bahan & biaya" : "Resep BOM & HPP", icon: ChefHat },
                  { id: "tiers" as const, label: "Harga Grosir", icon: Tag },
                  { id: "uom" as const, label: `Multi-Satuan (${editing.uomConversions.length})`, icon: Scale },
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
                    {/* Foto Produk */}
                    <div className="flex items-center justify-between gap-3 rounded-2xl border border-pastel-lilac bg-white/80 p-3.5 sm:col-span-2">
                      <div className="flex items-center gap-3">
                        {editing.imageUrl ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={
                              /^https?:\/\//i.test(editing.imageUrl)
                                ? editing.imageUrl
                                : lumaposApi.getUploadUrl(editing.imageUrl)
                            }
                            alt="Foto produk"
                            className="h-14 w-14 rounded-xl border border-pastel-lilac object-cover"
                          />
                        ) : (
                          <span
                            className="flex h-14 w-14 items-center justify-center rounded-xl text-accent-violet"
                            style={{ backgroundColor: `${editing.categoryColor || "#F4E7F8"}99` }}
                          >
                            <ImagePlus className="h-6 w-6" strokeWidth={1.6} />
                          </span>
                        )}
                        <div>
                          <p className="text-xs font-bold text-ink-primary">Foto Produk (Opsional)</p>
                          <p className="text-[11px] text-ink-secondary">
                            Otomatis dikompresi ringan agar katalog kasir tetap cepat
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {editing.imageUrl && (
                          <button
                            type="button"
                            onClick={() => setEditing({ ...editing, imageUrl: "" })}
                            className="rounded-full px-2.5 py-1 text-[11px] font-semibold text-semantic-down hover:bg-semantic-downBg"
                          >
                            Hapus
                          </button>
                        )}
                        <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-pastel-lavender bg-white px-3.5 text-xs font-bold text-accent-violet hover:bg-pastel-lilac/40">
                          <Upload className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>{uploadingPhoto ? "Mengunggah..." : "Upload Foto"}</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            disabled={uploadingPhoto}
                            onChange={handleUploadProductPhoto}
                            className="hidden"
                          />
                        </label>
                      </div>
                    </div>

                    <div className="sm:col-span-2">
                      <label htmlFor="product-name" className="mb-1 block text-xs font-semibold text-ink-secondary">
                        Nama Produk / Layanan
                      </label>
                      <input id="product-name"
                        required
                        value={editing.name}
                        onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                        placeholder={editing.productType === "service" ? "Contoh: Potong rambut" : "Contoh: Kopi Susu Gula Aren"}
                        className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3.5 text-sm font-semibold text-ink-primary focus:border-accent-violet focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="product-sku" className="mb-1 block text-xs font-semibold text-ink-secondary">{beginner ? "Kode produk (SKU)" : "SKU"}</label>
                      <input id="product-sku"
                        required
                        value={editing.sku}
                        onChange={(e) => setEditing({ ...editing, sku: e.target.value })}
                        className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3.5 font-mono text-xs text-ink-primary focus:border-accent-violet focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="product-barcode" className="mb-1 block text-xs font-semibold text-ink-secondary">
                        Barcode (Opsional)
                      </label>
                      <input id="product-barcode"
                        value={editing.barcode}
                        onChange={(e) => setEditing({ ...editing, barcode: e.target.value })}
                        className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3.5 font-mono text-xs text-ink-primary focus:border-accent-violet focus:outline-none"
                      />
                    </div>

                    {/* Kategori Dropdown + Tambah Cepat */}
                    <div>
                      <div className="mb-1 flex items-center justify-between">
                        <label htmlFor="product-category" className="text-xs font-semibold text-ink-secondary">
                          Kategori Produk
                        </label>
                        <button
                          type="button"
                          onClick={() => setCatModalOpen(true)}
                          className="text-[11px] font-bold text-accent-violet hover:underline"
                        >
                          + Kelola Kategori
                        </button>
                      </div>
                      <select id="product-category"
                        value={editing.category}
                        onChange={(e) => {
                          const chosen = availableCategories.find((c) => c.name === e.target.value);
                          setEditing({
                            ...editing,
                            category: e.target.value,
                            categoryColor: chosen?.color ?? editing.categoryColor ?? "#C8A8E9",
                          });
                        }}
                        className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-semibold text-ink-primary focus:border-accent-violet focus:outline-none"
                      >
                        {!availableCategories.some(
                          (c) => c.name.toLowerCase() === (editing.category || "").toLowerCase()
                        ) && (
                          <option value={editing.category || "Umum"}>
                            {editing.category || "Umum"}
                          </option>
                        )}
                        {availableCategories.map((cat) => (
                          <option key={cat.id} value={cat.name}>
                            {cat.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="product-productType" className="mb-1 block text-xs font-semibold text-ink-secondary">
                        Tipe Produk
                      </label>
                      <select id="product-productType"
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
                        <option value="raw_material">Bahan Baku (BOM)</option>
                        <option value="semi_finished">Barang Setengah Jadi</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="product-sellPrice" className="mb-1 block text-xs font-semibold text-ink-secondary">
                        Harga Jual Normal (Rp)
                      </label>
                      <NumericInput id="product-sellPrice"
                        value={editing.sellPrice}
                        onChange={(v) => setEditing({ ...editing, sellPrice: v })}
                        placeholder="Contoh: 25000"
                        className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3.5 text-sm font-bold text-ink-primary tabular-nums focus:border-accent-violet focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="product-ojolPrice" className="mb-1 block text-xs font-semibold text-ink-secondary">
                        Harga Channel Ojol (Kosongkan jika sama)
                      </label>
                      <NumericInput id="product-ojolPrice"
                        value={editing.ojolPrice}
                        onChange={(v) => setEditing({ ...editing, ojolPrice: v })}
                        placeholder="Contoh: 30000"
                        className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3.5 text-sm font-bold text-ink-primary tabular-nums focus:border-accent-violet focus:outline-none"
                      />
                    </div>
                    {!editing.hasBom && !(beginner && editing.productType === "service") && (
                      <div>
                        <label htmlFor="product-directHpp" className="mb-1 block text-xs font-semibold text-ink-secondary">
                          {beginner ? "Biaya satu barang (Rp)" : "HPP Langsung / Modal (Rp)"}
                        </label>
                        <NumericInput id="product-directHpp"
                          value={editing.directHpp}
                          onChange={(v) => setEditing({ ...editing, directHpp: v })}
                          placeholder="Contoh: 12000"
                          className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3.5 text-sm font-bold text-ink-primary tabular-nums focus:border-accent-violet focus:outline-none"
                        />
                      </div>
                    )}
                    {editing.isNew && editing.productType !== "service" && (
                      <div>
                        <label htmlFor="product-stockQty" className="mb-1 block text-xs font-semibold text-ink-secondary">
                          Saldo Stok Awal{editing.variants?.length ? " per Varian" : ""}
                        </label>
                        <NumericInput id="product-stockQty"
                          allowDecimal
                          value={editing.stockQty}
                          onChange={(v) => setEditing({ ...editing, stockQty: v })}
                          placeholder="Contoh: 50"
                          className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3.5 text-sm font-bold text-ink-primary tabular-nums focus:border-accent-violet focus:outline-none"
                        />
                        {!demoMode && (
                          <p className="mt-1 text-xs text-ink-secondary">
                            {editing.stockQty > 0 && !editing.directHpp
                              ? "Biaya nol hanya menambah jumlah barang, tanpa jurnal nilai. "
                              : "Nilai stok awal dicatat sebagai modal barang sesuai HPP. "}
                            {initialTargets.length > 1 ? "Jumlah berlaku di setiap cabang" : "Tujuan stok"}
                            {" · "}{initialTargets.map(o => o.name).join(", ") || "Pilih cabang aktif"}
                          </p>
                        )}
                      </div>
                    )}
                    {businessOutlets.length > 0 && (
                      <div className="sm:col-span-2 rounded-tile border border-pastel-lavender/60 bg-white/80 p-3">
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <label className="text-xs font-bold text-ink-primary">
                            Ketersediaan Cabang
                          </label>
                          <span className="text-[11px] font-medium text-ink-secondary">
                            {editing.allowedOutletIds === null
                              ? "Pilih cabang atau Semua Cabang"
                              : editing.allowedOutletIds?.length
                                ? `Khusus ${editing.allowedOutletIds.length} cabang terpilih`
                                : "Tampil di semua cabang"}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            aria-pressed={editing.allowedOutletIds?.length === 0}
                            onClick={() => setEditing({ ...editing, allowedOutletIds: [] })}
                            className={`rounded-full px-3 py-1.5 text-[11px] font-semibold transition ${
                              editing.allowedOutletIds?.length === 0
                                ? "bg-accent-violet text-white shadow-sm"
                                : "border border-pastel-lavender/70 bg-white text-ink-secondary hover:bg-pastel-lilac/40"
                            }`}
                          >
                            Semua Cabang
                          </button>
                          {businessOutlets.map((o) => {
                            const selected = (editing.allowedOutletIds ?? []).includes(o.id);
                            return (
                              <button
                                key={o.id}
                                type="button"
                                onClick={() => {
                                  const current = editing.allowedOutletIds ?? [];
                                  const next = selected
                                    ? current.filter((id) => id !== o.id)
                                    : [...current, o.id];
                                  setEditing({ ...editing, allowedOutletIds: next.length ? next : null });
                                }}
                                aria-pressed={selected}
                                className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-semibold transition ${
                                  selected
                                    ? "bg-accent-violet text-white shadow-sm"
                                    : "border border-pastel-lavender/70 bg-white text-ink-secondary hover:bg-pastel-lilac/40"
                                }`}
                              >
                                {selected && <Check aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={1.75} />}
                                {o.name}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {editorTab === "variants" && (
                  <div className="space-y-3">
                    <p className="text-xs text-ink-secondary">
                      Tambahkan variasi ukuran, rasa, atau warna (misal: Reguler, Large, Hot/Ice). Kasir akan diminta memilih varian saat produk diklik.
                    </p>
                    {(editing.variants ?? []).map((v, idx) => (
                      <div key={v.id ?? idx} className="grid grid-cols-12 items-end gap-2 rounded-xl border border-pastel-lilac bg-white p-3">
                        <div className="col-span-3">
                          <label className="text-[10px] font-semibold text-ink-muted">Nama Varian</label>
                          <input
                            value={v.variantName}
                            placeholder="Large / Pedas"
                            onChange={(e) => {
                              const next = [...(editing.variants ?? [])];
                              next[idx] = { ...v, variantName: e.target.value };
                              setEditing({ ...editing, variants: next });
                            }}
                            className="mt-1 h-9 w-full rounded-lg border border-pastel-lilac px-2.5 text-xs font-medium"
                          />
                        </div>
                        <div className="col-span-3">
                          <label className="text-[10px] font-semibold text-ink-muted">SKU Varian</label>
                          <input
                            value={v.sku}
                            placeholder={`${editing.sku}-V${idx + 1}`}
                            onChange={(e) => {
                              const next = [...(editing.variants ?? [])];
                              next[idx] = { ...v, sku: e.target.value };
                              setEditing({ ...editing, variants: next });
                            }}
                            className="mt-1 h-9 w-full rounded-lg border border-pastel-lilac px-2.5 font-mono text-xs"
                          />
                        </div>
                        <div className="col-span-3">
                          <label className="text-[10px] font-semibold text-ink-muted">Harga Jual (Rp)</label>
                          <NumericInput
                            value={v.sellPrice}
                            onChange={(val) => {
                              const next = [...(editing.variants ?? [])];
                              next[idx] = { ...v, sellPrice: val };
                              setEditing({ ...editing, variants: next });
                            }}
                            className="mt-1 h-9 w-full rounded-lg border border-pastel-lilac px-2.5 text-xs font-bold tabular-nums"
                          />
                        </div>
                        <div className="col-span-2">
                          <label className="text-[10px] font-semibold text-ink-muted">Ojol (Ops)</label>
                          <NumericInput
                            value={v.ojolPrice ?? 0}
                            placeholder="Sama"
                            onChange={(val) => {
                              const next = [...(editing.variants ?? [])];
                              next[idx] = { ...v, ojolPrice: val > 0 ? val : undefined };
                              setEditing({ ...editing, variants: next });
                            }}
                            className="mt-1 h-9 w-full rounded-lg border border-pastel-lilac px-2 text-xs font-bold tabular-nums"
                          />
                        </div>
                        <div className="col-span-1 flex justify-end">
                          <button aria-label={`Hapus varian nomor ${idx + 1}`}
                            type="button"
                            onClick={() =>
                              setEditing({
                                ...editing,
                                variants: (editing.variants ?? []).filter((_, i) => i !== idx),
                              })
                            }
                            className="flex h-10 w-10 items-center justify-center rounded-lg text-ink-muted hover:bg-semantic-downBg hover:text-semantic-down"
                          >
                            <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                          </button>
                        </div>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        const cur = editing.variants ?? [];
                        setEditing({
                          ...editing,
                          productType: "variant",
                          variants: [
                            ...cur,
                            {
                              sku: `${editing.sku}-V${cur.length + 1}`,
                              variantName: "",
                              sellPrice: editing.sellPrice || 0,
                            },
                          ],
                        });
                      }}
                      className="inline-flex items-center gap-1.5 rounded-control border border-dashed border-pastel-lavender bg-pastel-lilac/35 px-3.5 py-2 text-xs font-semibold text-accent-violet"
                    >
                      <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                      <span>Tambah Varian Produk</span>
                    </button>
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
                                type="number"
                                step="0.05"
                                min={0.05}
                                max={1}
                                value={b.yieldFactor}
                                onChange={(e) => {
                                  const next = [...editing.bomItems];
                                  next[idx] = {
                                    ...b,
                                    yieldFactor: Math.min(1, Math.max(0.05, Number(e.target.value) || 1)),
                                  };
                                  setEditing({ ...editing, bomItems: next });
                                }}
                                className="col-span-2 h-9 rounded-lg border border-pastel-lilac px-2 text-center tabular-nums"
                                title="Yield Factor (0.05 - 1.0)"
                              />
                              <input
                                type="number"
                                readOnly={!demoMode}
                                value={b.unitCost}
                                onChange={(e) => {
                                  if (!demoMode) return;
                                  const next = [...editing.bomItems];
                                  next[idx] = { ...b, unitCost: Number(e.target.value) };
                                  setEditing({ ...editing, bomItems: next });
                                }}
                                className={`col-span-3 h-9 rounded-lg border border-pastel-lilac px-2 text-right tabular-nums ${
                                  !demoMode ? "bg-pastel-lilac/25 text-ink-secondary" : ""
                                }`}
                                title={demoMode ? "HPP per Satuan" : "HPP diambil otomatis dari stok bahan baku"}
                              />
                              <button aria-label={`Hapus bahan dari resep nomor ${idx + 1}`}
                                type="button"
                                onClick={() =>
                                  setEditing({
                                    ...editing,
                                    bomItems: editing.bomItems.filter((x) => x.id !== b.id),
                                  })
                                }
                                className="col-span-1 flex h-10 items-center justify-center text-ink-muted hover:text-semantic-down"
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
                      <div key={idx} className="flex items-end gap-3 rounded-xl border border-pastel-lilac bg-white p-3">
                        <div className="flex-1">
                          <label className="text-[10px] font-semibold text-ink-muted">Minimal Qty</label>
                          <NumericInput
                            allowDecimal
                            value={tier.minQty}
                            onChange={(val) => {
                              const next = [...editing.priceTiers];
                              next[idx] = { ...tier, minQty: val };
                              setEditing({ ...editing, priceTiers: next });
                            }}
                            className="mt-1 h-9 w-full rounded-lg border border-pastel-lilac px-3 text-xs font-bold tabular-nums"
                          />
                        </div>
                        <div className="flex-1">
                          <label className="text-[10px] font-semibold text-ink-muted">Harga Satuan Grosir (Rp)</label>
                          <NumericInput
                            value={tier.tierPrice}
                            onChange={(val) => {
                              const next = [...editing.priceTiers];
                              next[idx] = { ...tier, tierPrice: val };
                              setEditing({ ...editing, priceTiers: next });
                            }}
                            className="mt-1 h-9 w-full rounded-lg border border-pastel-lilac px-3 text-xs font-bold tabular-nums"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setEditing({
                              ...editing,
                              priceTiers: editing.priceTiers.filter((_, i) => i !== idx),
                            })
                          }
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-ink-muted hover:bg-semantic-downBg hover:text-semantic-down"
                          aria-label="Hapus tingkat grosir"
                        >
                          <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                        </button>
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
                      <div key={idx} className="grid grid-cols-12 items-end gap-2 rounded-xl border border-pastel-lilac bg-white p-3">
                        <div className="col-span-4">
                          <label className="text-[10px] font-semibold text-ink-muted">Nama Satuan</label>
                          <input
                            value={u.unitName}
                            placeholder="Karton / Box"
                            onChange={(e) => {
                              const next = [...editing.uomConversions];
                              next[idx] = { ...u, unitId: undefined, unitName: e.target.value };
                              setEditing({ ...editing, uomConversions: next });
                            }}
                            className="mt-1 h-9 w-full rounded-lg border border-pastel-lilac px-2.5 text-xs font-medium"
                          />
                        </div>
                        <div className="col-span-3">
                          <label className="text-[10px] font-semibold text-ink-muted">Isi Base Unit</label>
                          <NumericInput
                            allowDecimal
                            value={u.factor}
                            onChange={(val) => {
                              const next = [...editing.uomConversions];
                              next[idx] = { ...u, factor: val };
                              setEditing({ ...editing, uomConversions: next });
                            }}
                            className="mt-1 h-9 w-full rounded-lg border border-pastel-lilac px-2.5 text-xs font-bold tabular-nums"
                          />
                        </div>
                        <div className="col-span-4">
                          <label className="text-[10px] font-semibold text-ink-muted">Harga Jual (0 = Otomatis)</label>
                          <NumericInput
                            value={u.sellPrice}
                            placeholder="Otomatis"
                            onChange={(val) => {
                              const next = [...editing.uomConversions];
                              next[idx] = { ...u, sellPrice: val };
                              setEditing({ ...editing, uomConversions: next });
                            }}
                            className="mt-1 h-9 w-full rounded-lg border border-pastel-lilac px-2.5 text-xs font-bold tabular-nums"
                          />
                        </div>
                        <div className="col-span-1 flex justify-end">
                          <button aria-label={`Hapus konversi satuan nomor ${idx + 1}`}
                            type="button"
                            onClick={() =>
                              setEditing({
                                ...editing,
                                uomConversions: editing.uomConversions.filter((_, i) => i !== idx),
                              })
                            }
                            className="flex h-10 w-10 items-center justify-center rounded-lg text-ink-muted hover:bg-semantic-downBg hover:text-semantic-down"
                          >
                            <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                          </button>
                        </div>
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
                  disabled={busy || editing.allowedOutletIds === null}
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
