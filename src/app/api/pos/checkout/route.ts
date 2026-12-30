import Decimal from "decimal.js";
import { NextResponse } from "next/server";
import { pgErrorResponse, readJson, requireRole } from "@/lib/api/routeHelpers";
import { withUserDbContext } from "@/lib/db/pool";

class CheckoutConflict extends Error {}

const CHECKOUT_ROLES = ["owner", "outlet_manager", "cashier"] as const;

export async function POST(request: Request) {
  const auth = await requireRole(CHECKOUT_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;
  try {
    const payload = await readJson(request);
    if (!payload) return NextResponse.json({ error: "Data transaksi tidak valid." }, { status: 400 });
    // Metadata rekonsiliasi tidak boleh mengubah fingerprint pesanan asli.
    const check = payload.offline_check as {cashier_id?: unknown; verify_only?: boolean; net_amount: string | number} | undefined;
    if (check != null && (typeof check !== "object" || Array.isArray(check) ||
        (check.verify_only !== undefined && typeof check.verify_only !== "boolean") ||
        !["number", "string"].includes(typeof check.net_amount))) {
      return NextResponse.json({ error: "Data konfirmasi nota tidak valid." }, { status: 400 });
    }
    if (check) {
      if (check.cashier_id !== session.userId || payload.business_id !== session.businessId) {
        return NextResponse.json({ error: "Masuk kembali dengan akun kasir asal." }, { status: 403 });
      }
      delete payload.offline_check;
    }
    // Kunci business_id & outlet_id di server dan bersihkan field sensitif (anti-bypass diskon/konversi)
    if (payload && typeof payload === "object") {
      payload.business_id = session.businessId;
      if (session.role !== "owner" && session.outletId) {
        if (payload.outlet_id && payload.outlet_id !== session.outletId) {
          return NextResponse.json({ error: "Cabang transaksi berbeda dari penugasan aktif." }, { status: 403 });
        }
        payload.outlet_id = session.outletId;
      }
      if (Array.isArray(payload.items)) {
        payload.items = payload.items.map((item: Record<string, unknown>) => {
          if (!item || typeof item !== "object") return item;
          const clean = { ...item };
          delete clean.approved_override;
          return clean;
        });
      }
    }
    const result = await withUserDbContext(session.userId, async (client) => {
      if (check?.verify_only) {
        // An interrupted electronic payment may only retrieve an existing order.
        const existing = await client.query(
          `SELECT 1 FROM public.orders WHERE idempotency_key=$1 AND business_id=$2
            AND outlet_id=$3 AND cashier_id=$4 AND shift_id=$5`,
          [payload.idempotency_key, session.businessId, payload.outlet_id, session.userId, payload.shift_id]
        );
        if (!existing.rowCount) throw new CheckoutConflict("Nota belum ditemukan. Periksa mutasi pembayaran dan riwayat sebelum memproses ulang.");
      }
      const payments: Record<string, unknown>[] = Array.isArray(payload?.payments) ? payload.payments : [];
      const qr = payments.filter(p => p?.method === "qris");
      const native = payload?.native_qris_revision;
      if (!check?.verify_only && (qr.length || native)) {
        const { rows: [config] } = await client.query(
          `SELECT revision,account_id FROM public.native_qris
           WHERE business_id=$1 AND outlet_id=$2`,
          [session.businessId, payload.outlet_id]
        );
        if (native || config) {
          if (!config || config.revision !== native || qr.length !== 1 ||
              config.account_id !== qr[0].financial_account_id || qr[0].surcharge_pct ||
              typeof qr[0].amount !== "number" || !Number.isSafeInteger(qr[0].amount) ||
              qr[0].amount < 1 || qr[0].amount > 10_000_000) {
            throw new CheckoutConflict("Pengaturan atau nominal QRIS tidak sesuai. Periksa mutasi sebelum memuat ulang.");
          }
        }
      }
      const res = await client.query("SELECT public.process_pos_checkout($1::jsonb) AS result", [
        JSON.stringify(payload),
      ]);
      const checkoutResult = res.rows[0]?.result as
        | { net_amount?: number | string; invoice_number?: string; idempotent_replay?: boolean }
        | undefined;

      if (!checkoutResult?.invoice_number || (check?.verify_only && !checkoutResult.idempotent_replay)) {
        throw new CheckoutConflict("Konfirmasi nota belum tersedia.");
      }
      if (native && !check?.verify_only) {
        const paid = payments.reduce((sum, p) => sum.plus(String(p.amount)), new Decimal(0));
        if (!paid.eq(checkoutResult.net_amount ?? "NaN")) {
          throw new CheckoutConflict("Tagihan berubah. Periksa mutasi QRIS sebelum memproses ulang.");
        }
      }
      if (check && !new Decimal(checkoutResult.net_amount ?? "NaN").equals(check.net_amount)) {
        // Throw inside the transaction to roll back stock, payments and journal together.
        throw new CheckoutConflict("Total server berbeda dari nota sementara. Periksa harga, pajak dan promo.");
      }

      // Jika transaksi Dine-In memilih meja kosong, otomatis tandai meja Terisi di Denah Meja
      const tableNum =
        typeof payload?.table_number === "string" ? payload.table_number.trim() : "";
      if (
        !checkoutResult?.idempotent_replay &&
        payload?.order_type === "dine_in" &&
        tableNum &&
        payload?.business_id &&
        payload?.outlet_id &&
        payload?.shift_id
      ) {
        const tblRes = await client.query<{
          id: string;
          status: string;
          active_held_order_id: string | null;
        }>(
          `SELECT id, status, active_held_order_id FROM public.outlet_tables
           WHERE business_id = $1 AND outlet_id = $2 AND LOWER(table_number) = LOWER($3)
           LIMIT 1`,
          [payload.business_id, payload.outlet_id, tableNum]
        );
        const tbl = tblRes.rows[0];
        if (tbl && tbl.status === "available") {
          const guestName =
            typeof payload?.dine_in_guest_name === "string" && payload.dine_in_guest_name.trim()
              ? payload.dine_in_guest_name.trim().slice(0, 80)
              : `Meja ${tableNum}`;
          const guestCountRaw = Number(payload?.dine_in_guest_count ?? 2);
          const guestCount =
            Number.isFinite(guestCountRaw) && guestCountRaw >= 1
              ? Math.min(50, Math.round(guestCountRaw))
              : 2;
          const estTotal = Number(checkoutResult?.net_amount ?? 0);

          const held = await client.query<{ id: string }>(
            `INSERT INTO public.held_orders
               (business_id, outlet_id, shift_id, cashier_id, label, table_id, order_type, cart_snapshot, estimated_total)
             VALUES ($1, $2, $3, $4, $5, $6, 'dine_in', $7::jsonb, $8)
             RETURNING id`,
            [
              payload.business_id,
              payload.outlet_id,
              payload.shift_id,
              session.userId,
              guestName,
              tbl.id,
              JSON.stringify({
                guestCount,
                invoiceNumber: checkoutResult?.invoice_number ?? null,
              }),
              Number.isFinite(estTotal) ? estTotal.toFixed(2) : "0.00",
            ]
          );
          await client.query(
            `UPDATE public.outlet_tables
             SET status = 'occupied', active_held_order_id = $1
             WHERE id = $2 AND business_id = $3`,
            [held.rows[0].id, tbl.id, payload.business_id]
          );
        } else if (tbl && (tbl.status === "occupied" || tbl.status === "awaiting_payment")) {
          // Pelunasan bill meja yang sudah dibuka di Denah Meja -> tandai Lunas (simpan invoiceNumber & reset ke occupied)
          const estTotal = Number(checkoutResult?.net_amount ?? 0);
          if (tbl.active_held_order_id) {
            await client.query(
              `UPDATE public.held_orders
               SET estimated_total = $1,
                   cart_snapshot = CASE
                     WHEN jsonb_typeof(cart_snapshot) = 'object' THEN
                       cart_snapshot || jsonb_build_object('invoiceNumber', $2::text)
                     ELSE
                       jsonb_build_object('guestCount', 2, 'invoiceNumber', $2::text)
                   END
               WHERE id = $3 AND business_id = $4`,
              [
                Number.isFinite(estTotal) ? estTotal.toFixed(2) : "0.00",
                checkoutResult?.invoice_number ?? null,
                tbl.active_held_order_id,
                payload.business_id,
              ]
            );
          }
          if (tbl.status === "awaiting_payment") {
            await client.query(
              `UPDATE public.outlet_tables SET status = 'occupied' WHERE id = $1 AND business_id = $2`,
              [tbl.id, payload.business_id]
            );
          }
        }
      }

      return checkoutResult;
    });
    return NextResponse.json({ data: result });
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code && /^(08|40|53|55|57|58|ECONN|ETIMEDOUT)/.test(code)) {
      return NextResponse.json({ error: "Database sementara tidak tersedia." }, { status: 503 });
    }
    if (err instanceof CheckoutConflict) return NextResponse.json({ error: err.message }, { status: 400 });
    return pgErrorResponse(err, "POST /api/pos/checkout");
  }
}
