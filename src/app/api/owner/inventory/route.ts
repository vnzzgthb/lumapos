import Decimal from "decimal.js";
import { NextResponse } from "next/server";
import { withUserDbContext } from "@/lib/db/pool";
import {
  docCode,
  isUuid, ownerPeriod,
  parseDecimal,
  pgErrorResponse,
  readJson,
  requireRole,
  strField,
} from "@/lib/api/routeHelpers";

const GET_ROLES = ["owner", "co_owner_finance", "outlet_manager", "warehouse_staff"] as const;
const FINANCE_ROLES = ["owner", "co_owner_finance"] as const;
const TRANSFER_STATUSES = ["draft", "in_transit", "received", "cancelled"] as const;
const NIL_UUID = "00000000-0000-0000-0000-000000000000";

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
      const [directory, balances, batches, transfers, opnames] = await Promise.all([
        client.query<{id: string; name: string}>("SELECT * FROM public.transfer_outlets($1)", [session.businessId]),
        client.query(
          `SELECT ib.*, p.sku, p.name AS product_name, pv.variant_name, o.name AS outlet_name,
                  COALESCE(u.short_name, 'pcs') AS unit_short
           FROM public.inventory_balances ib
           JOIN public.products p ON p.id = ib.product_id
           LEFT JOIN public.product_variants pv ON pv.id = ib.variant_id
           LEFT JOIN public.units u ON u.id = p.base_unit_id
           JOIN public.outlets o ON o.id = ib.outlet_id
           WHERE ib.business_id = $1
             AND p.is_active = TRUE
             AND p.track_inventory = TRUE
             AND p.product_type <> 'service'
             AND ($2::uuid IS NULL OR ib.outlet_id = $2::uuid)
           ORDER BY ib.qty_on_hand ASC, p.name ASC`,
          [session.businessId, filterOutletId]
        ),
        client.query(
          `SELECT b.*, p.sku, p.name AS product_name, o.name AS outlet_name
           FROM public.inventory_batches b
           JOIN public.products p ON p.id = b.product_id
           JOIN public.outlets o ON o.id = b.outlet_id
           WHERE b.business_id = $1 AND b.remaining_qty > 0
             AND ($2::uuid IS NULL OR b.outlet_id = $2::uuid)
           ORDER BY b.expiry_date ASC NULLS LAST, b.received_at ASC`,
          [session.businessId, filterOutletId]
        ),
        client.query(
          `SELECT st.*, o1.name AS from_outlet_name, o2.name AS to_outlet_name,
             COALESCE((
               SELECT jsonb_agg(jsonb_build_object(
                 'id', ti.id, 'product_id', ti.product_id, 'product_name', p.name,
                 'variant_id', ti.variant_id, 'variant_name', pv.variant_name, 'qty_sent', ti.qty_sent,
                 'qty_received', ti.qty_received, 'unit_cost', ti.unit_cost
               ))
               FROM public.stock_transfer_items ti
               JOIN public.products p ON p.id = ti.product_id
               LEFT JOIN public.product_variants pv ON pv.id = ti.variant_id
               WHERE ti.stock_transfer_id = st.id
             ), '[]'::jsonb) AS items
           FROM public.stock_transfers st
           LEFT JOIN public.transfer_outlets($1) o1 ON o1.id = st.from_outlet_id
           LEFT JOIN public.transfer_outlets($1) o2 ON o2.id = st.to_outlet_id
           WHERE st.business_id = $1
             AND ($2::uuid IS NULL OR st.from_outlet_id = $2::uuid OR st.to_outlet_id = $2::uuid)
             AND ((st.created_at >= ($3::date::timestamp AT TIME ZONE 'Asia/Jakarta')
                   AND st.created_at < (($4::date+1)::timestamp AT TIME ZONE 'Asia/Jakarta'))
                  OR st.status IN ('draft','in_transit'))
           ORDER BY st.created_at DESC, st.id DESC`,
          [session.businessId, filterOutletId, period.start, period.end]
        ),
        client.query(
          `SELECT so.*, o.name AS outlet_name,
             COALESCE((
               SELECT jsonb_agg(jsonb_build_object(
                 'id', oi.id, 'product_id', oi.product_id, 'product_name', p.name,
                 'variant_id', oi.variant_id, 'system_qty', oi.system_qty,
                 'counted_qty', oi.counted_qty, 'variance_qty', oi.variance_qty,
                 'unit_cost', oi.unit_cost, 'variance_value', oi.variance_value, 'reason', oi.reason
               ))
               FROM public.stock_opname_items oi
               JOIN public.products p ON p.id = oi.product_id
               WHERE oi.stock_opname_id = so.id
             ), '[]'::jsonb) AS items
           FROM public.stock_opnames so
           JOIN public.outlets o ON o.id = so.outlet_id
           WHERE so.business_id = $1 AND ($2::uuid IS NULL OR so.outlet_id = $2::uuid)
             AND ((so.created_at >= ($3::date::timestamp AT TIME ZONE 'Asia/Jakarta')
                   AND so.created_at < (($4::date+1)::timestamp AT TIME ZONE 'Asia/Jakarta'))
                  OR ($5::boolean AND so.status IN ('in_progress','pending_approval')))
           ORDER BY so.created_at DESC, so.id DESC`,
          [session.businessId, filterOutletId, period.start, period.end, searchParams.get("view") !== "report"]
        ),
      ]);

      return {
        sources: directory.rows.filter(o => canSwitchOutlet || o.id === session.outletId),
        destinations: directory.rows,
        balances: balances.rows,
        batches: batches.rows,
        transfers: transfers.rows,
        opnames: opnames.rows,
      };
    });

    return NextResponse.json({ data });
  } catch (err) {
    return pgErrorResponse(err, "GET /api/owner/inventory");
  }
}

export async function POST(request: Request) {
  const auth = await requireRole(GET_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;

  const body = await readJson(request);
  if (!body) return NextResponse.json({ error: "Payload JSON tidak valid." }, { status: 400 });

  const action = body.action;
  const canSwitchOutlet = session.role === "owner" || session.role === "co_owner_finance";

  try {
    if (action === "create_transfer") {
      if (!isUuid(body.fromOutletId) || !isUuid(body.toOutletId) || body.fromOutletId === body.toOutletId) {
        return NextResponse.json({ error: "Cabang asal dan tujuan harus berbeda dan valid." }, { status: 400 });
      }
      if (!canSwitchOutlet && session.outletId && body.fromOutletId !== session.outletId) {
        return NextResponse.json(
          { error: "Staf cabang hanya dapat membuat transfer keluar dari cabangnya sendiri." },
          { status: 403 }
        );
      }
      if (!Array.isArray(body.items) || body.items.length === 0) {
        return NextResponse.json({ error: "Minimal 1 item transfer wajib diisi." }, { status: 400 });
      }

      const items: { productId: string; variantId: string | null; qtySent: Decimal; unitCost: Decimal }[] = [];
      for (const raw of body.items) {
        if (!raw || typeof raw !== "object") {
          return NextResponse.json({ error: "Format item transfer tidak valid." }, { status: 400 });
        }
        const i = raw as Record<string, unknown>;
        const qtySent = parseDecimal(i.qtySent, { maxDecimals: 4, allowZero: false });
        const unitCost = parseDecimal(i.unitCost ?? 0, { maxDecimals: 4 });
        if (!isUuid(i.productId) || !qtySent || !unitCost) {
          return NextResponse.json({ error: "Item transfer wajib berisi productId dan qtySent > 0." }, { status: 400 });
        }
        items.push({
          productId: i.productId,
          variantId: isUuid(i.variantId) ? i.variantId : null,
          qtySent,
          unitCost,
        });
      }

      const data = await withUserDbContext(session.userId, async (client) => {
        const endpoints = await client.query(
          "SELECT id FROM public.transfer_outlets($1) WHERE id IN ($2, $3)",
          [session.businessId, body.fromOutletId, body.toOutletId]
        );
        if (endpoints.rowCount !== 2) throw { code: "P0001", message: "Pilih dua cabang aktif." };
        const transferNumber = strField(body.transferNumber, 60) || docCode("TRF");
        const ins = await client.query<{ id: string }>(
          `INSERT INTO public.stock_transfers
             (business_id, from_outlet_id, to_outlet_id, transfer_number, status, notes, sent_by)
           VALUES ($1, $2, $3, $4, 'draft', $5, $6)
           RETURNING id`,
          [session.businessId, body.fromOutletId, body.toOutletId, transferNumber, strField(body.notes, 300) || null, session.userId]
        );
        const transferId = ins.rows[0].id;
        for (const item of items) {
          const inserted = await client.query(
            `INSERT INTO public.stock_transfer_items
               (stock_transfer_id, product_id, variant_id, qty_sent, unit_cost)
             SELECT $1, p.id, $3::uuid, $4, $5 FROM public.products p
             WHERE p.id = $2 AND p.business_id = $6 AND p.is_active AND p.track_inventory
               AND public.product_at_outlet(p.outlet_overrides,$7)
               AND public.product_at_outlet(p.outlet_overrides,$8)
               AND ($3::uuid IS NULL OR EXISTS (
                 SELECT FROM public.product_variants v WHERE v.id=$3 AND v.product_id=p.id AND v.business_id=$6
               ))`,
            [transferId, item.productId, item.variantId, item.qtySent.toFixed(4), item.unitCost.toFixed(4),
             session.businessId, body.fromOutletId, body.toOutletId]
          );
          if (!inserted.rowCount) throw { code: "P0001", message: "Produk harus tersedia di kedua cabang." };
        }
        return { id: transferId, transferNumber };
      });
      return NextResponse.json({ data }, { status: 201 });
    }

    if (action === "update_transfer_status") {
      if (!isUuid(body.transferId) || !TRANSFER_STATUSES.includes(body.status as (typeof TRANSFER_STATUSES)[number])) {
        return NextResponse.json({ error: "transferId dan status valid wajib diisi." }, { status: 400 });
      }
      const nextStatus = body.status as (typeof TRANSFER_STATUSES)[number];
      if (nextStatus === "cancelled" || nextStatus === "draft") {
        return NextResponse.json({ error: "Gunakan pembatalan draf oleh Admin Utama." }, { status: 409 });
      }
      if (nextStatus === "received" && !FINANCE_ROLES.includes(session.role as (typeof FINANCE_ROLES)[number])) {
        return NextResponse.json(
          { error: "Penerimaan transfer yang memperbarui saldo stok memerlukan role Owner/Finance." },
          { status: 403 }
        );
      }

      const data = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query<{
          id: string;
          from_outlet_id: string;
          to_outlet_id: string;
          status: string;
        }>(
          "SELECT id, from_outlet_id, to_outlet_id, status FROM public.stock_transfers WHERE id = $1 AND business_id = $2 FOR UPDATE",
          [body.transferId, session.businessId]
        );
        const trf = res.rows[0];
        if (!trf) throw { code: "P0001", message: "Transfer stok tidak ditemukan." };
        if (trf.status === "received" || trf.status === "cancelled") {
          throw { code: "P0001", message: "Transfer sudah final dan tidak dapat diubah." };
        }
        if (
          !canSwitchOutlet &&
          session.outletId &&
          trf.from_outlet_id !== session.outletId
        ) {
          throw { code: "P0001", message: "Anda tidak memiliki izin atas transfer cabang lain." };
        }

        if (nextStatus === "in_transit") {
          await client.query(
            "UPDATE public.stock_transfers SET status = 'in_transit', sent_at = NOW(), sent_by = $1 WHERE id = $2",
            [session.userId, trf.id]
          );
        } else if (nextStatus === "received") {
          const itemsRes = await client.query<{
            id: string;
            product_id: string;
            variant_id: string | null;
            qty_sent: string;
            unit_cost: string;
          }>("SELECT id, product_id, variant_id, qty_sent, unit_cost FROM public.stock_transfer_items WHERE stock_transfer_id = $1", [trf.id]);

          for (const it of itemsRes.rows) {
            const qty = new Decimal(it.qty_sent);
            const fromBal = await client.query<{ id: string; qty_on_hand: string; avg_cost: string }>(
              `SELECT id, qty_on_hand, avg_cost FROM public.inventory_balances
               WHERE business_id = $1 AND outlet_id = $2 AND product_id = $3
                 AND COALESCE(variant_id, $4::uuid) = COALESCE($5::uuid, $4::uuid)
               FOR UPDATE`,
              [session.businessId, trf.from_outlet_id, it.product_id, NIL_UUID, it.variant_id]
            );
            if (!fromBal.rows[0]) {
              throw {
                code: "P0001",
                message: "Cabang pengirim tidak memiliki saldo stok untuk produk/varian ini. Transfer dibatalkan agar tidak menciptakan stok fiktif.",
              };
            }
            const curFromQty = new Decimal(fromBal.rows[0].qty_on_hand);
            if (curFromQty.lt(qty)) {
              throw {
                code: "P0001",
                message: `Stok di cabang pengirim tidak mencukupi (tersedia ${curFromQty.toFixed(2)}, diminta ${qty.toFixed(2)}).`,
              };
            }
            const cost = new Decimal(fromBal.rows[0].avg_cost || it.unit_cost);
            const afterFrom = curFromQty.minus(qty);
            await client.query(
              "UPDATE public.inventory_balances SET qty_on_hand = $1::numeric, negative_stock_flag = ($1::numeric < 0) WHERE id = $2",
              [afterFrom.toFixed(4), fromBal.rows[0].id]
            );
            await client.query(
              `INSERT INTO public.stock_movements
                 (business_id, outlet_id, product_id, variant_id, movement_type, qty_change, qty_after, unit_cost, reference_type, reference_id, created_by)
               VALUES ($1, $2, $3, $4, 'transfer_out', $5, $6, $7, 'stock_transfer', $8, $9)`,
              [session.businessId, trf.from_outlet_id, it.product_id, it.variant_id, qty.neg().toFixed(4), afterFrom.toFixed(4), cost.toFixed(4), trf.id, session.userId]
            );

            const toBal = await client.query<{ id: string; qty_on_hand: string; avg_cost: string }>(
              `SELECT id, qty_on_hand, avg_cost FROM public.inventory_balances
               WHERE business_id = $1 AND outlet_id = $2 AND product_id = $3
                 AND COALESCE(variant_id, $4::uuid) = COALESCE($5::uuid, $4::uuid)
               FOR UPDATE`,
              [session.businessId, trf.to_outlet_id, it.product_id, NIL_UUID, it.variant_id]
            );
            let afterTo = qty;
            if (toBal.rows[0]) {
              const oldQty = new Decimal(toBal.rows[0].qty_on_hand);
              afterTo = oldQty.plus(qty);
              const safeOld = Decimal.max(0, oldQty);
              const denom = safeOld.plus(qty);
              const newAvg = denom.gt(0)
                ? safeOld.mul(toBal.rows[0].avg_cost).plus(qty.mul(cost)).div(denom).toDecimalPlaces(4)
                : cost;
              await client.query(
                "UPDATE public.inventory_balances SET qty_on_hand = $1::numeric, avg_cost = $2::numeric, negative_stock_flag = ($1::numeric < 0) WHERE id = $3",
                [afterTo.toFixed(4), newAvg.toFixed(4), toBal.rows[0].id]
              );
            } else {
              await client.query(
                `INSERT INTO public.inventory_balances
                   (business_id, outlet_id, product_id, variant_id, qty_on_hand, avg_cost, last_purchase_cost)
                 VALUES ($1, $2, $3, $4, $5, $6, $6)`,
                [session.businessId, trf.to_outlet_id, it.product_id, it.variant_id, qty.toFixed(4), cost.toFixed(4)]
              );
            }
            await client.query(
              `INSERT INTO public.stock_movements
                 (business_id, outlet_id, product_id, variant_id, movement_type, qty_change, qty_after, unit_cost, reference_type, reference_id, created_by)
               VALUES ($1, $2, $3, $4, 'transfer_in', $5, $6, $7, 'stock_transfer', $8, $9)`,
              [session.businessId, trf.to_outlet_id, it.product_id, it.variant_id, qty.toFixed(4), afterTo.toFixed(4), cost.toFixed(4), trf.id, session.userId]
            );
            await client.query(
              "UPDATE public.stock_transfer_items SET qty_received = qty_sent, unit_cost = $1 WHERE id = $2",
              [cost.toFixed(4), it.id]
            );
          }

          await client.query(
            "UPDATE public.stock_transfers SET status = 'received', received_by = $1, received_at = NOW() WHERE id = $2",
            [session.userId, trf.id]
          );
        }

        return { id: trf.id, status: nextStatus };
      });
      return NextResponse.json({ data });
    }

    if (action === "submit_opname") {
      if (!FINANCE_ROLES.includes(session.role as (typeof FINANCE_ROLES)[number])) {
        return NextResponse.json(
          { error: "Finalisasi stock opname dan jurnal selisih hanya untuk Owner/Finance." },
          { status: 403 }
        );
      }
      if (!isUuid(body.outletId) || !Array.isArray(body.items) || body.items.length === 0) {
        return NextResponse.json({ error: "outletId dan minimal 1 item opname wajib diisi." }, { status: 400 });
      }
      const rawItems = body.items;

      const data = await withUserDbContext(session.userId, async (client) => {
        const opnameNumber = strField(body.opnameNumber, 60) || docCode("OPN");
        const ins = await client.query<{ id: string }>(
          `INSERT INTO public.stock_opnames
             (business_id, outlet_id, opname_number, status, notes, conducted_by, approved_by, completed_at)
           VALUES ($1, $2, $3, 'completed', $4, $5, $5, NOW())
           RETURNING id`,
          [session.businessId, body.outletId, opnameNumber, strField(body.notes, 300) || null, session.userId]
        );
        const opnameId = ins.rows[0].id;
        let totalVariance = new Decimal(0);

        for (const raw of rawItems) {
          if (!raw || typeof raw !== "object") throw { code: "P0001", message: "Format item opname tidak valid." };
          const i = raw as Record<string, unknown>;
          const countedQty = parseDecimal(i.countedQty, { maxDecimals: 4 });
          if (!isUuid(i.productId) || !countedQty) {
            throw { code: "P0001", message: "Item opname wajib berisi productId dan countedQty >= 0." };
          }
          const variantId = isUuid(i.variantId) ? i.variantId : null;

          const balRes = await client.query<{ id: string; qty_on_hand: string; avg_cost: string }>(
            `SELECT id, qty_on_hand, avg_cost FROM public.inventory_balances
             WHERE business_id = $1 AND outlet_id = $2 AND product_id = $3
               AND COALESCE(variant_id, $4::uuid) = COALESCE($5::uuid, $4::uuid)
             FOR UPDATE`,
            [session.businessId, body.outletId, i.productId, NIL_UUID, variantId]
          );
          const systemQty = new Decimal(balRes.rows[0]?.qty_on_hand ?? 0);
          const unitCost = new Decimal(balRes.rows[0]?.avg_cost ?? 0);
          const varianceQty = countedQty.minus(systemQty);
          const varianceVal = varianceQty.mul(unitCost).toDecimalPlaces(2);
          totalVariance = totalVariance.plus(varianceVal);

          await client.query(
            `INSERT INTO public.stock_opname_items
               (stock_opname_id, product_id, variant_id, system_qty, counted_qty, unit_cost, variance_value, reason)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              opnameId,
              i.productId,
              variantId,
              systemQty.toFixed(4),
              countedQty.toFixed(4),
              unitCost.toFixed(4),
              varianceVal.toFixed(2),
              strField(i.reason, 200) || null,
            ]
          );

          if (!varianceQty.isZero()) {
            if (balRes.rows[0]) {
              await client.query(
                "UPDATE public.inventory_balances SET qty_on_hand = $1::numeric, negative_stock_flag = ($1::numeric < 0) WHERE id = $2",
                [countedQty.toFixed(4), balRes.rows[0].id]
              );
            } else {
              await client.query(
                `INSERT INTO public.inventory_balances
                   (business_id, outlet_id, product_id, variant_id, qty_on_hand, avg_cost, last_purchase_cost)
                 VALUES ($1, $2, $3, $4, $5, $6, $6)`,
                [session.businessId, body.outletId, i.productId, variantId, countedQty.toFixed(4), unitCost.toFixed(4)]
              );
            }

            await client.query(
              `INSERT INTO public.stock_movements
                 (business_id, outlet_id, product_id, variant_id, movement_type, qty_change, qty_after, unit_cost, reference_type, reference_id, notes, created_by)
               VALUES ($1, $2, $3, $4, 'opname_adjust', $5, $6, $7, 'stock_opname', $8, $9, $10)`,
              [
                session.businessId,
                body.outletId,
                i.productId,
                variantId,
                varianceQty.toFixed(4),
                countedQty.toFixed(4),
                unitCost.toFixed(4),
                opnameId,
                strField(i.reason, 200) || opnameNumber,
                session.userId,
              ]
            );
          }
        }

        await client.query(
          "UPDATE public.stock_opnames SET total_variance_value = $1 WHERE id = $2",
          [totalVariance.toFixed(2), opnameId]
        );

        if (!totalVariance.isZero()) {
          const absVal = totalVariance.abs().toFixed(2);
          const jRes = await client.query<{ id: string }>(
            `INSERT INTO public.journal_entries
               (business_id, outlet_id, entry_number, reference_type, reference_id, description, created_by)
             VALUES ($1, $2, $3, 'opname', $4, $5, $6)
             RETURNING id`,
            [session.businessId, body.outletId, docCode("JRN-OPN"), opnameId, `Selisih Stock Opname ${opnameNumber}`, session.userId]
          );
          const journalId = jRes.rows[0].id;
          if (totalVariance.isNegative()) {
            await client.query(
              `INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo)
               VALUES
                 ($1, $2, '6107', $3, 0.00, 'Kerugian selisih opname'),
                 ($1, $2, '1201', 0.00, $3, 'Penyesuaian persediaan opname')`,
              [journalId, session.businessId, absVal]
            );
          } else {
            await client.query(
              `INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo)
               VALUES
                 ($1, $2, '1201', $3, 0.00, 'Penyesuaian surplus opname'),
                 ($1, $2, '4201', 0.00, $3, 'Pendapatan surplus stok opname')`,
              [journalId, session.businessId, absVal]
            );
          }
        }

        return { id: opnameId, opnameNumber, totalVarianceValue: totalVariance.toFixed(2) };
      });

      return NextResponse.json({ data }, { status: 201 });
    }

    return NextResponse.json({ error: "Action tidak dikenali." }, { status: 400 });
  } catch (err) {
    return pgErrorResponse(err, "POST /api/owner/inventory");
  }
}
