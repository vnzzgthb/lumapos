import { canSelectOutlet, productScope, writeOutlet } from "@/lib/api/outletScope";
import Decimal from "decimal.js";
import { NextResponse } from "next/server";
import type { PoolClient } from "pg";
import { withUserDbContext } from "@/lib/db/pool";
import {
  isUuid,
  parseDecimal,
  pgErrorResponse,
  readJson,
  requireRole,
  strField,
} from "@/lib/api/routeHelpers";

const GET_ROLES = ["owner", "co_owner_finance", "outlet_manager", "warehouse_staff"] as const;
const WRITE_ROLES = ["owner", "outlet_manager"] as const;
const PRODUCT_TYPES = [
  "single",
  "variant",
  "bundle",
  "service",
  "raw_material",
  "semi_finished",
] as const;

type ProductType = (typeof PRODUCT_TYPES)[number];

const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const PASTEL_CATEGORY_COLORS = new Set([
  "#F4E7F8",
  "#F2DDDC",
  "#F6BCBA",
  "#E3AADD",
  "#C8A8E9",
  "#C3C7F4",
]);

async function resolveCategoryId(
  client: PoolClient,
  businessId: string,
  categoryId: unknown,
  categoryName: unknown,
  categoryColor?: unknown
): Promise<string | null> {
  const validColor =
    typeof categoryColor === "string" && PASTEL_CATEGORY_COLORS.has(categoryColor.toUpperCase())
      ? categoryColor.toUpperCase()
      : null;

  if (isUuid(categoryId)) {
    const active = await client.query("SELECT 1 FROM public.categories WHERE id=$1 AND business_id=$2 AND is_active FOR SHARE", [categoryId,businessId]);
    if (!active.rowCount) throw { code: "P0001", message: "Kategori sudah diarsipkan atau tidak tersedia." };
    if (validColor) {
      await client.query(
        "UPDATE public.categories SET color_token = $1 WHERE id = $2 AND business_id = $3",
        [validColor, categoryId, businessId]
      );
    }
    return categoryId;
  }
  const name = strField(categoryName, 80);
  if (!name) return null;
  const found = await client.query<{ id: string; is_active: boolean }>(
    "SELECT id, is_active FROM public.categories WHERE business_id = $1 AND LOWER(name) = LOWER($2) LIMIT 1 FOR SHARE",
    [businessId, name]
  );
  if (found.rows[0]?.is_active === false) throw { code: "P0001", message: "Pulihkan kategori dari arsip terlebih dahulu." };
  if (found.rows[0]) {
    if (validColor) {
      await client.query(
        "UPDATE public.categories SET color_token = $1 WHERE id = $2 AND business_id = $3",
        [validColor, found.rows[0].id, businessId]
      );
    }
    return found.rows[0].id;
  }
  const created = await client.query<{ id: string }>(
    "INSERT INTO public.categories (business_id, name, color_token) VALUES ($1, $2, COALESCE($3, '#C8A8E9')) RETURNING id",
    [businessId, name, validColor]
  );
  return created.rows[0].id;
}

async function resolveUnitId(
  client: PoolClient,
  businessId: string,
  unitId: unknown,
  unitName: unknown
): Promise<string | null> {
  const label = strField(unitName, 40);
  if (isUuid(unitId) && !label) return unitId;
  if (!label) return null;

  if (isUuid(unitId)) {
    const existing = await client.query<{ id: string; name: string; short_name: string }>(
      "SELECT id, name, short_name FROM public.units WHERE id = $1 AND business_id = $2",
      [unitId, businessId]
    );
    const row = existing.rows[0];
    if (
      row &&
      (row.name.toLowerCase() === label.toLowerCase() ||
        row.short_name.toLowerCase() === label.toLowerCase())
    ) {
      return row.id;
    }
  }

  const byName = await client.query<{ id: string }>(
    "SELECT id FROM public.units WHERE business_id = $1 AND (LOWER(name) = LOWER($2) OR LOWER(short_name) = LOWER($2)) LIMIT 1",
    [businessId, label]
  );
  if (byName.rows[0]) return byName.rows[0].id;

  const baseSlug =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 16) || "unit";
  let short = baseSlug;
  for (let i = 1; i <= 5; i += 1) {
    const taken = await client.query<{ id: string }>(
      "SELECT id FROM public.units WHERE business_id = $1 AND short_name = $2 LIMIT 1",
      [businessId, short]
    );
    if (!taken.rows[0]) break;
    short = `${baseSlug.slice(0, 13)}-${i + 1}`;
  }

  const upserted = await client.query<{ id: string }>(
    `INSERT INTO public.units (business_id, name, short_name)
     VALUES ($1, $2, $3)
     ON CONFLICT (business_id, short_name) DO UPDATE SET name = EXCLUDED.name
     RETURNING id`,
    [businessId, label, short]
  );
  return upserted.rows[0]?.id ?? null;
}

// Same transaction as the balance. A receipt covering a deficit only leaves
// the positive remainder available for a future FIFO sale.
async function recordStockIn(
  client: PoolClient,
  entry: {
    businessId: string; outletId: string; productId: string; variantId: string | null;
    source?: "capital" | "surplus"; requestId?: string;
    kind: "initial" | "adjustment_in"; qty: Decimal; after: Decimal; cost: Decimal; notes: string;
  }
) {
  const { businessId, outletId, productId, variantId, kind, qty, after, cost, notes } = entry;
  await client.query(
    `WITH layer AS (
       INSERT INTO public.inventory_batches
         (business_id, outlet_id, product_id, variant_id, batch_no, initial_qty, remaining_qty, unit_cost)
       SELECT b.id, $2::uuid, $3::uuid, $4::uuid, $9::text || '-' || gen_random_uuid()::text,
              $5::numeric, LEAST($5::numeric, GREATEST(0, $6::numeric)), $7::numeric
       FROM public.businesses b WHERE b.id=$1::uuid AND b.costing_method='fifo'
       RETURNING id
     )
     INSERT INTO public.stock_movements
       (business_id, outlet_id, product_id, variant_id, batch_id, movement_type,
        qty_change, qty_after, unit_cost, reference_type, notes, created_by, receipt_source, reference_id)
     VALUES ($1, $2, $3, $4, (SELECT id FROM layer), $8::public.stock_movement_type,
             $5, $6, $7, $9, $10, public.current_app_user_id(), $11, $12::uuid)`,
    [businessId, outletId, productId, variantId, qty.toFixed(4), after.toFixed(4), cost.toFixed(4),
      kind, kind === "initial" ? "initial_stock" : "quick_restock", notes, entry.source ?? "capital", entry.requestId ?? null]
  );
}

async function syncDirectHpp(
  client: PoolClient,
  businessId: string,
  productId: string,
  body: Record<string, unknown>,
  options: {
    isUpdate?: boolean;
    trackInventory?: boolean;
    variantIds?: string[];
  } = {}
) {
  if (options.trackInventory === false) return;
  const hasHpp = body.directHpp !== undefined && body.directHpp !== null && body.directHpp !== "";
  if (options.isUpdate && !hasHpp && !body.outletOverrides && !body.variants) return;
  const avgCost = hasHpp ? parseDecimal(body.directHpp, { maxDecimals: 4 }) : null;
  const hasQty = !options.isUpdate && body.stockQty != null && body.stockQty !== "";
  const initQty = hasQty ? parseDecimal(body.stockQty, { maxDecimals: 4 }) : new Decimal(0);
  if (!initQty || (hasHpp && !avgCost)) {
    throw { code: "P0001", message: "Stok awal dan HPP harus nonnegatif dengan maksimal 4 desimal." };
  }

  // CREATE tanpa stok awal dan tanpa HPP: tidak ada yang perlu di-seed.
  if (!options.isUpdate && !avgCost && initQty.lte(0)) return;
  const safeCost = avgCost ?? new Decimal(0);

  // Use the stored product scope, including for partial edits with no overrides.
  const explicitOutletId = isUuid(body.outletId) ? body.outletId : null;
  const outRes = await client.query<{ id: string }>(
    `SELECT o.id FROM public.outlets o JOIN public.products p ON p.business_id=o.business_id
     WHERE o.business_id=$1 AND p.id=$2 AND o.is_active AND ($3::uuid IS NULL OR o.id=$3)
       AND public.product_at_outlet(p.outlet_overrides,o.id) ORDER BY o.id`,
    [businessId, productId, explicitOutletId]
  );
  const outletIds = outRes.rows.map((r) => r.id);
  if (!outletIds.length) throw { code: "P0001", message: "Tidak ada cabang aktif untuk stok produk." };

  const targetVariants: (string | null)[] =
    options.variantIds && options.variantIds.length > 0 ? options.variantIds : [null];

  for (const outletId of outletIds) {
    for (const variantId of targetVariants) {
      const bal = await client.query<{ id: string; qty_on_hand: string; avg_cost: string }>(
        `SELECT id, qty_on_hand, avg_cost FROM public.inventory_balances
         WHERE business_id = $1 AND outlet_id = $2 AND product_id = $3
           AND COALESCE(variant_id, $4::uuid) = COALESCE($5::uuid, $4::uuid) FOR UPDATE`,
        [businessId, outletId, productId, NIL_UUID, variantId]
      );
      if (bal.rows[0]) {
        // Existing inventory carries its own cost. Re-importing a SKU is not a receipt.
        if (!new Decimal(bal.rows[0].qty_on_hand).isZero()) {
          if (options.isUpdate && avgCost && !avgCost.eq(bal.rows[0].avg_cost)) {
            throw { code: "P0001", message: "HPP stok yang masih ada mengikuti transaksi persediaan." };
          }
          continue;
        }
        if (avgCost) {
          await client.query("UPDATE public.inventory_balances SET avg_cost = $1 WHERE id = $2", [
            safeCost.toFixed(4),
            bal.rows[0].id,
          ]);
        }
      } else {
        const qtyForInsert = options.isUpdate ? new Decimal(0) : initQty;
        await client.query(
          `INSERT INTO public.inventory_balances
             (business_id, outlet_id, product_id, variant_id, qty_on_hand, avg_cost, last_purchase_cost)
           VALUES ($1, $2, $3, $4, $5, $6, $6)`,
          [
            businessId,
            outletId,
            productId,
            variantId,
            qtyForInsert.toFixed(4),
            safeCost.toFixed(4),
          ]
        );
        if (qtyForInsert.gt(0)) {
          await recordStockIn(client, {
            businessId, outletId, productId, variantId, kind: "initial",
            qty: qtyForInsert, after: qtyForInsert, cost: safeCost, notes: "Saldo stok awal",
          });
        }
      }
    }
  }
}

async function syncProductRelations(
  client: PoolClient,
  businessId: string,
  productId: string,
  body: Record<string, unknown>
): Promise<{ error: string | null; activeVariantIds: string[] }> {
  const activeVariantIds: string[] = [];

  if (Array.isArray(body.variants)) {
    const keptIds: string[] = [];
    const seenSkus = new Set<string>();
    for (const raw of body.variants) {
      if (!raw || typeof raw !== "object") {
        return { error: "Format varian tidak valid.", activeVariantIds };
      }
      const v = raw as Record<string, unknown>;
      const sku = strField(v.sku, 80);
      const variantName = strField(v.variantName, 120);
      const sellPrice = parseDecimal(v.sellPrice ?? 0);
      const ojolPrice =
        v.ojolPrice !== undefined && v.ojolPrice !== null && v.ojolPrice !== ""
          ? parseDecimal(v.ojolPrice)
          : null;
      if (!sku || !variantName || !sellPrice || (v.ojolPrice && !ojolPrice)) {
        return {
          error: "Data varian wajib berisi sku, variantName, dan sellPrice valid.",
          activeVariantIds,
        };
      }

      if (seenSkus.has(sku)) return { error: "SKU tiap varian harus berbeda.", activeVariantIds };
      seenSkus.add(sku);
      const skuConflict = await client.query<{ id: string; product_id: string }>(
        "SELECT id, product_id FROM public.product_variants WHERE business_id = $1 AND sku = $2 LIMIT 1",
        [businessId, sku]
      );
      if (skuConflict.rows[0] && skuConflict.rows[0].product_id !== productId) {
        return {
          error: `SKU varian "${sku}" sudah digunakan oleh produk lain. Gunakan SKU yang unik.`,
          activeVariantIds,
        };
      }

      const targetVariantId = isUuid(v.id)
        ? v.id
        : skuConflict.rows[0]?.product_id === productId
        ? skuConflict.rows[0].id
        : null;

      if (targetVariantId) {
        const upd = await client.query<{ id: string }>(
          `UPDATE public.product_variants
           SET sku = $1, barcode = $2, variant_name = $3, attributes = $4::jsonb,
               sell_price = $5, ojol_price = $6, is_active = $7
           WHERE id = $8 AND business_id = $9 AND product_id = $10
           RETURNING id`,
          [
            sku,
            strField(v.barcode, 80) || null,
            variantName,
            JSON.stringify(v.attributes && typeof v.attributes === "object" ? v.attributes : {}),
            sellPrice.toFixed(2),
            ojolPrice ? ojolPrice.toFixed(2) : null,
            v.isActive !== false,
            targetVariantId,
            businessId,
            productId,
          ]
        );
        if (!upd.rowCount) return { error: "Varian tidak ditemukan pada produk ini.", activeVariantIds };
        keptIds.push(upd.rows[0].id);
        if (v.isActive !== false) activeVariantIds.push(upd.rows[0].id);
      } else {
        const ins = await client.query<{ id: string }>(
          `INSERT INTO public.product_variants
             (business_id, product_id, sku, barcode, variant_name, attributes, sell_price, ojol_price, is_active)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9)
           RETURNING id`,
          [
            businessId,
            productId,
            sku,
            strField(v.barcode, 80) || null,
            variantName,
            JSON.stringify(v.attributes && typeof v.attributes === "object" ? v.attributes : {}),
            sellPrice.toFixed(2),
            ojolPrice ? ojolPrice.toFixed(2) : null,
            v.isActive !== false,
          ]
        );
        if (ins.rows[0]) {
          keptIds.push(ins.rows[0].id);
          if (v.isActive !== false) activeVariantIds.push(ins.rows[0].id);
        }
      }
    }

    const removedRes = await client.query<{ id: string }>(
      `SELECT id FROM public.product_variants
       WHERE business_id = $1 AND product_id = $2
         AND ($3::uuid[] IS NULL OR cardinality($3::uuid[]) = 0 OR NOT (id = ANY($3::uuid[])))`,
      [businessId, productId, keptIds]
    );
    for (const rem of removedRes.rows) {
      const refCheck = await client.query<{ used: boolean }>(
        `SELECT (
           EXISTS (SELECT 1 FROM public.order_items WHERE variant_id = $1)
           OR EXISTS (SELECT 1 FROM public.po_items WHERE variant_id = $1)
           OR EXISTS (SELECT 1 FROM public.stock_movements WHERE variant_id = $1)
           OR EXISTS (SELECT 1 FROM public.inventory_balances WHERE variant_id = $1 AND qty_on_hand <> 0)
         ) AS used`,
        [rem.id]
      );
      if (refCheck.rows[0]?.used) {
        await client.query(
          "UPDATE public.product_variants SET is_active = FALSE WHERE id = $1 AND business_id = $2",
          [rem.id, businessId]
        );
      } else {
        await client.query(
          "DELETE FROM public.inventory_balances WHERE variant_id = $1 AND business_id = $2",
          [rem.id, businessId]
        );
        await client.query(
          "DELETE FROM public.product_variants WHERE id = $1 AND business_id = $2",
          [rem.id, businessId]
        );
      }
    }
  } else {
    const existingVars = await client.query<{ id: string }>(
      "SELECT id FROM public.product_variants WHERE business_id = $1 AND product_id = $2 AND is_active = TRUE",
      [businessId, productId]
    );
    for (const row of existingVars.rows) activeVariantIds.push(row.id);
  }

  if (Array.isArray(body.recipesBom)) {
    await client.query(
      "DELETE FROM public.recipes_bom WHERE business_id = $1 AND parent_product_id = $2",
      [businessId, productId]
    );
    for (const raw of body.recipesBom) {
      if (!raw || typeof raw !== "object") {
        return { error: "Format recipesBom tidak valid.", activeVariantIds };
      }
      const r = raw as Record<string, unknown>;
      const qtyRequired = parseDecimal(r.qtyRequired, { maxDecimals: 4, allowZero: false });
      const yieldFactor = parseDecimal(r.yieldFactor ?? 1, {
        maxDecimals: 4,
        max: new Decimal(1),
        allowZero: false,
      });
      if (!isUuid(r.componentProductId) || !qtyRequired || !yieldFactor) {
        return {
          error: "Item recipesBom wajib berisi componentProductId, qtyRequired > 0, yieldFactor (0..1].",
          activeVariantIds,
        };
      }
      await client.query(
        `INSERT INTO public.recipes_bom
           (business_id, parent_product_id, parent_variant_id, component_product_id, component_variant_id, qty_required, yield_factor, is_packaging)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          businessId,
          productId,
          isUuid(r.parentVariantId) ? r.parentVariantId : null,
          r.componentProductId,
          isUuid(r.componentVariantId) ? r.componentVariantId : null,
          qtyRequired.toFixed(4),
          yieldFactor.toFixed(4),
          r.isPackaging === true,
        ]
      );
    }
    await client.query(
      "UPDATE public.products SET has_bom_recipe = $1 WHERE id = $2 AND business_id = $3",
      [body.recipesBom.length > 0, productId, businessId]
    );
  }

  if (Array.isArray(body.priceTiers)) {
    await client.query(
      "DELETE FROM public.product_price_tiers WHERE business_id = $1 AND product_id = $2",
      [businessId, productId]
    );
    for (const raw of body.priceTiers) {
      if (!raw || typeof raw !== "object") {
        return { error: "Format priceTiers tidak valid.", activeVariantIds };
      }
      const t = raw as Record<string, unknown>;
      const minQty = parseDecimal(t.minQty, { maxDecimals: 4, allowZero: false });
      const maxQty =
        t.maxQty !== undefined && t.maxQty !== null && t.maxQty !== ""
          ? parseDecimal(t.maxQty, { maxDecimals: 4, allowZero: false })
          : null;
      const tierPrice = parseDecimal(t.tierPrice);
      if (!minQty || !tierPrice || (t.maxQty && !maxQty) || (maxQty && maxQty.lt(minQty))) {
        return { error: "Item priceTiers tidak valid.", activeVariantIds };
      }
      await client.query(
        `INSERT INTO public.product_price_tiers
           (business_id, product_id, variant_id, min_qty, max_qty, tier_price)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          businessId,
          productId,
          isUuid(t.variantId) ? t.variantId : null,
          minQty.toFixed(4),
          maxQty ? maxQty.toFixed(4) : null,
          tierPrice.toFixed(2),
        ]
      );
    }
  }

  if (Array.isArray(body.uomConversions)) {
    await client.query(
      "DELETE FROM public.product_uom_conversions WHERE business_id = $1 AND product_id = $2",
      [businessId, productId]
    );
    for (const raw of body.uomConversions) {
      if (!raw || typeof raw !== "object") {
        return { error: "Format uomConversions tidak valid.", activeVariantIds };
      }
      const u = raw as Record<string, unknown>;
      const conversionFactor = parseDecimal(u.conversionFactor, { maxDecimals: 4, allowZero: false });
      const parsedSellPrice =
        u.sellPrice !== undefined && u.sellPrice !== null && u.sellPrice !== ""
          ? parseDecimal(u.sellPrice)
          : null;
      const sellPrice = parsedSellPrice && parsedSellPrice.gt(0) ? parsedSellPrice : null;
      const resolvedUnitId = await resolveUnitId(client, businessId, u.unitId, u.unitName);
      if (!resolvedUnitId || !conversionFactor || (u.sellPrice && !parsedSellPrice)) {
        return {
          error: "Item uomConversions wajib berisi unitId/unitName dan conversionFactor > 0.",
          activeVariantIds,
        };
      }
      await client.query(
        `INSERT INTO public.product_uom_conversions
           (business_id, product_id, unit_id, conversion_factor, barcode, sell_price, is_default_purchase, is_default_sale)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          businessId,
          productId,
          resolvedUnitId,
          conversionFactor.toFixed(4),
          strField(u.barcode, 80) || null,
          sellPrice ? sellPrice.toFixed(2) : null,
          u.isDefaultPurchase === true,
          u.isDefaultSale === true,
        ]
      );
    }
  }

  return { error: null, activeVariantIds };
}

export async function GET(request: Request) {
  const auth = await requireRole(GET_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;
  const outletId = new URL(request.url).searchParams.get("outletId");
  const filterOutletId = canSelectOutlet(session)
    ? (isUuid(outletId) ? outletId : null)
    : session.outletId;

  try {
    const data = await withUserDbContext(session.userId, async (client) => {
      const [outlets, products, categories, units] = await Promise.all([
        client.query(
          "SELECT id, name, enabled_modes FROM public.outlets WHERE business_id=$1 AND is_active ORDER BY created_at,id",
          [session.businessId]
        ),
        client.query(
          `SELECT
             p.id, p.category_id, c.name AS category_name, p.base_unit_id, u.short_name AS base_unit_short,
             p.sku, p.barcode, p.name, p.description, p.image_url, p.product_type,
             p.sell_price, p.ojol_price, p.track_inventory, p.has_bom_recipe,
             p.is_sellable, p.is_favorite, p.outlet_overrides, p.is_active,
             p.created_at, p.updated_at,
             COALESCE((
               SELECT jsonb_agg(jsonb_build_object(
                 'id', pv.id, 'sku', pv.sku, 'barcode', pv.barcode,
                 'variant_name', pv.variant_name, 'attributes', pv.attributes,
                 'sell_price', pv.sell_price, 'ojol_price', pv.ojol_price, 'is_active', pv.is_active
               ) ORDER BY pv.created_at ASC)
               FROM public.product_variants pv
               WHERE pv.business_id = p.business_id AND pv.product_id = p.id AND pv.is_active = TRUE
             ), '[]'::jsonb) AS variants,
             COALESCE((
               SELECT jsonb_agg(jsonb_build_object(
                 'id', ib.id, 'outlet_id', ib.outlet_id, 'variant_id', ib.variant_id,
                 'qty_on_hand', ib.qty_on_hand, 'reorder_point', ib.reorder_point,
                 'avg_cost', ib.avg_cost, 'stock_unit_cost', ib.stock_unit_cost, 'last_purchase_cost', ib.last_purchase_cost
               ))
               FROM public.inventory_valued ib
               WHERE ib.business_id = p.business_id AND ib.product_id = p.id
                 AND ($2::uuid IS NULL OR ib.outlet_id = $2::uuid)
             ), '[]'::jsonb) AS inventory_balances,
             COALESCE((
               SELECT jsonb_agg(jsonb_build_object(
                 'id', rb.id, 'parent_variant_id', rb.parent_variant_id,
                 'component_product_id', rb.component_product_id,
                 'component_variant_id', rb.component_variant_id,
                 'component_name', cp.name,
                 'qty_required', rb.qty_required, 'yield_factor', rb.yield_factor,
                 'is_packaging', rb.is_packaging
               ))
               FROM public.recipes_bom rb
               JOIN public.products cp ON cp.id = rb.component_product_id
               WHERE rb.business_id = p.business_id AND rb.parent_product_id = p.id
             ), '[]'::jsonb) AS recipes_bom,
             COALESCE((
               SELECT jsonb_agg(jsonb_build_object(
                 'id', pt.id, 'variant_id', pt.variant_id,
                 'min_qty', pt.min_qty, 'max_qty', pt.max_qty, 'tier_price', pt.tier_price
               ) ORDER BY pt.min_qty ASC)
               FROM public.product_price_tiers pt
               WHERE pt.business_id = p.business_id AND pt.product_id = p.id
             ), '[]'::jsonb) AS price_tiers,
             COALESCE((
               SELECT jsonb_agg(jsonb_build_object(
                 'id', uc.id, 'unit_id', uc.unit_id, 'unit_name', u2.name, 'unit_short', u2.short_name,
                 'conversion_factor', uc.conversion_factor, 'barcode', uc.barcode,
                 'sell_price', uc.sell_price, 'is_default_purchase', uc.is_default_purchase,
                 'is_default_sale', uc.is_default_sale
               ))
               FROM public.product_uom_conversions uc
               JOIN public.units u2 ON u2.id = uc.unit_id
               WHERE uc.business_id = p.business_id AND uc.product_id = p.id
             ), '[]'::jsonb) AS uom_conversions
           FROM public.products p
           LEFT JOIN public.categories c ON c.id = p.category_id
           LEFT JOIN public.units u ON u.id = p.base_unit_id
           WHERE p.business_id = $1
             AND (
               $2::uuid IS NULL
               OR public.product_at_outlet(p.outlet_overrides, $2::uuid)
             )
           ORDER BY p.created_at DESC`,
          [session.businessId, filterOutletId]
        ),
        client.query(
          "SELECT id, parent_id, name, color_token, sort_order, kitchen_station, is_active FROM public.categories WHERE business_id = $1 AND is_active ORDER BY sort_order ASC, name ASC",
          [session.businessId]
        ),
        client.query(
          "SELECT id, name, short_name, allow_decimal FROM public.units WHERE business_id = $1 ORDER BY name ASC",
          [session.businessId]
        ),
      ]);

      return {
        outlets: outlets.rows,
        products: products.rows,
        categories: categories.rows,
        units: units.rows,
      };
    });

    return NextResponse.json({ data });
  } catch (err) {
    return pgErrorResponse(err, "GET /api/owner/products");
  }
}

export async function POST(request: Request) {
  const auth = await requireRole(WRITE_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;

  const body = await readJson(request, 5 * 1024 * 1024);
  if (!body) return NextResponse.json({ error: "Payload JSON tidak valid." }, { status: 400 });

  if (!canSelectOutlet(session) && ["bulk_import", "create_category", "delete_category"].includes(String(body.action))) {
    return NextResponse.json({ error: "Perubahan katalog bersama hanya untuk pemilik." }, { status: 403 });
  }
  // Kelola Kategori Manual (Tambah / Update Warna & Stasiun KDS / Hapus)
  if (body.action === "create_category") {
    const catName = strField(body.name, 80);
    const rawColor = typeof body.colorToken === "string" ? body.colorToken.toUpperCase() : "#C8A8E9";
    const colorToken = PASTEL_CATEGORY_COLORS.has(rawColor) ? rawColor : "#C8A8E9";
    const kitchenStation =
      body.kitchenStation === "bar" ||
      body.kitchenStation === "none" ||
      body.kitchenStation === "kitchen"
        ? body.kitchenStation
        : "kitchen";
    if (!catName) {
      return NextResponse.json({ error: "Nama kategori wajib diisi." }, { status: 400 });
    }
    try {
      const data = await withUserDbContext(session.userId, async (client) => {
        const found = await client.query<{ id: string; is_active: boolean }>(
          "SELECT id, is_active FROM public.categories WHERE business_id = $1 AND LOWER(name) = LOWER($2) LIMIT 1 FOR SHARE",
          [session.businessId, catName]
        );
        if (found.rows[0]?.is_active === false) throw { code: "P0001", message: "Pulihkan kategori dari arsip terlebih dahulu." };
        if (found.rows[0]) {
          const upd = await client.query(
            `UPDATE public.categories
             SET name = $1, color_token = $2, kitchen_station = $3, is_active = TRUE
             WHERE id = $4 AND business_id = $5
             RETURNING id, name, color_token, kitchen_station`,
            [catName, colorToken, kitchenStation, found.rows[0].id, session.businessId]
          );
          return upd.rows[0];
        }
        const ins = await client.query(
          `INSERT INTO public.categories (business_id, name, color_token, kitchen_station)
           VALUES ($1, $2, $3, $4)
           RETURNING id, name, color_token, kitchen_station`,
          [session.businessId, catName, colorToken, kitchenStation]
        );
        return ins.rows[0];
      });
      return NextResponse.json({ data }, { status: 201 });
    } catch (err) {
      return pgErrorResponse(err, "POST /api/owner/products create_category");
    }
  }

  if (body.action === "delete_category") {
    return NextResponse.json({ error: "Gunakan menu arsip kategori dan isi alasan penghapusan." }, { status: 409 });
  }

  if (body.action === "quick_restock") {
    if (session.role !== "owner") {
      return NextResponse.json({ error: "Tambah stok cepat memerlukan akses pemilik." }, { status: 403 });
    }
    const source = body.stockSource === undefined ? "capital" : body.stockSource;
    const requestId = body.requestId;
    if ((source !== "capital" && source !== "surplus") || (requestId !== undefined && !isUuid(requestId))) {
      return NextResponse.json({ error: "Sumber barang atau ID permintaan tidak valid." }, { status: 400 });
    }
    const qtyAdd = parseDecimal(body.qtyAdd, { maxDecimals: 4, allowZero: false });
    const unitCost =
      body.unitCost !== undefined && body.unitCost !== null && body.unitCost !== ""
        ? parseDecimal(body.unitCost, { maxDecimals: 4 })
        : null;
    const productId = body.productId;
    const variantId = isUuid(body.variantId) ? body.variantId : null;
    if (!isUuid(productId) || !qtyAdd || (body.variantId && !variantId) ||
        (body.unitCost != null && body.unitCost !== "" && !unitCost)) {
      return NextResponse.json(
        { error: "productId dan qtyAdd > 0 wajib diisi." },
        { status: 400 }
      );
    }
    try {
      const data = await withUserDbContext(session.userId, async (client) => {
        const outletId = await writeOutlet(client, session, body.outletId);
        const product = await client.query<{ product_type: string; track_inventory: boolean; has_variants: boolean; valid_variant: boolean }>(
          `SELECT p.product_type, p.track_inventory,
             EXISTS (SELECT FROM public.product_variants v WHERE v.product_id=p.id AND v.is_active) AS has_variants,
             EXISTS (SELECT FROM public.product_variants v WHERE v.product_id=p.id AND v.business_id=p.business_id
                     AND v.id=$4 AND v.is_active) AS valid_variant
           FROM public.products p WHERE p.id=$1 AND p.business_id=$2 AND p.is_active
             AND public.product_at_outlet(p.outlet_overrides,$3) FOR SHARE OF p`,
          [body.productId, session.businessId, outletId, variantId]
        );
        const prod = product.rows[0];
        if (!prod) throw { code: "P0001", message: "Produk tidak tersedia di cabang ini." };
        if (!prod.track_inventory || prod.product_type === "service") {
          throw { code: "P0001", message: "Produk non-stok tidak dapat ditambah stoknya." };
        }
        if (variantId ? !prod.valid_variant : prod.has_variants || prod.product_type === "variant") {
          throw { code: "P0001", message: "Pilih varian aktif milik produk ini." };
        }

        // Serialize retries before touching quantity, FIFO layers or the ledger.
        if (requestId) {
          await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
            [session.businessId + ":" + requestId.toLowerCase()]);
          const prior = await client.query(
            `SELECT m.outlet_id=$3 AND m.product_id=$4 AND m.variant_id IS NOT DISTINCT FROM $5::uuid
                    AND m.qty_change=$6 AND m.receipt_source=$7 AND m.created_by=public.current_app_user_id()
                    AND ($8::numeric IS NULL OR m.unit_cost=$8) AS matches, ib.qty_on_hand, ib.avg_cost
             FROM public.stock_movements m LEFT JOIN public.inventory_balances ib
               ON ib.business_id=m.business_id AND ib.outlet_id=m.outlet_id AND ib.product_id=m.product_id
              AND ib.variant_id IS NOT DISTINCT FROM m.variant_id
             WHERE m.business_id=$1 AND m.reference_type='quick_restock' AND m.reference_id=$2`,
            [session.businessId, requestId, outletId, productId, variantId, qtyAdd.toFixed(4), source, unitCost?.toFixed(4) ?? null]
          );
          if (prior.rowCount) {
            const row = prior.rows[0];
            if (!row.matches || row.qty_on_hand == null) {
              throw { code: "P0001", message: "ID sudah digunakan. Periksa kartu stok sebelum menambah lagi." };
            }
            return { qtyAfter: Number(row.qty_on_hand), avgCost: Number(row.avg_cost) };
          }
        }

        // The unique balance index also covers a NULL variant. A concurrent first
        // receipt waits here and then adds to the committed row in the same statement.
        const result = await client.query<{ qty_on_hand: string; avg_cost: string }>(
          `INSERT INTO public.inventory_balances AS bal
             (business_id, outlet_id, product_id, variant_id, qty_on_hand, avg_cost, last_purchase_cost)
           VALUES ($1, $2, $3, $4, $5::numeric, COALESCE($6::numeric,0), COALESCE($6::numeric,0))
           ON CONFLICT (outlet_id, product_id, COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::uuid))
           DO UPDATE SET
             qty_on_hand = bal.qty_on_hand + EXCLUDED.qty_on_hand,
             negative_stock_flag = bal.qty_on_hand + EXCLUDED.qty_on_hand < 0,
             avg_cost = CASE WHEN $6::numeric IS NULL THEN bal.avg_cost
               ELSE (GREATEST(bal.qty_on_hand,0) * bal.avg_cost + EXCLUDED.qty_on_hand * EXCLUDED.avg_cost)
                    / (GREATEST(bal.qty_on_hand,0) + EXCLUDED.qty_on_hand) END,
             last_purchase_cost = COALESCE($6::numeric,bal.last_purchase_cost),
             updated_at = NOW()
           WHERE bal.business_id=EXCLUDED.business_id
           RETURNING qty_on_hand, avg_cost`,
          [session.businessId, outletId, productId, variantId, qtyAdd.toFixed(4), unitCost?.toFixed(4) ?? null]
        );
        if (!result.rowCount) throw { code: "P0001", message: "Saldo stok tidak sesuai dengan usaha." };
        const qtyAfter = new Decimal(result.rows[0].qty_on_hand);
        const finalCost = new Decimal(result.rows[0].avg_cost);
        await recordStockIn(client, {
          businessId: session.businessId, outletId, productId, variantId, kind: "adjustment_in", source, requestId,
          qty: qtyAdd, after: qtyAfter, cost: unitCost ?? finalCost,
          notes: strField(body.notes, 200) || "Stok masuk cepat",
        });
        return { qtyAfter: qtyAfter.toNumber(), avgCost: finalCost.toNumber() };
      });
      return NextResponse.json({ data }, { status: 201 });
    } catch (err) {
      return pgErrorResponse(err, "POST /api/owner/products quick_restock");
    }
  }

  // Import Produk Massal (CSV/Excel hingga 500 baris dalam 1 transaksi)
  if (body.action === "bulk_import") {
    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (rawItems.length === 0 || rawItems.length > 500) {
      return NextResponse.json(
        { error: "Jumlah baris import wajib antara 1 hingga 500 produk." },
        { status: 400 }
      );
    }

    try {
      const data = await withUserDbContext(session.userId, async (client) => {
        const targetOutletId = await writeOutlet(client, session, body.outletId);
        let importedCount = 0;
        let skippedCount = 0;

        for (const raw of rawItems) {
          if (!raw || typeof raw !== "object") {
            skippedCount += 1;
            continue;
          }
          const item = raw as Record<string, unknown>;
          const sku = strField(item.sku, 80);
          const name = strField(item.name, 160);
          const pType = PRODUCT_TYPES.includes(item.productType as ProductType)
            ? (item.productType as ProductType)
            : "single";
          const sellPrice = parseDecimal(item.sellPrice ?? 0);
          if (!sku || !name || !sellPrice) {
            skippedCount += 1;
            continue;
          }

          const resolvedCatId = await resolveCategoryId(
            client,
            session.businessId,
            null,
            item.categoryName
          );
          const res = await client.query<{ id: string }>(
            `INSERT INTO public.products
               (business_id, category_id, sku, barcode, name, product_type, sell_price,
                track_inventory, has_bom_recipe, is_sellable, is_active)
             VALUES ($1, $2, $3, $4, $5, $6::public.product_type, $7, $8, FALSE, TRUE, TRUE)
             ON CONFLICT (business_id, sku) DO UPDATE
             SET category_id = COALESCE(EXCLUDED.category_id, public.products.category_id),
                 barcode = COALESCE(EXCLUDED.barcode, public.products.barcode),
                 name = EXCLUDED.name,
                 product_type = EXCLUDED.product_type,
                 sell_price = EXCLUDED.sell_price,
                 updated_at = NOW()
             WHERE public.product_at_outlet(public.products.outlet_overrides, $9::uuid)
             RETURNING id`,
            [
              session.businessId,
              resolvedCatId,
              sku,
              strField(item.barcode, 80) || null,
              name,
              pType,
              sellPrice.toFixed(2),
              pType !== "service",
              targetOutletId,
            ]
          );
          if (!res.rowCount) throw { code: "P0001", message: "SKU tidak tersedia di cabang impor." };
          await syncDirectHpp(
            client,
            session.businessId,
            res.rows[0].id,
            {
              directHpp: item.directHpp ?? 0,
              stockQty: item.stockQty ?? 0,
              outletId: targetOutletId,
            },
            { trackInventory: pType !== "service", isUpdate: false }
          );
          importedCount += 1;
        }
        return { importedCount, skippedCount };
      });
      return NextResponse.json({ data }, { status: 201 });
    } catch (err) {
      return pgErrorResponse(err, "POST /api/owner/products bulk_import");
    }
  }

  const sku = strField(body.sku, 80);
  const name = strField(body.name, 160);
  const productType = (body.productType ?? "single") as ProductType;
  const sellPrice = parseDecimal(body.sellPrice ?? 0);
  const ojolPrice =
    body.ojolPrice !== undefined && body.ojolPrice !== null && body.ojolPrice !== ""
      ? parseDecimal(body.ojolPrice)
      : null;

  if (!sku || !name) {
    return NextResponse.json({ error: "SKU dan nama produk wajib diisi." }, { status: 400 });
  }
  if (!PRODUCT_TYPES.includes(productType)) {
    return NextResponse.json({ error: "Tipe produk tidak valid." }, { status: 400 });
  }
  if (!sellPrice || (body.ojolPrice && !ojolPrice)) {
    return NextResponse.json({ error: "Harga jual tidak valid." }, { status: 400 });
  }

  try {
    const result = await withUserDbContext(session.userId, async (client) => {
      await productScope(client, session, body);
      const resolvedCategoryId = await resolveCategoryId(
        client,
        session.businessId,
        body.categoryId,
        body.categoryName,
        body.categoryColor
      );
      const rawImg = strField(body.imageUrl, 500) || null;
      if (rawImg && !rawImg.startsWith(`${session.businessId}/`) && !/^https?:\/\//i.test(rawImg)) {
        throw { code: "P0001", message: "Path foto produk tidak valid untuk bisnis ini." };
      }
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO public.products
           (business_id, category_id, base_unit_id, sku, barcode, name, description, image_url,
            product_type, sell_price, ojol_price, track_inventory, has_bom_recipe, is_sellable,
            is_favorite, outlet_overrides, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::public.product_type, $10, $11, $12, $13, $14, $15, $16::jsonb, $17)
         RETURNING id`,
        [
          session.businessId,
          resolvedCategoryId,
          isUuid(body.baseUnitId) ? body.baseUnitId : null,
          sku,
          strField(body.barcode, 80) || null,
          name,
          strField(body.description, 500) || null,
          strField(body.imageUrl, 500) || null,
          productType,
          sellPrice.toFixed(2),
          ojolPrice ? ojolPrice.toFixed(2) : null,
          body.trackInventory !== false,
          Array.isArray(body.recipesBom) ? body.recipesBom.length > 0 : body.hasBomRecipe === true,
          body.isSellable !== false,
          body.isFavorite === true,
          JSON.stringify(
            body.outletOverrides && typeof body.outletOverrides === "object"
              ? body.outletOverrides
              : {}
          ),
          body.isActive !== false,
        ]
      );
      const productId = inserted.rows[0].id;
      const trackInv = productType !== "service" && body.trackInventory !== false;
      const syncRes = await syncProductRelations(client, session.businessId, productId, body);
      if (syncRes.error) throw { code: "P0001", message: syncRes.error };
      if (productType === "variant" && !syncRes.activeVariantIds.length) {
        throw { code: "P0001", message: "Produk varian memerlukan minimal satu varian aktif." };
      }
      await syncDirectHpp(client, session.businessId, productId, body, {
        isUpdate: false,
        trackInventory: trackInv,
        variantIds: syncRes.activeVariantIds,
      });
      return { id: productId };
    });

    return NextResponse.json({ data: result }, { status: 201 });
  } catch (err) {
    return pgErrorResponse(err, "POST /api/owner/products");
  }
}

export async function PATCH(request: Request) {
  const auth = await requireRole(WRITE_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;

  const body = await readJson(request, 5 * 1024 * 1024);
  if (!body || !isUuid(body.id)) {
    return NextResponse.json({ error: "ID produk valid wajib dikirim." }, { status: 400 });
  }
  const productId = body.id;

  if (body.productType !== undefined && !PRODUCT_TYPES.includes(body.productType as ProductType)) {
    return NextResponse.json({ error: "Tipe produk tidak valid." }, { status: 400 });
  }
  const sellPrice = body.sellPrice !== undefined ? parseDecimal(body.sellPrice) : null;
  if (body.sellPrice !== undefined && !sellPrice) {
    return NextResponse.json({ error: "Harga jual tidak valid." }, { status: 400 });
  }
  const hasOjolInput = body.ojolPrice !== undefined;
  const ojolPrice =
    hasOjolInput && body.ojolPrice !== null && body.ojolPrice !== ""
      ? parseDecimal(body.ojolPrice)
      : null;
  if (hasOjolInput && body.ojolPrice !== null && body.ojolPrice !== "" && !ojolPrice) {
    return NextResponse.json({ error: "Harga ojol tidak valid." }, { status: 400 });
  }

  try {
    const updated = await withUserDbContext(session.userId, async (client) => {
      await productScope(client, session, body, productId);
      const sets: string[] = [];
      const params: unknown[] = [];
      const push = (col: string, val: unknown, cast = "") => {
        params.push(val);
        sets.push(`${col} = $${params.length}${cast}`);
      };

      if (body.categoryId !== undefined || body.categoryName !== undefined) {
        const resolvedCategoryId = await resolveCategoryId(
          client,
          session.businessId,
          body.categoryId,
          body.categoryName,
          body.categoryColor
        );
        push("category_id", resolvedCategoryId);
      }
      if (body.baseUnitId !== undefined) push("base_unit_id", isUuid(body.baseUnitId) ? body.baseUnitId : null);
      if (body.sku !== undefined) {
        const sku = strField(body.sku, 80);
        if (!sku) throw { code: "P0001", message: "SKU tidak boleh kosong." };
        push("sku", sku);
      }
      if (body.barcode !== undefined) push("barcode", strField(body.barcode, 80) || null);
      if (body.name !== undefined) {
        const name = strField(body.name, 160);
        if (!name) throw { code: "P0001", message: "Nama produk tidak boleh kosong." };
        push("name", name);
      }
      if (body.description !== undefined) push("description", strField(body.description, 500) || null);
      if (body.imageUrl !== undefined) {
        const rawImg = strField(body.imageUrl, 500) || null;
        if (rawImg && !rawImg.startsWith(`${session.businessId}/`) && !/^https?:\/\//i.test(rawImg)) {
          throw { code: "P0001", message: "Path foto produk tidak valid untuk bisnis ini." };
        }
        push("image_url", rawImg);
      }
      if (body.productType !== undefined) push("product_type", body.productType, "::public.product_type");
      if (sellPrice) push("sell_price", sellPrice.toFixed(2));
      if (hasOjolInput) push("ojol_price", ojolPrice ? ojolPrice.toFixed(2) : null);
      if (body.trackInventory !== undefined) push("track_inventory", Boolean(body.trackInventory));
      if (body.hasBomRecipe !== undefined) push("has_bom_recipe", Boolean(body.hasBomRecipe));
      if (body.isSellable !== undefined) push("is_sellable", Boolean(body.isSellable));
      if (body.isFavorite !== undefined) push("is_favorite", Boolean(body.isFavorite));
      if (body.isActive !== undefined) {
        const changed = await client.query("SELECT 1 FROM public.products WHERE id=$1 AND business_id=$2 AND is_active<>$3",
          [productId, session.businessId, Boolean(body.isActive)]);
        if (changed.rowCount) throw { code: "P0001", message: "Gunakan Hapus atau Pulihkan pada daftar produk." };
      }
      if (body.outletOverrides && typeof body.outletOverrides === "object") {
        push("outlet_overrides", JSON.stringify(body.outletOverrides), "::jsonb");
      }

      if (sets.length > 0) {
        params.push(productId, session.businessId);
        const res = await client.query(
          `UPDATE public.products SET ${sets.join(", ")} WHERE id = $${params.length - 1} AND business_id = $${params.length} RETURNING id`,
          params
        );
        if (res.rowCount === 0) return null;
      } else {
        const exists = await client.query(
          "SELECT id FROM public.products WHERE id = $1 AND business_id = $2",
          [productId, session.businessId]
        );
        if (exists.rowCount === 0) return null;
      }

      const syncRes = await syncProductRelations(client, session.businessId, productId, body);
      if (syncRes.error) throw { code: "P0001", message: syncRes.error };
      const prodMeta = await client.query<{ track_inventory: boolean; product_type: string }>(
        "SELECT track_inventory, product_type FROM public.products WHERE id = $1 AND business_id = $2",
        [productId, session.businessId]
      );
      if (prodMeta.rows[0]?.product_type === "variant" && !syncRes.activeVariantIds.length &&
          (body.variants !== undefined || body.productType !== undefined)) {
        throw { code: "P0001", message: "Produk varian memerlukan minimal satu varian aktif." };
      }
      const trackInv =
        Boolean(prodMeta.rows[0]?.track_inventory) && prodMeta.rows[0]?.product_type !== "service";
      await syncDirectHpp(client, session.businessId, productId, body, {
        isUpdate: true,
        trackInventory: trackInv,
        variantIds: syncRes.activeVariantIds,
      });
      return { id: productId };
    });

    if (!updated) {
      return NextResponse.json({ error: "Produk tidak ditemukan." }, { status: 404 });
    }
    return NextResponse.json({ data: updated });
  } catch (err) {
    return pgErrorResponse(err, "PATCH /api/owner/products");
  }
}
