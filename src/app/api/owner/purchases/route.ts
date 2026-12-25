import { writeOutlet } from "@/lib/api/outletScope";
import Decimal from "decimal.js";
import { NextResponse } from "next/server";
import { withUserDbContext } from "@/lib/db/pool";
import {
  docCode,
  isDateStr,
  isUuid, ownerPeriod,
  parseDecimal,
  pgErrorResponse,
  readJson,
  requireRole,
  strField,
} from "@/lib/api/routeHelpers";

const GET_ROLES = ["owner", "co_owner_finance", "outlet_manager", "warehouse_staff"] as const;
const WRITE_ROLES = ["owner", "co_owner_finance", "warehouse_staff"] as const;

export async function GET(request: Request) {
  const auth = await requireRole(GET_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;
  const { searchParams } = new URL(request.url);
  const period = ownerPeriod(searchParams);
  if (!period) return NextResponse.json({ error: "Rentang tanggal tidak valid." }, { status: 400 });
  const canSwitchOutlet = session.role === "owner" || session.role === "co_owner_finance";
  const outletId = searchParams.get("outletId");
  if (outletId && !isUuid(outletId)) {
    return NextResponse.json({ error: "Cabang tidak valid." }, { status: 400 });
  }
  const filterOutletId = canSwitchOutlet
    ? isUuid(outletId)
      ? outletId
      : null
    : isUuid(session.outletId)
    ? session.outletId
    : null;

  try {
    const data = await withUserDbContext(session.userId, async (client) => {
      const [suppliers, purchaseOrders] = await Promise.all([
        client.query(
          `SELECT id, name, contact_person, phone_wa, email, address, payment_terms_days, bank_account_info, is_active, created_at
           FROM public.suppliers
           WHERE business_id = $1 AND is_active
           ORDER BY name ASC`,
          [session.businessId]
        ),
        client.query(
          `SELECT po.*, s.name AS supplier_name, o.name AS outlet_name,
             COALESCE((
               SELECT jsonb_agg(jsonb_build_object(
                 'id', pi.id, 'product_id', pi.product_id, 'product_name', p.name,
                 'variant_id', pi.variant_id, 'unit_id', pi.unit_id,
                 'conversion_factor', pi.conversion_factor, 'qty_ordered', pi.qty_ordered,
                 'qty_received', pi.qty_received, 'unit_buy_price', pi.unit_buy_price,
                 'allocated_landed_cost', pi.allocated_landed_cost, 'subtotal', pi.subtotal,
                 'batch_no', pi.batch_no, 'expiry_date', pi.expiry_date
               ))
               FROM public.po_items pi
               JOIN public.products p ON p.id = pi.product_id
               WHERE pi.purchase_order_id = po.id
             ), '[]'::jsonb) AS items
           FROM public.purchase_orders po
           JOIN public.suppliers s ON s.id = po.supplier_id
           JOIN public.outlets o ON o.id = po.outlet_id
           WHERE po.business_id = $1 AND ($2::uuid IS NULL OR po.outlet_id = $2::uuid)
             AND ((po.created_at >= ($3::date::timestamp AT TIME ZONE 'Asia/Jakarta')
                   AND po.created_at < (($4::date+1)::timestamp AT TIME ZONE 'Asia/Jakarta'))
                  OR ($5::boolean AND po.status IN ('draft','ordered','partial')))
           ORDER BY po.created_at DESC, po.id DESC`,
          [session.businessId, filterOutletId, period.start, period.end, searchParams.get("view") !== "report"]
        ),
      ]);

      return { suppliers: suppliers.rows, purchaseOrders: purchaseOrders.rows };
    });

    return NextResponse.json({ data });
  } catch (err) {
    return pgErrorResponse(err, "GET /api/owner/purchases");
  }
}

export async function POST(request: Request) {
  const auth = await requireRole(WRITE_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;

  const body = await readJson(request);
  if (!body) return NextResponse.json({ error: "Payload JSON tidak valid." }, { status: 400 });

  try {
    if (body.action === "create_supplier") {
      const name = strField(body.name, 140);
      if (!name) return NextResponse.json({ error: "Nama supplier wajib diisi." }, { status: 400 });
      const terms = Number(body.paymentTermsDays ?? 0);
      if (!Number.isInteger(terms) || terms < 0 || terms > 365) {
        return NextResponse.json({ error: "Termin pembayaran harus 0-365 hari." }, { status: 400 });
      }

      const data = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query(
          `INSERT INTO public.suppliers
             (business_id, name, contact_person, phone_wa, email, address, payment_terms_days, bank_account_info)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING *`,
          [
            session.businessId,
            name,
            strField(body.contactPerson, 120) || null,
            strField(body.phoneWa, 40) || null,
            strField(body.email, 160) || null,
            strField(body.address, 300) || null,
            terms,
            strField(body.bankAccountInfo, 200) || null,
          ]
        );
        return res.rows[0];
      });
      return NextResponse.json({ data }, { status: 201 });
    }

    if (body.action === "create_po") {
      if (!isUuid(body.supplierId)) {
        return NextResponse.json({ error: "supplierId valid wajib diisi." }, { status: 400 });
      }
      if (!Array.isArray(body.items) || body.items.length === 0) {
        return NextResponse.json({ error: "Minimal 1 item PO wajib diisi." }, { status: 400 });
      }
      const paymentType = body.paymentType === "cash" ? "cash" : "credit";
      const landedCost = parseDecimal(body.landedCost ?? 0);
      if (!landedCost) return NextResponse.json({ error: "landedCost tidak valid." }, { status: 400 });

      const parsedItems: {
        productId: string;
        variantId: string | null;
        unitId: string | null;
        conversionFactor: Decimal;
        qtyOrdered: Decimal;
        unitBuyPrice: Decimal;
        subtotal: Decimal;
        batchNo: string | null;
        expiryDate: string | null;
      }[] = [];

      let subtotalSum = new Decimal(0);
      for (const raw of body.items) {
        if (!raw || typeof raw !== "object") {
          return NextResponse.json({ error: "Format item PO tidak valid." }, { status: 400 });
        }
        const i = raw as Record<string, unknown>;
        const qtyOrdered = parseDecimal(i.qtyOrdered, { maxDecimals: 4, allowZero: false });
        const unitBuyPrice = parseDecimal(i.unitBuyPrice, { maxDecimals: 4, allowZero: false });
        const conv = parseDecimal(i.conversionFactor ?? 1, { maxDecimals: 4, allowZero: false });
        if (!isUuid(i.productId) || !qtyOrdered || !unitBuyPrice || !conv) {
          return NextResponse.json(
            { error: "Data item PO tidak valid (qty, konversi, dan harga beli harus > 0)." },
            { status: 400 }
          );
        }
        const lineSub = qtyOrdered.mul(unitBuyPrice).toDecimalPlaces(2);
        subtotalSum = subtotalSum.plus(lineSub);
        parsedItems.push({
          productId: i.productId,
          variantId: isUuid(i.variantId) ? i.variantId : null,
          unitId: isUuid(i.unitId) ? i.unitId : null,
          conversionFactor: conv,
          qtyOrdered,
          unitBuyPrice,
          subtotal: lineSub,
          batchNo: strField(i.batchNo, 80) || null,
          expiryDate: isDateStr(i.expiryDate) ? i.expiryDate : null,
        });
      }

      const data = await withUserDbContext(session.userId, async (client) => {
        const outletId = await writeOutlet(client, session, body.outletId);
        const supCheck = await client.query<{ id: string }>(
          "SELECT id FROM public.suppliers WHERE id = $1 AND business_id = $2 AND is_active FOR SHARE",
          [body.supplierId, session.businessId]
        );
        if (!supCheck.rows[0]) {
          throw { code: "P0001", message: "Supplier tidak ditemukan pada bisnis ini." };
        }
        const prodIds = Array.from(new Set(parsedItems.map((it) => it.productId)));
        const validProds = await client.query<{ id: string; product_type: string; track_inventory: boolean; is_active: boolean }>(
          "SELECT id, product_type, track_inventory, is_active FROM public.products WHERE business_id = $1 AND id = ANY($2::uuid[]) AND public.product_at_outlet(outlet_overrides, $3::uuid)",
          [session.businessId, prodIds, outletId]
        );
        if (validProds.rows.length !== prodIds.length) {
          throw { code: "P0001", message: "Salah satu produk PO tidak tersedia di cabang tujuan." };
        }
        const invalidProd = validProds.rows.find(
          (p) => !p.is_active || !p.track_inventory || p.product_type === "service"
        );
        if (invalidProd) {
          throw {
            code: "P0001",
            message: "Produk arsip atau produk jasa (non-stok) tidak dapat dimasukkan ke Purchase Order.",
          };
        }
        const poNumber = strField(body.poNumber, 60) || docCode("PO");
        const total = subtotalSum.plus(landedCost);
        const poRes = await client.query<{ id: string }>(
          `INSERT INTO public.purchase_orders
             (business_id, outlet_id, supplier_id, po_number, status, expected_date, subtotal, landed_cost, total_amount, payment_type, due_date, notes, created_by)
           VALUES ($1, $2, $3, $4, 'ordered', $5, $6, $7, $8, $9, $10, $11, $12)
           RETURNING id`,
          [
            session.businessId,
            outletId,
            body.supplierId,
            poNumber,
            isDateStr(body.expectedDate) ? body.expectedDate : null,
            subtotalSum.toFixed(2),
            landedCost.toFixed(2),
            total.toFixed(2),
            paymentType,
            isDateStr(body.dueDate) ? body.dueDate : null,
            strField(body.notes, 300) || null,
            session.userId,
          ]
        );
        const poId = poRes.rows[0].id;

        for (const it of parsedItems) {
          await client.query(
            `INSERT INTO public.po_items
               (purchase_order_id, product_id, variant_id, unit_id, conversion_factor, qty_ordered, unit_buy_price, subtotal, batch_no, expiry_date)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [
              poId,
              it.productId,
              it.variantId,
              it.unitId,
              it.conversionFactor.toFixed(4),
              it.qtyOrdered.toFixed(4),
              it.unitBuyPrice.toFixed(4),
              it.subtotal.toFixed(2),
              it.batchNo,
              it.expiryDate,
            ]
          );
        }

        return { id: poId, poNumber, totalAmount: total.toFixed(2) };
      });
      return NextResponse.json({ data }, { status: 201 });
    }

    return NextResponse.json({ error: "Action tidak dikenali." }, { status: 400 });
  } catch (err) {
    return pgErrorResponse(err, "POST /api/owner/purchases");
  }
}
