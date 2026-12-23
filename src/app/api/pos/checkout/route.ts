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
    // Kunci business_id & outlet_id di server agar kasir cabang A tidak bisa transaksi ke cabang B
    if (payload && typeof payload === "object") {
      payload.business_id = session.businessId;
      if (session.role !== "owner" && session.outletId) {
        payload.outlet_id = session.outletId;
      }
    }
    const result = await withUserDbContext(session.userId, async (client) => {
      const res = await client.query("SELECT public.process_pos_checkout($1::jsonb) AS result", [
        JSON.stringify(payload),
      ]);
      const checkoutResult = res.rows[0]?.result as
        | { net_amount?: number | string; invoice_number?: string }
        | undefined;

      // Jika transaksi Dine-In memilih meja kosong, otomatis tandai meja Terisi di Denah Meja
      const tableNum =
        typeof payload?.table_number === "string" ? payload.table_number.trim() : "";
      if (
        payload?.order_type === "dine_in" &&
        tableNum &&
        payload?.business_id &&
        payload?.outlet_id &&
        payload?.shift_id
      ) {
        const tblRes = await client.query<{ id: string; status: string }>(
          `SELECT id, status FROM public.outlet_tables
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
        }
      }

      return checkoutResult;
    });
    return NextResponse.json({ data: result });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}
