import { NextResponse } from "next/server";
import { withUserDbContext } from "@/lib/db/pool";
import {
  docCode,
  type AuthedSession,
  isUuid,
  parseDecimal,
  pgErrorResponse,
  readJson,
  requireRole,
  strField,
} from "@/lib/api/routeHelpers";

const POS_ROLES = ["owner", "co_owner_finance", "outlet_manager", "cashier"] as const;
const TABLE_STATUSES = ["available", "occupied", "awaiting_payment"] as const;
const JOB_STATUSES = ["queued", "in_progress", "completed", "picked_up", "cancelled"] as const;
const KDS_STATUSES = ["preparing", "ready", "served"] as const;
const CASH_LOG_TYPES = ["cash_in", "petty_cash_out", "cash_drop"] as const;
const CANCEL_TYPES = ["item_removed", "qty_decreased", "cart_cleared"] as const;
const ORDER_TYPES = ["retail", "wholesale", "dine_in", "takeaway", "delivery", "ojol", "service"] as const;

export async function GET(request: Request) {
  const auth = await requireRole(POS_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;

  const { searchParams } = new URL(request.url);
  const outletParam = searchParams.get("outletId");
  const shiftParam = searchParams.get("shiftId");

  try {
    const data = await withUserDbContext(session.userId, async (client) => {
      // Resolve active outlet: kasir/manajer cabang terkunci di session.outletId; Owner/Finance bisa pindah cabang
      const canSwitchOutlet = session.role === "owner" || session.role === "co_owner_finance";
      let outletId =
        canSwitchOutlet && isUuid(outletParam)
          ? outletParam
          : isUuid(session.outletId)
          ? session.outletId
          : null;
      const outletRes = await client.query<{
        id: string;
        name: string;
        code: string;
        address: string | null;
        phone: string | null;
        tax_rate: string;
        tax_inclusive: boolean;
        service_charge_rate: string;
        geofence_enabled: boolean;
        enabled_modes: string[] | null;
        receipt_footer: string | null;
        native_qris: import("@/lib/pos/nativeQris").NativeQris | null;
        qris_image_path: string | null;
        receipt_logo_path: string | null;
        rounding_unit: string;
      }>(
        `SELECT o.id, o.name, o.code, o.address, o.phone, o.tax_rate, o.tax_inclusive,
                o.service_charge_rate, o.geofence_enabled, o.enabled_modes,
                o.receipt_footer, o.qris_image_path, o.receipt_logo_path, b.rounding_unit,
                (SELECT json_build_object('payload',n.payload,'accountId',n.account_id,'revision',n.revision)
                 FROM public.native_qris n WHERE n.outlet_id=o.id AND n.business_id=o.business_id) AS native_qris
         FROM public.outlets o
         JOIN public.businesses b ON b.id = o.business_id
         WHERE o.business_id = $1 AND o.is_active = TRUE
           AND ($2::uuid IS NULL OR o.id = $2::uuid)
         ORDER BY o.created_at ASC
         LIMIT 1`,
        [session.businessId, outletId]
      );
      const outlet = outletRes.rows[0] ?? null;
      if (!outlet) throw { code: "P0001", message: "Cabang aktif tidak ditemukan." };
      outletId = outlet.id;

      // Active open shift for current cashier ON THIS OUTLET (explicitly excludes expected_cash for Blind Closing)
      const shiftRes = await client.query<{
        id: string;
        outlet_id: string;
        status: "open" | "closed";
        opening_cash: string;
        checkin_selfie_path: string | null;
        checkin_lat: number | null;
        checkin_lng: number | null;
        opened_at: string;
      }>(
        `SELECT id, outlet_id, status, opening_cash, checkin_selfie_path,
                checkin_lat, checkin_lng, opened_at
         FROM public.cashier_shifts
         WHERE business_id = $1
           AND cashier_id = $2
           AND status = 'open'
           AND ($3::uuid IS NULL OR outlet_id = $3::uuid)
         ORDER BY opened_at DESC
         LIMIT 1`,
        [session.businessId, session.userId, outletId]
      );
      const activeShift = shiftRes.rows[0] ?? null;
      const shiftId = canSwitchOutlet && isUuid(shiftParam) ? shiftParam : activeShift?.id ?? null;

      const [tables, jobs, heldOrders, shiftCashLogs, orders, receivables, categories, financialAccounts, customers, vouchers, cashApprovals] =
        await Promise.all([
          client.query(
            `SELECT ot.*,
                    ho.label AS order_label,
                    ho.estimated_total,
                    ho.cart_snapshot AS held_snapshot,
                    ho.created_at AS occupied_since
             FROM public.outlet_tables ot
             LEFT JOIN public.held_orders ho ON ho.id = ot.active_held_order_id
             WHERE ot.business_id = $1 AND ($2::uuid IS NULL OR ot.outlet_id = $2::uuid)
             ORDER BY ot.zone_name ASC, ot.table_number ASC`,
            [session.businessId, outletId]
          ),
          client.query(
            `SELECT * FROM public.service_job_orders
             WHERE business_id = $1 AND ($2::uuid IS NULL OR outlet_id = $2::uuid)
             ORDER BY created_at DESC
             LIMIT 100`,
            [session.businessId, outletId]
          ),
          client.query(
            `SELECT * FROM public.held_orders
             WHERE archived_at IS NULL AND business_id = $1 AND ($2::uuid IS NULL OR outlet_id = $2::uuid)
             ORDER BY updated_at DESC`,
            [session.businessId, outletId]
          ),
          client.query(
            `SELECT * FROM public.shift_cash_logs
             WHERE business_id = $1
               AND ($2::uuid IS NULL OR outlet_id = $2::uuid)
               AND ($3::uuid IS NULL OR shift_id = $3::uuid)
             ORDER BY created_at DESC
             LIMIT 100`,
            [session.businessId, outletId, shiftId]
          ),
          // Intentionally omits order_financial_metrics so COGS/HPP never leaks to cashiers.
          client.query(
            `SELECT o.id, o.outlet_id, o.shift_id, o.cashier_id, o.customer_id, o.invoice_number,
                    o.public_receipt_token, o.order_type, o.table_number, o.gross_amount,
                    o.discount_amount, o.tax_amount, o.service_charge_amount, o.rounding_amount,
                    o.net_amount, o.paid_amount, o.change_amount, o.voucher_code, o.reprint_count,
                    o.status, o.kds_status, o.notes, o.created_at,
                    COALESCE((
                      SELECT STRING_AGG(op.method::text, ' + ' ORDER BY op.amount DESC)
                      FROM public.order_payments op
                      WHERE op.order_id = o.id
                    ), 'cash') AS payment_method,
                    COALESCE((
                      SELECT jsonb_agg(jsonb_build_object(
                        'id', oi.id,
                        'product_id', oi.product_id,
                        'name', oi.product_name_snapshot,
                        'variant', oi.variant_name_snapshot,
                        'unit_short', u.short_name,
                        'qty', oi.qty,
                        'unit_price', oi.unit_price,
                        'line_total', oi.line_total,
                        'kitchen_notes', oi.kitchen_notes,
                        'kitchen_station', c.kitchen_station
                      ))
                      FROM public.order_items oi
                      LEFT JOIN public.products p ON p.id = oi.product_id
                      LEFT JOIN public.categories c ON c.id = p.category_id
                      LEFT JOIN public.units u ON u.id = oi.unit_id
                      WHERE oi.order_id = o.id
                    ), '[]'::jsonb) AS items,
                    (
                      SELECT jsonb_build_object(
                        'id', ar.id,
                        'reason', ar.reason,
                        'expires_at', ar.expires_at,
                        'disposition', COALESCE(ar.payload->>'stock_disposition', 'restock')
                      )
                      FROM public.approval_requests ar
                      WHERE ar.business_id = o.business_id
                        AND ar.reference_id = o.id
                        AND ar.request_type = 'void_order'
                        AND ar.status = 'pending' AND ar.expires_at > statement_timestamp()
                      ORDER BY ar.created_at DESC
                      LIMIT 1
                    ) AS pending_void
             FROM public.orders o
             WHERE o.business_id = $1
               AND ($2::uuid IS NULL OR o.outlet_id = $2::uuid)
               AND (
                 $3::uuid IS NULL
                 OR o.shift_id = $3::uuid
                 OR (
                   -- Tiket dapur/bar yang belum disajikan dari shift sebelumnya (maks 24 jam), tanpa menyeret order retail biasa
                   o.status = 'completed'
                   AND o.kds_status IS NOT NULL AND o.kds_status <> 'served'
                   AND o.created_at >= NOW() - INTERVAL '24 hours'
                   AND o.order_type IN ('dine_in', 'takeaway', 'ojol', 'delivery')
                   AND EXISTS (
                     SELECT 1 FROM public.order_items oi2
                     LEFT JOIN public.products p2 ON p2.id = oi2.product_id
                     LEFT JOIN public.categories c2 ON c2.id = p2.category_id
                     WHERE oi2.order_id = o.id
                       AND COALESCE(LOWER(c2.kitchen_station), '') <> 'none'
                   )
                 )
               )
             ORDER BY o.created_at DESC
             LIMIT 200`,
            [session.businessId, outletId, shiftId]
          ),
          client.query(
            `SELECT l.id, l.outlet_id, l.party_id AS customer_id,
                    COALESCE(c.name, 'Pelanggan') AS customer_name,
                    COALESCE(c.phone_wa, '') AS phone_wa,
                    COALESCE(c.credit_limit, 0) AS credit_limit,
                    COALESCE(ord.invoice_number, 'AR-' || SUBSTRING(l.id::text FROM 1 FOR 6)) AS invoice_number,
                    l.reference_id, l.original_amount, l.paid_amount,
                    l.remaining_amount, l.due_date, l.status, l.created_at
             FROM public.ap_ar_ledgers l
             LEFT JOIN public.customers c ON c.id = l.party_id
             LEFT JOIN public.orders ord ON l.reference_type = 'pos_order' AND ord.id = l.reference_id
             WHERE l.business_id = $1
               AND l.ledger_type = 'ar_customer'
               AND ($2::uuid IS NULL OR l.outlet_id = $2::uuid)
             ORDER BY l.status ASC, l.due_date ASC
             LIMIT 100`,
            [session.businessId, outletId]
          ),
          client.query(
            `SELECT id, name, color_token, kitchen_station
             FROM public.categories
             WHERE business_id = $1 AND is_active = TRUE
             ORDER BY sort_order ASC, name ASC`,
            [session.businessId]
          ),
          client.query(
            `SELECT id, name, account_type, coa_code, mdr_rate_pct, mdr_min_amount, allow_pos_qris_mdr
             FROM public.financial_accounts
             WHERE business_id = $1 AND is_active = TRUE
               AND outlet_id = $2::uuid
             ORDER BY created_at ASC`,
            [session.businessId, outletId]
          ),
          client.query(
            `SELECT id, name, phone_wa, points_balance, credit_enabled, credit_limit, current_debt
             FROM public.customers
             WHERE business_id = $1 AND is_anonymized = FALSE AND archived_at IS NULL
             ORDER BY name ASC
             LIMIT 200`,
            [session.businessId]
          ),
          client.query(
            `SELECT id, code, discount_type, discount_value, max_discount_amount, min_order_amount
             FROM public.vouchers
             WHERE business_id = $1
               AND is_active = TRUE
               AND (starts_at IS NULL OR starts_at <= NOW())
               AND (ends_at IS NULL OR ends_at >= NOW())
               AND (usage_limit IS NULL OR usage_count < usage_limit)
             ORDER BY created_at DESC
             LIMIT 100`,
            [session.businessId]
          ),
          client.query(
            `SELECT id, payload->>'label' AS label, payload->>'amount' AS amount, expires_at,
               CASE WHEN status='pending' AND expires_at<=statement_timestamp() THEN 'expired' ELSE status END AS status
             FROM public.approval_requests
             WHERE business_id=$1 AND outlet_id=$2 AND reference_id=$3 AND requested_by=$4
               AND request_type='shift_cash'
             ORDER BY (status='pending' AND expires_at>statement_timestamp()) DESC, created_at DESC LIMIT 5`,
            [session.businessId, outletId, activeShift?.id ?? null, session.userId]
          ),
        ]);

      return {
        outlet,
        activeShift,
        tables: tables.rows,
        jobs: jobs.rows,
        heldOrders: heldOrders.rows,
        shiftCashLogs: shiftCashLogs.rows,
        cashApprovals: cashApprovals.rows,
        orders: orders.rows,
        receivables: receivables.rows,
        categories: categories.rows,
        financialAccounts: financialAccounts.rows,
        customers: customers.rows,
        vouchers: vouchers.rows,
      };
    });

    return NextResponse.json({ data });
  } catch (err) {
    return pgErrorResponse(err, "GET /api/pos/operations");
  }
}

async function submitAction(session: AuthedSession, kind: string, id: string, reason: string, details = {}) {
  if (!reason) return NextResponse.json({ error: "Alasan wajib diisi." }, { status: 400 });
  const data = await withUserDbContext(session.userId, async (client) => {
    const result = await client.query("SELECT public.pos_approval($1,$2,$3,$4,$5) AS data",
      [session.businessId, kind, id, reason, details]);
    return result.rows[0].data;
  });
  return NextResponse.json({ data }, { status: data.status === "pending" ? 202 : 200 });
}

export async function POST(request: Request) {
  const auth = await requireRole(POS_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;

  const body = await readJson(request);
  if (!body) return NextResponse.json({ error: "Payload JSON tidak valid." }, { status: 400 });

  const canSwitchOutlet = session.role === "owner" || session.role === "co_owner_finance";
  const outletId =
    canSwitchOutlet && isUuid(body.outletId)
      ? body.outletId
      : session.outletId ?? null;

  try {
    if (body.action === "quick_create_customer") {
      const name = strField(body.name, 140);
      const phoneWa = strField(body.phoneWa, 30).replace(/[^\d+]/g, "");
      if (!name || phoneWa.length < 8) {
        return NextResponse.json(
          { error: "Nama member dan nomor WhatsApp (min. 8 digit) wajib diisi." },
          { status: 400 }
        );
      }
      const data = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query(
          `INSERT INTO public.customers (business_id, name, phone_wa, rfm_segment)
           VALUES ($1, $2, $3, 'new')
           RETURNING id, name, phone_wa, points_balance, credit_enabled, credit_limit, current_debt`,
          [session.businessId, name, phoneWa]
        );
        return res.rows[0];
      });
      return NextResponse.json({ data }, { status: 201 });
    }

    if (body.action === "create_table") {
      const tableNumber = strField(body.tableNumber, 20);
      const capacity = Number(body.capacity ?? 4);
      if (!isUuid(outletId) || !tableNumber || !Number.isInteger(capacity) || capacity <= 0) {
        return NextResponse.json({ error: "outletId, tableNumber, dan capacity > 0 wajib valid." }, { status: 400 });
      }
      const data = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query(
          `INSERT INTO public.outlet_tables (business_id, outlet_id, table_number, zone_name, capacity, pos_x, pos_y)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING *`,
          [
            session.businessId,
            outletId,
            tableNumber,
            strField(body.zoneName, 60) || "Indoor",
            capacity,
            Number.isInteger(body.posX) ? body.posX : 0,
            Number.isInteger(body.posY) ? body.posY : 0,
          ]
        );
        return res.rows[0];
      });
      return NextResponse.json({ data }, { status: 201 });
    }

    if (body.action === "delete_table") {
      if (!isUuid(body.tableId)) {
        return NextResponse.json({ error: "tableId tidak valid." }, { status: 400 });
      }
      return await submitAction(session, "delete_table", body.tableId, strField(body.reason, 300));
    }

    if (body.action === "create_job") {
      const objectLabel = strField(body.objectLabel, 140);
      if (!isUuid(outletId) || !objectLabel) {
        return NextResponse.json({ error: "outletId dan objectLabel wajib diisi." }, { status: 400 });
      }
      const data = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query(
          `INSERT INTO public.service_job_orders
             (business_id, outlet_id, order_id, customer_id, job_number, object_label, object_details, assigned_staff_id, estimated_done_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)
           RETURNING *`,
          [
            session.businessId,
            outletId,
            isUuid(body.orderId) ? body.orderId : null,
            isUuid(body.customerId) ? body.customerId : null,
            strField(body.jobNumber, 60) || docCode("JOB"),
            objectLabel,
            JSON.stringify(body.objectDetails && typeof body.objectDetails === "object" ? body.objectDetails : {}),
            isUuid(body.assignedStaffId) ? body.assignedStaffId : null,
            typeof body.estimatedDoneAt === "string" && !Number.isNaN(Date.parse(body.estimatedDoneAt))
              ? new Date(body.estimatedDoneAt).toISOString()
              : null,
          ]
        );
        return res.rows[0];
      });
      return NextResponse.json({ data }, { status: 201 });
    }

    if (body.action === "hold_order") {
      const label = strField(body.label, 120);
      const orderType = (body.orderType ?? "retail") as (typeof ORDER_TYPES)[number];
      const estimatedTotal = parseDecimal(body.estimatedTotal ?? 0);
      if (!isUuid(outletId) || !isUuid(body.shiftId) || !label || !ORDER_TYPES.includes(orderType) || !estimatedTotal) {
        return NextResponse.json({ error: "Data hold order tidak lengkap atau tidak valid." }, { status: 400 });
      }
      const data = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query(
          `INSERT INTO public.held_orders
             (business_id, outlet_id, shift_id, cashier_id, label, table_id, order_type, cart_snapshot, estimated_total)
           VALUES ($1, $2, $3, $4, $5, $6, $7::public.order_type, $8::jsonb, $9)
           RETURNING *`,
          [
            session.businessId,
            outletId,
            body.shiftId,
            session.userId,
            label,
            isUuid(body.tableId) ? body.tableId : null,
            orderType,
            JSON.stringify(body.cartSnapshot ?? []),
            estimatedTotal.toFixed(2),
          ]
        );
        return res.rows[0];
      });
      return NextResponse.json({ data }, { status: 201 });
    }

    if (body.action === "log_shift_cash") {
      const logType = body.logType as (typeof CASH_LOG_TYPES)[number];
      const amount = parseDecimal(body.amount, { allowZero: false });
      const notes = strField(body.notes, 300);
      if (!isUuid(outletId) || !isUuid(body.shiftId) || !CASH_LOG_TYPES.includes(logType) || !amount || !notes) {
        return NextResponse.json({ error: "Data mutasi kas shift tidak valid." }, { status: 400 });
      }
      return await submitAction(session, "shift_cash", body.shiftId, notes, {
        logType, amount: amount.toFixed(2), coa: strField(body.categoryCoaCode, 4) || "6103",
        receipt: strField(body.receiptPhotoPath, 300) || null,
      });
    }

    if (body.action === "log_cart_cancel") {
      const cancelType = body.cancelType as (typeof CANCEL_TYPES)[number];
      const cancelledQty = parseDecimal(body.cancelledQty ?? 1, { maxDecimals: 4, allowZero: false });
      const cancelledValue = parseDecimal(body.cancelledValue ?? 0);
      if (!isUuid(outletId) || !CANCEL_TYPES.includes(cancelType) || !cancelledQty || !cancelledValue) {
        return NextResponse.json({ error: "Data audit pembatalan keranjang tidak valid." }, { status: 400 });
      }
      const data = await withUserDbContext(session.userId, async (client) => {
        await client.query(
          `INSERT INTO public.cart_cancellation_logs
             (business_id, outlet_id, shift_id, cashier_id, cancel_type, product_id, product_name_snapshot, cancelled_qty, cancelled_value, cart_snapshot)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)`,
          [
            session.businessId,
            outletId,
            isUuid(body.shiftId) ? body.shiftId : null,
            session.userId,
            cancelType,
            isUuid(body.productId) ? body.productId : null,
            strField(body.productNameSnapshot, 160) || null,
            cancelledQty.toFixed(4),
            cancelledValue.toFixed(2),
            body.cartSnapshot ? JSON.stringify(body.cartSnapshot) : null,
          ]
        );
        return { ok: true };
      });
      return NextResponse.json({ data }, { status: 201 });
    }

    if (body.action === "request_void") {
      const reason = strField(body.reason, 300);
      const disposition = body.stockDisposition === "write_off" ? "write_off" : "restock";
      if (!isUuid(body.orderId) || !reason) {
        return NextResponse.json({ error: "orderId dan alasan void wajib diisi." }, { status: 400 });
      }

      const data = await withUserDbContext(session.userId, async (client) => {
        const scopedOutletId = !canSwitchOutlet && session.outletId ? session.outletId : null;
        const ordRes = await client.query<{
          id: string;
          outlet_id: string;
          invoice_number: string;
          net_amount: string;
          status: string;
        }>(
          `SELECT id, outlet_id, invoice_number, net_amount, status
           FROM public.orders
           WHERE id = $1 AND business_id = $2
             AND ($3::uuid IS NULL OR outlet_id = $3::uuid)`,
          [body.orderId, session.businessId, scopedOutletId]
        );
        const ord = ordRes.rows[0];
        if (!ord) throw { code: "P0001", message: "Transaksi tidak ditemukan." };
        if (ord.status !== "completed") {
          throw { code: "P0001", message: "Hanya transaksi selesai yang dapat diajukan void." };
        }

        const closedCash = await client.query(
          `SELECT 1 FROM public.orders o
           WHERE o.id=$1 AND o.business_id=$2
             AND EXISTS (SELECT FROM public.order_payments WHERE order_id=o.id AND method='cash')
             AND NOT EXISTS (SELECT FROM public.cashier_shifts WHERE id=o.shift_id AND status='open')`,
          [ord.id, session.businessId]
        );
        if (closedCash.rowCount) {
          throw { code: "P0001", message: "Shift sudah ditutup. Hubungi Admin Utama untuk rekonsiliasi void tunai." };
        }

        const paid = await client.query(
          `SELECT 1 FROM public.ap_ar_ledgers
           WHERE business_id=$1 AND outlet_id=$2 AND reference_type='pos_order' AND reference_id=$3
             AND ledger_type='ar_customer' AND paid_amount>0 LIMIT 1`,
          [session.businessId, ord.outlet_id, ord.id]
        );
        if (paid.rowCount) {
          throw { code: "P0001", message: "Kasbon sudah menerima cicilan atau pelunasan. Hubungi Admin Utama untuk rekonsiliasi." };
        }

        await client.query("SELECT public.expire_due_approvals($1,$2)", [session.businessId, ord.outlet_id]);
        const dup = await client.query(
          `SELECT 1 FROM public.approval_requests
           WHERE business_id = $1 AND reference_id = $2 AND request_type = 'void_order' AND status = 'pending'
             AND expires_at > statement_timestamp()`,
          [session.businessId, ord.id]
        );
        if ((dup.rowCount ?? 0) > 0) {
          throw { code: "P0001", message: "Permintaan void untuk faktur ini sudah menunggu persetujuan." };
        }

        const payRes = await client.query<{ method: string }>(
          "SELECT method::text FROM public.order_payments WHERE order_id = $1 ORDER BY amount DESC LIMIT 1",
          [ord.id]
        );

        const ins = await client.query(
          `INSERT INTO public.approval_requests
             (business_id, outlet_id, request_type, reference_id, payload, reason, requested_by)
           VALUES ($1, $2, 'void_order', $3, $4::jsonb, $5, $6)
           RETURNING id, status, created_at`,
          [
            session.businessId,
            ord.outlet_id,
            ord.id,
            JSON.stringify({
              stock_disposition: disposition,
              refund_method: payRes.rows[0]?.method ?? "cash",
              invoice_number: ord.invoice_number,
              net_amount: ord.net_amount,
            }),
            reason,
            session.userId,
          ]
        );
        return ins.rows[0];
      });
      return NextResponse.json({ data }, { status: 201 });
    }

    if (body.action === "settle_ar") {
      // Semua validasi (role, kunci cabang, sisa piutang, akun cabang) + jurnal + log kas shift ada di RPC SECURITY DEFINER.
      const amount = parseDecimal(body.amount, { allowZero: false });
      if (!isUuid(body.ledgerId) || !isUuid(body.financialAccountId) || !amount) {
        return NextResponse.json({ error: "ledgerId, financialAccountId, dan nominal > 0 wajib valid." }, { status: 400 });
      }
      const data = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query<{ result: { id: string; status: string; paidAmount: string; shiftId: string | null } }>(
          "SELECT public.pay_ar_installment($1, $2, $3, $4, $5) AS result",
          [
            session.businessId,
            body.ledgerId,
            body.financialAccountId,
            amount.toFixed(2),
            isUuid(body.shiftId) ? body.shiftId : null,
          ]
        );
        // RPC sudah mengunci rekening. Periksa sebelum commit agar kasir hanya perlu akses baca.
        // Jika metode salah, withUserDbContext membatalkan cicilan, jurnal dan saldo sekaligus.
        const target = await client.query(
          `SELECT id FROM public.financial_accounts WHERE id=$1 AND business_id=$2 AND is_active
             AND (($3='qris' AND account_type='qris_settlement' AND coa_code='1104')
               OR ($3='cash' AND account_type='cash_drawer' AND coa_code='1101')
               OR ($3='bank_transfer' AND ((account_type='bank' AND coa_code='1103')
                 OR (account_type='edc_settlement' AND coa_code='1104'))))`,
          [body.financialAccountId, session.businessId, body.paymentMethod]
        );
        if (!target.rowCount) throw { code: "P0001", message: "Metode cicilan tidak sesuai rekening penerima." };
        return res.rows[0]?.result ?? null;
      });
      return NextResponse.json({ data });
    }

    return NextResponse.json({ error: "Action tidak dikenali." }, { status: 400 });
  } catch (err) {
    return pgErrorResponse(err, "POST /api/pos/operations");
  }
}

export async function PATCH(request: Request) {
  const auth = await requireRole(POS_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;

  const body = await readJson(request);
  if (!body) return NextResponse.json({ error: "Payload JSON tidak valid." }, { status: 400 });
  const canSwitchOutlet = session.role === "owner" || session.role === "co_owner_finance";
  const scopedOutletId = !canSwitchOutlet && session.outletId ? session.outletId : null;

  try {
    if (body.action === "update_table") {
      if (!isUuid(body.tableId) || !TABLE_STATUSES.includes(body.status as (typeof TABLE_STATUSES)[number])) {
        return NextResponse.json({ error: "tableId dan status meja valid wajib diisi." }, { status: 400 });
      }
      const nextStatus = body.status as (typeof TABLE_STATUSES)[number];
      if (nextStatus === "available") {
        return await submitAction(session, "clear_table", body.tableId, strField(body.reason, 300));
      }

      const updated = await withUserDbContext(session.userId, async (client) => {
        const tblRes = await client.query<{
          id: string;
          outlet_id: string;
          table_number: string;
          active_held_order_id: string | null;
        }>(
          `SELECT id, outlet_id, table_number, active_held_order_id
           FROM public.outlet_tables
           WHERE id = $1 AND business_id = $2
             AND ($3::uuid IS NULL OR outlet_id = $3::uuid)
           FOR UPDATE`,
          [body.tableId, session.businessId, scopedOutletId]
        );
        const tbl = tblRes.rows[0];
        if (!tbl) return null;

        let activeHeldId = tbl.active_held_order_id;
        if (!activeHeldId && (body.orderLabel || body.guestCount)) {
          const openShift = await client.query<{ id: string }>(
            "SELECT id FROM public.cashier_shifts WHERE business_id = $1 AND outlet_id = $2 AND cashier_id=$3 AND status = 'open' ORDER BY opened_at DESC LIMIT 1",
            [session.businessId, tbl.outlet_id, session.userId]
          );
          if (!openShift.rows[0]) {
            throw { code: "P0001", message: "Buka shift kasir di cabang ini terlebih dahulu sebelum membuka meja dengan data tamu." };
          }
          {
            const hRes = await client.query<{ id: string }>(
              `INSERT INTO public.held_orders
                 (business_id, outlet_id, shift_id, cashier_id, label, table_id, order_type, cart_snapshot, estimated_total)
               VALUES ($1, $2, $3, $4, $5, $6, 'dine_in', $7::jsonb, 0.00)
               RETURNING id`,
              [
                session.businessId,
                tbl.outlet_id,
                openShift.rows[0].id,
                session.userId,
                strField(body.orderLabel, 120) || `Meja ${tbl.table_number}`,
                tbl.id,
                JSON.stringify({ guestCount: Math.max(1, Number(body.guestCount) || 2), items: [] }),
              ]
            );
            activeHeldId = hRes.rows[0].id;
          }
        }

        const res = await client.query(
          `UPDATE public.outlet_tables
           SET status = $1, active_held_order_id = $2
           WHERE id = $3 AND business_id = $4
           RETURNING *`,
          [nextStatus, activeHeldId, tbl.id, session.businessId]
        );
        return res.rows[0];
      });
      if (!updated) return NextResponse.json({ error: "Meja tidak ditemukan." }, { status: 404 });
      return NextResponse.json({ data: updated });
    }

    if (body.action === "move_table") {
      if (!isUuid(body.fromTableId) || !isUuid(body.toTableId) || body.fromTableId === body.toTableId) {
        return NextResponse.json({ error: "Meja asal dan tujuan harus valid dan berbeda." }, { status: 400 });
      }
      const data = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query<{
          id: string;
          outlet_id: string;
          status: string;
          active_held_order_id: string | null;
        }>(
          `SELECT id, outlet_id, status, active_held_order_id
           FROM public.outlet_tables
           WHERE business_id = $1 AND id = ANY($2::uuid[])
             AND ($3::uuid IS NULL OR outlet_id = $3::uuid)
           FOR UPDATE`,
          [session.businessId, [body.fromTableId, body.toTableId], scopedOutletId]
        );
        const fromTbl = res.rows.find((r) => r.id === body.fromTableId);
        const toTbl = res.rows.find((r) => r.id === body.toTableId);
        if (!fromTbl || !toTbl || fromTbl.outlet_id !== toTbl.outlet_id) throw { code: "P0001", message: "Meja tidak ditemukan." };
        if (toTbl.status !== "available") throw { code: "P0001", message: "Meja tujuan harus dalam keadaan kosong." };

        if (fromTbl.active_held_order_id) {
          await client.query(
            "UPDATE public.held_orders SET table_id = $1 WHERE id = $2 AND business_id = $3",
            [toTbl.id, fromTbl.active_held_order_id, session.businessId]
          );
        }
        await client.query(
          "UPDATE public.outlet_tables SET status = $1, active_held_order_id = $2 WHERE id = $3",
          [fromTbl.status, fromTbl.active_held_order_id, toTbl.id]
        );
        await client.query(
          "UPDATE public.outlet_tables SET status = 'available', active_held_order_id = NULL WHERE id = $1",
          [fromTbl.id]
        );
        return { fromTableId: fromTbl.id, toTableId: toTbl.id };
      });
      return NextResponse.json({ data });
    }

    if (body.action === "merge_tables") {
      if (!isUuid(body.sourceTableId) || !isUuid(body.targetTableId) || body.sourceTableId === body.targetTableId) {
        return NextResponse.json({ error: "Meja sumber dan tujuan harus valid dan berbeda." }, { status: 400 });
      }
      const data = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query<{
          id: string;
          table_number: string;
          status: string;
          active_held_order_id: string | null;
          outlet_id: string;
          paid_invoice: string | null;
        }>(
          `SELECT ot.id, ot.outlet_id, ot.table_number, ot.status, ot.active_held_order_id,
                  NULLIF(ho.cart_snapshot->>'invoiceNumber', '') AS paid_invoice
           FROM public.outlet_tables ot
           LEFT JOIN public.held_orders ho ON ho.id = ot.active_held_order_id
           WHERE ot.business_id = $1 AND ot.id = ANY($2::uuid[])
             AND ($3::uuid IS NULL OR ot.outlet_id = $3::uuid)
           FOR UPDATE OF ot`,
          [session.businessId, [body.sourceTableId, body.targetTableId], scopedOutletId]
        );
        const src = res.rows.find((r) => r.id === body.sourceTableId);
        const tgt = res.rows.find((r) => r.id === body.targetTableId);
        if (!src || !tgt || src.outlet_id !== tgt.outlet_id) throw { code: "P0001", message: "Meja tidak ditemukan." };
        if (src.status === "available") throw { code: "P0001", message: "Meja sumber masih kosong, tidak ada yang digabung." };
        if (tgt.status === "available") {
          throw { code: "P0001", message: "Meja tujuan kosong. Gunakan fitur Pindah Meja, bukan Gabung." };
        }
        if (src.paid_invoice || tgt.paid_invoice) {
          throw { code: "P0001", message: "Meja yang tagihannya sudah dibayar tidak dapat digabung." };
        }

        if (src.active_held_order_id && tgt.active_held_order_id) {
          await client.query(
            `UPDATE public.held_orders t
             SET estimated_total = t.estimated_total + s.estimated_total,
                 label = t.label || ' + ' || $3,
                 cart_snapshot = jsonb_set(
                   CASE WHEN jsonb_typeof(t.cart_snapshot) = 'object' THEN t.cart_snapshot ELSE '{}'::jsonb END,
                   '{guestCount}',
                   to_jsonb(
                     COALESCE(NULLIF(t.cart_snapshot->>'guestCount', '')::int, 0)
                     + COALESCE(NULLIF(s.cart_snapshot->>'guestCount', '')::int, 0)
                   )
                 ),
                 updated_at = NOW()
             FROM public.held_orders s
             WHERE t.id = $1 AND s.id = $2 AND t.business_id = $4`,
            [tgt.active_held_order_id, src.active_held_order_id, src.table_number, session.businessId]
          );
          await client.query(
            "UPDATE public.held_orders SET archived_at = clock_timestamp() WHERE id = $1 AND business_id = $2",
            [src.active_held_order_id, session.businessId]
          );
        } else if (src.active_held_order_id && !tgt.active_held_order_id) {
          await client.query(
            "UPDATE public.held_orders SET table_id = $1 WHERE id = $2 AND business_id = $3",
            [tgt.id, src.active_held_order_id, session.businessId]
          );
          await client.query(
            "UPDATE public.outlet_tables SET active_held_order_id = $1 WHERE id = $2",
            [src.active_held_order_id, tgt.id]
          );
        }

        await client.query("UPDATE public.outlet_tables SET status = 'occupied' WHERE id = $1", [tgt.id]);
        await client.query(
          "UPDATE public.outlet_tables SET status = 'available', active_held_order_id = NULL WHERE id = $1",
          [src.id]
        );
        return { sourceTableId: src.id, targetTableId: tgt.id };
      });
      return NextResponse.json({ data });
    }

    if (body.action === "update_job") {
      if (!isUuid(body.jobId) || !JOB_STATUSES.includes(body.status as (typeof JOB_STATUSES)[number])) {
        return NextResponse.json({ error: "jobId dan status job valid wajib diisi." }, { status: 400 });
      }
      const status = body.status as (typeof JOB_STATUSES)[number];
      if (status === "cancelled") {
        return await submitAction(session, "cancel_job", body.jobId, strField(body.reason, 300));
      }
      const updated = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query(
          `UPDATE public.service_job_orders
           SET status = $1,
               assigned_staff_id = COALESCE($2, assigned_staff_id),
               completed_at = CASE WHEN $1 IN ('completed', 'picked_up') THEN COALESCE(completed_at, NOW()) ELSE completed_at END,
               wa_notified_at = CASE WHEN $3 = TRUE THEN NOW() ELSE wa_notified_at END
           WHERE id = $4 AND business_id = $5 AND status NOT IN ('cancelled','picked_up')
             AND ($6::uuid IS NULL OR outlet_id = $6::uuid)
           RETURNING *`,
          [
            status,
            isUuid(body.assignedStaffId) ? body.assignedStaffId : null,
            body.markWaNotified === true,
            body.jobId,
            session.businessId,
            scopedOutletId,
          ]
        );
        return res.rows[0] ?? null;
      });
      if (!updated) return NextResponse.json({ error: "Job jasa tidak ditemukan." }, { status: 404 });
      return NextResponse.json({ data: updated });
    }

    if (body.action === "delete_held_order" || body.action === "resume_held_order") {
      if (!isUuid(body.heldOrderId)) {
        return NextResponse.json({ error: "Pesanan tidak valid." }, { status: 400 });
      }
      if (body.action === "delete_held_order") {
        return await submitAction(session, "delete_held_order", body.heldOrderId, strField(body.reason, 300));
      }
      const data = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query(
          `UPDATE public.held_orders SET archived_at=clock_timestamp()
           WHERE id=$1 AND business_id=$2 AND cashier_id=$3 AND table_id IS NULL
             AND archived_at IS NULL AND ($4::uuid IS NULL OR outlet_id=$4)
           RETURNING id, outlet_id`,
          [body.heldOrderId, session.businessId, session.userId, scopedOutletId]
        );
        if (!res.rowCount) throw { code: "P0001", message: "Pesanan sudah diproses atau bukan milik Anda." };
        await client.query(
          `INSERT INTO public.audit_logs(business_id,actor_id,actor_role,action,entity_name,entity_id,new_data)
           VALUES($1,$2,$3,'HOLD_RESUMED','held_orders',$4,$5)`,
          [session.businessId,session.userId,session.role,body.heldOrderId,res.rows[0]]
        );
        return res.rows[0];
      });
      return NextResponse.json({ data });
    }

    if (body.action === "increment_reprint") {
      if (!isUuid(body.orderId)) {
        return NextResponse.json({ error: "orderId valid wajib diisi." }, { status: 400 });
      }
      const updated = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query<{ id: string; invoice_number: string; reprint_count: number }>(
          `UPDATE public.orders
           SET reprint_count = reprint_count + 1
           WHERE id = $1 AND business_id = $2
             AND ($3::uuid IS NULL OR outlet_id = $3::uuid)
           RETURNING id, invoice_number, reprint_count`,
          [body.orderId, session.businessId, scopedOutletId]
        );
        const ord = res.rows[0];
        if (!ord) return null;
        await client.query(
          `INSERT INTO public.audit_logs (business_id, actor_id, actor_role, action, entity_name, entity_id, new_data)
           VALUES ($1, $2, $3, 'RECEIPT_REPRINTED', 'orders', $4, $5::jsonb)`,
          [
            session.businessId,
            session.userId,
            session.role,
            ord.id,
            JSON.stringify({ invoice_number: ord.invoice_number, reprint_count: ord.reprint_count }),
          ]
        );
        return ord;
      });
      if (!updated) return NextResponse.json({ error: "Order tidak ditemukan." }, { status: 404 });
      return NextResponse.json({ data: updated });
    }

    if (body.action === "update_kds_status") {
      if (!isUuid(body.orderId) || !KDS_STATUSES.includes(body.kdsStatus as (typeof KDS_STATUSES)[number])) {
        return NextResponse.json({ error: "orderId dan kdsStatus valid wajib diisi." }, { status: 400 });
      }
      if (body.outletId != null && !isUuid(body.outletId)) {
        return NextResponse.json({ error: "Cabang tidak valid." }, { status: 400 });
      }
      const outletId = canSwitchOutlet ? body.outletId ?? null : scopedOutletId;
      if (!canSwitchOutlet && (!outletId || (body.outletId && body.outletId !== outletId))) {
        return NextResponse.json({ error: "Cabang tidak sesuai sesi." }, { status: 403 });
      }
      const status = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query(
          "SELECT public.advance_kds_status($1, $2, $3, $4) AS kds_status",
          [session.businessId, outletId, body.orderId, body.kdsStatus]
        );
        return res.rows[0].kds_status;
      });
      if (!status) return NextResponse.json({ error: "Tiket KDS tidak ditemukan." }, { status: 404 });
      if (status === "stale") {
        return NextResponse.json({ error: "Status tiket sudah berubah. Periksa kembali antrean." }, { status: 409 });
      }
      return NextResponse.json({ data: { id: body.orderId, kds_status: status } });
    }

    return NextResponse.json({ error: "Action tidak dikenali." }, { status: 400 });
  } catch (err) {
    return pgErrorResponse(err, "PATCH /api/pos/operations");
  }
}
