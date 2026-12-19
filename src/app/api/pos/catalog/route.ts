import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { withUserDbContext } from "@/lib/db/pool";

export async function GET(request: Request) {
  const session = await getServerSession();
  if (!session?.businessId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const outletId = new URL(request.url).searchParams.get("outletId") || session.outletId;
  if (!outletId) {
    return NextResponse.json({ error: "outletId wajib diisi" }, { status: 400 });
  }
  try {
    const data = await withUserDbContext(session.userId, async (client) => {
      const res = await client.query("SELECT public.get_pos_catalog($1, $2) AS catalog", [
        session.businessId,
        outletId,
      ]);
      return res.rows[0]?.catalog ?? [];
    });
    return NextResponse.json({ data });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
