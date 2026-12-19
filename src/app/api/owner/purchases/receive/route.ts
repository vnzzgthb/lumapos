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
      const poCheck = await client.query(
        "SELECT id FROM public.purchase_orders WHERE id = $1 AND business_id = $2",
        [body.poId, session.businessId]
      );
      if (poCheck.rowCount === 0) {
        throw { code: "P0001", message: "Purchase Order tidak ditemukan." };
      }
      if (financialAccountId) {
        const accCheck = await client.query(
          "SELECT id FROM public.financial_accounts WHERE id = $1 AND business_id = $2",
          [financialAccountId, session.businessId]
        );
        if (accCheck.rowCount === 0) {
          throw { code: "P0001", message: "Rekening pembayaran tidak ditemukan." };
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
