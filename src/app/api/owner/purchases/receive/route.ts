import { NextResponse } from "next/server";
import { withUserDbContext } from "@/lib/db/pool";
import {
  isUuid,
  parseDecimal,
  pgErrorResponse,
  readJson,
  requireRole,
} from "@/lib/api/routeHelpers";

const RECEIVE_ROLES = ["owner", "co_owner_finance", "warehouse_staff"] as const;

export async function POST(request: Request) {
  const auth = await requireRole(RECEIVE_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;

  const body = await readJson(request);
  if (!body || !isUuid(body.poId)) {
    return NextResponse.json({ error: "poId valid wajib diisi." }, { status: 400 });
  }

  const landedCost = parseDecimal(body.landedCost ?? 0);
  if (!landedCost) {
    return NextResponse.json({ error: "landedCost tidak valid." }, { status: 400 });
  }
  const financialAccountId = isUuid(body.financialAccountId) ? body.financialAccountId : null;
  if (body.financialAccountId && !financialAccountId) {
    return NextResponse.json({ error: "financialAccountId tidak valid." }, { status: 400 });
  }

  try {
    const data = await withUserDbContext(session.userId, async (client) => {
      // Verify tenant ownership before invoking SECURITY DEFINER RPC.
      const poCheck = await client.query<{ id: string; outlet_id: string; payment_type: string }>(
        "SELECT id, outlet_id, payment_type FROM public.purchase_orders WHERE id = $1 AND business_id = $2",
        [body.poId, session.businessId]
      );
      const poRow = poCheck.rows[0];
      if (!poRow) {
        throw { code: "P0001", message: "Purchase Order tidak ditemukan." };
      }
      if (
        session.role === "warehouse_staff" &&
        session.outletId &&
        poRow.outlet_id !== session.outletId
      ) {
        throw { code: "P0001", message: "Staf gudang hanya dapat menerima PO milik cabangnya sendiri." };
      }
      if (financialAccountId) {
        const accCheck = await client.query<{ id: string; outlet_id: string | null }>(
          "SELECT id, outlet_id FROM public.financial_accounts WHERE id = $1 AND business_id = $2 AND is_active = TRUE",
          [financialAccountId, session.businessId]
        );
        const accRow = accCheck.rows[0];
        if (!accRow) {
          throw { code: "P0001", message: "Rekening pembayaran tidak ditemukan atau tidak aktif." };
        }
        if (accRow.outlet_id && accRow.outlet_id !== poRow.outlet_id) {
          throw {
            code: "P0001",
            message: "Rekening pembayaran harus milik cabang yang sama dengan Purchase Order.",
          };
        }
      }

      const res = await client.query(
        "SELECT public.receive_purchase_order($1, $2, $3) AS result",
        [body.poId, landedCost.toFixed(2), financialAccountId]
      );
      return res.rows[0]?.result;
    });

    return NextResponse.json({ data });
  } catch (err) {
    return pgErrorResponse(err, "POST /api/owner/purchases/receive");
  }
}
