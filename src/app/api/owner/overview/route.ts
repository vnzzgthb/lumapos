import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { withUserDbContext } from "@/lib/db/pool";

export async function GET(request: Request) {
  const session = await getServerSession();
  if (!session?.businessId || !["owner", "co_owner_finance"].includes(session.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const { searchParams } = new URL(request.url);
  const outletId = searchParams.get("outletId") || null;
  const startDate = searchParams.get("startDate") || null;
  const endDate = searchParams.get("endDate") || null;

  try {
    const data = await withUserDbContext(session.userId, async (client) => {
      const res = await client.query(
        "SELECT public.get_owner_dashboard_overview($1, $2, COALESCE($3::date, CURRENT_DATE - 6), COALESCE($4::date, CURRENT_DATE)) AS overview",
        [session.businessId, outletId, startDate, endDate]
      );
      return res.rows[0]?.overview;
    });
    return NextResponse.json({ data });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
