import { NextResponse } from "next/server";
import { requireRole } from "@/lib/api/routeHelpers";
import { withUserDbContext } from "@/lib/db/pool";

const CHECKOUT_ROLES = ["owner", "outlet_manager", "cashier"] as const;

export async function POST(request: Request) {
  const auth = await requireRole(CHECKOUT_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;
  try {
    const payload = await request.json();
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
      const res = await client.query("SELECT public.process_pos_checkout($1::jsonb) AS result", [
        JSON.stringify(payload),
      ]);
      const checkoutResult = res.rows[0]?.result as
        | { net_amount?: number | string; invoice_number?: string; idempotent_replay?: boolean }
        | undefined;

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
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}
