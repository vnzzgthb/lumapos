import { NextResponse } from "next/server";
import { requireRole } from "@/lib/api/routeHelpers";
import { withUserDbContext } from "@/lib/db/pool";

const POS_ROLES = ["owner", "outlet_manager", "cashier"] as const;

export async function POST(request: Request) {
  const auth = await requireRole(POS_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;
  try {
    const body = await request.json();
    if (body.action === "open") {
      const targetOutletId =
        session.role === "owner" && body.outletId ? body.outletId : session.outletId;
      const data = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query(
          "SELECT * FROM public.open_cashier_shift($1, $2, $3, $4::jsonb, $5, $6, $7)",
          [
            session.businessId,
            targetOutletId,
            body.openingCash,
            body.denominations ? JSON.stringify(body.denominations) : null,
            body.selfiePath ?? null,
            body.lat ?? null,
            body.lng ?? null,
          ]
        );
        return res.rows[0];
      });
      return NextResponse.json({ data });
    }

    if (body.action === "close_blind") {
      const data = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query(
          "SELECT public.close_shift_blind($1, $2, $3::jsonb, $4) AS result",
          [
            body.shiftId,
            body.actualCash,
            body.denominations ? JSON.stringify(body.denominations) : null,
            body.notes ?? null,
          ]
        );
        return res.rows[0]?.result;
      });
      return NextResponse.json({ data });
    }

    return NextResponse.json({ error: "Action tidak dikenali" }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}
