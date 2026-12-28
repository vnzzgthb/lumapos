import { NextResponse } from "next/server";
import { requireRole } from "@/lib/api/routeHelpers";
import { withUserDbContext } from "@/lib/db/pool";

export async function GET() {
  const auth = await requireRole(["owner"]);
  if ("response" in auth) return auth.response;
  const { userId, businessId } = auth.session;
  const result = await withUserDbContext(userId, client =>
    client.query("SELECT public.owner_subscription($1) AS subscription", [businessId]));
  return NextResponse.json({ data: result.rows[0].subscription }, { headers: { "Cache-Control": "private, no-store" } });
}
