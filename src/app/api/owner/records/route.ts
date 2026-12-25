import { NextResponse } from "next/server";
import { withUserDbContext } from "@/lib/db/pool";
import { isUuid, pgErrorResponse, readJson, requireRole, strField } from "@/lib/api/routeHelpers";

export async function GET(request: Request) {
  const auth = await requireRole(["owner"]);
  if ("response" in auth) return auth.response;
  const { session } = auth;
  const branch = new URL(request.url).searchParams.get("outletId");
  if (branch && !isUuid(branch)) return NextResponse.json({ error: "Cabang tidak valid." }, { status: 400 });
  try {
    const data = await withUserDbContext(session.userId, async (client) => {
      const archive = await client.query(
        `SELECT 'customer' AS kind,id,name FROM public.customers WHERE business_id=$1 AND archived_at IS NOT NULL AND NOT is_anonymized
         UNION ALL SELECT 'voucher',id,code FROM public.vouchers WHERE business_id=$1 AND archived_at IS NOT NULL
         UNION ALL SELECT 'supplier',id,name FROM public.suppliers WHERE business_id=$1 AND NOT is_active
         UNION ALL SELECT 'category',id,name FROM public.categories WHERE business_id=$1 AND NOT is_active
         UNION ALL SELECT 'account',f.id,f.name || ' · ' || COALESCE(o.name,'Pusat')
           FROM public.financial_accounts f LEFT JOIN public.outlets o ON o.id=f.outlet_id AND o.business_id=f.business_id
           WHERE f.business_id=$1 AND NOT f.is_active AND ($2::uuid IS NULL OR f.outlet_id=$2)
         ORDER BY kind,name,id`, [session.businessId, branch || null]);
      return archive.rows;
    });
    return NextResponse.json({ data });
  } catch (err) {
    return pgErrorResponse(err, "GET /api/owner/records");
  }
}

export async function POST(request: Request) {
  const auth = await requireRole(["owner"]);
  if ("response" in auth) return auth.response;
  const { session } = auth;
  const body = await readJson(request);
  const reason = strField(body?.reason, 300);
  if (!body || !isUuid(body.id) || !reason || typeof body.restore !== "boolean" ||
      typeof body.kind !== "string" || (body.outletId && !isUuid(body.outletId))) {
    return NextResponse.json({ error: "Data dan alasan wajib valid." }, { status: 400 });
  }
  try {
    const data = await withUserDbContext(session.userId, async (client) => {
      if (body.kind === "account") {
        const fresh = await client.query(
          `SELECT id FROM public.active_sessions WHERE id=$1 AND user_id=$2 AND business_id=$3
             AND NOT is_revoked AND created_at >= now() - interval '15 minutes'`,
          [session.sessionId,session.userId,session.businessId]);
        if (!fresh.rowCount) throw { code: "P0001", message: "Masuk ulang untuk mengubah arsip rekening. Konfirmasi berlaku 15 menit." };
      }
      const result = await client.query("SELECT public.change_owner_record($1,$2,$3,$4,$5,$6) AS data",
        [session.businessId,body.kind,body.id,body.restore,reason,body.outletId || null]);
      return result.rows[0].data;
    });
    return NextResponse.json({ data });
  } catch (err) {
    return pgErrorResponse(err, "POST /api/owner/records");
  }
}
