import { NextResponse } from "next/server";
import { readJson, requireRole } from "@/lib/api/routeHelpers";
import { withPlatformTransaction } from "@/lib/db/pool";
import { subscriberAddress } from "@/lib/platform/mail";

export async function GET(request: Request) {
  const auth = await requireRole(["owner"]);
  if ("response" in auth) return auth.response;
  const { session } = auth;
  if (session.isPlatformAdmin || session.renewalOnly || process.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW === "true")
    return NextResponse.json({ error: "Khusus pemilik dengan langganan aktif." }, { status: 403 });
  const write = request.method === "POST";
  const body = write ? await readJson(request, 512) : null;
  if (write && typeof body?.enabled !== "boolean")
    return NextResponse.json({ error: "Pilihan tidak valid." }, { status: 400 });
  return withPlatformTransaction(session.userId, async client => {
    const { rows: [w] } = await client.query(`SELECT w.id,lower(w.email) AS email
      FROM public.platform_owner_whitelist w JOIN public.businesses b ON b.owner_user_id=w.user_id
      JOIN public.app_users u ON u.id=w.user_id AND lower(u.email)=lower(w.email)
      WHERE b.id=$1 AND w.user_id=$2 AND w.status='active' AND w.deleted_at IS NULL
      AND (w.expires_at IS NULL OR w.expires_at>now()) ${write ? "FOR UPDATE OF w" : ""}`,
      [session.businessId, session.userId]);
    if (!w || !subscriberAddress(w.email)) return NextResponse.json({ data: null }, { status: write ? 403 : 200 });
    if (body?.enabled === true) {
      await client.query(`INSERT INTO public.platform_promo_preferences AS p(license_id,recipient) VALUES($1,$2)
        ON CONFLICT(license_id) DO UPDATE SET recipient=excluded.recipient,token=gen_random_uuid(),
        opted_in_at=now(),opted_out_at=NULL WHERE p.opted_out_at IS NOT NULL OR p.recipient<>excluded.recipient`, [w.id,w.email]);
    } else if (body?.enabled === false) {
      await client.query("UPDATE public.platform_promo_preferences SET opted_out_at=now() WHERE license_id=$1 AND opted_out_at IS NULL", [w.id]);
    }
    const { rowCount } = await client.query(`SELECT FROM public.platform_promo_preferences
      WHERE license_id=$1 AND recipient=$2 AND opted_out_at IS NULL`, [w.id,w.email]);
    return NextResponse.json({ data: { enabled: !!rowCount } }, { headers: { "Cache-Control": "private, no-store" } });
  });
}
export const POST = GET;
