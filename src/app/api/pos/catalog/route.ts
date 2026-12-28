import { NextResponse } from "next/server";
import { requireRole } from "@/lib/api/routeHelpers";
import { withUserDbContext } from "@/lib/db/pool";

const POS_ROLES = ["owner", "co_owner_finance", "outlet_manager", "cashier"] as const;

export async function GET(request: Request) {
  const auth = await requireRole(POS_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;
  const canSwitchOutlet = session.role === "owner" || session.role === "co_owner_finance";
  const reqOutlet = new URL(request.url).searchParams.get("outletId");
  const outletId = canSwitchOutlet && reqOutlet ? reqOutlet : session.outletId;
  if (!outletId) {
    return NextResponse.json({ error: "outletId wajib diisi" }, { status: 400 });
  }
  try {
    const catalog = await withUserDbContext(session.userId, async (client) => {
      const { rows } = await client.query<{ catalog: string }>(
        "SELECT public.pos_catalog_json($1,$2)::text AS catalog",
        [session.businessId, outletId]
      );
      return rows[0].catalog;
    });
    // PostgreSQL generated the JSON. Keep the original response envelope without a second parse/stringify.
    return new NextResponse(`{"data":${catalog}}`, {
      headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store" },
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
