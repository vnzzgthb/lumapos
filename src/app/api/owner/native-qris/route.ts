import { NextResponse } from "next/server";
import { withUserDbContext } from "@/lib/db/pool";
import { isUuid, pgErrorResponse, readJson, requireRole } from "@/lib/api/routeHelpers";
import { writeOutlet } from "@/lib/api/outletScope";
import { fail } from "@/lib/commerce";
import { inspectQris, convertQris, MAX_QRIS } from "@/lib/pos/nativeQris";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const auth = await requireRole(["owner"]);
  if ("response" in auth) return auth.response;
  const { session: s } = auth;
  const outletId = new URL(request.url).searchParams.get("outletId");
  if (!isUuid(outletId)) return NextResponse.json({ error: "Pilih satu cabang." }, { status: 400 });
  try {
    const data = await withUserDbContext(s.userId, async (c) => {
      const outlet = await writeOutlet(c, s, outletId);
      const args = [s.businessId, outlet];
      const {
        rows: [branch],
      } = await c.query(
        `SELECT o.name,o.qris_image_path AS image,n.payload,n.account_id AS "accountId",n.revision
         FROM public.outlets o LEFT JOIN public.native_qris n ON n.business_id=o.business_id AND n.outlet_id=o.id
         WHERE o.business_id=$1 AND o.id=$2`,
        args,
      );
      const { rows: accounts } = await c.query(
        `SELECT id,name,mdr_rate_pct,mdr_min_amount FROM public.financial_accounts WHERE business_id=$1 AND outlet_id=$2
         AND account_type='qris_settlement' AND coa_code='1104' AND is_active ORDER BY name`,
        args,
      );
      return { ...branch, accounts };
    });
    return NextResponse.json({ data }, { headers });
  } catch (err) {
    return pgErrorResponse(err, "GET native QRIS");
  }
}

export async function POST(request: Request) {
  const auth = await requireRole(["owner"]);
  if ("response" in auth) return auth.response;
  const { session: s } = auth;
  const body = await readJson(request);
  if (
    !body ||
    !isUuid(body.outletId) ||
    body.confirm !== true ||
    (body.action !== "activate" && body.action !== "disable") ||
    (body.revision !== null && !isUuid(body.revision))
  ) {
    return NextResponse.json({ error: "Periksa cabang dan konfirmasi pengaturan." }, { status: 400 });
  }
  const activate = body.action === "activate";
  const payload = body.payload;
  if (activate) {
    if (typeof payload !== "string" || !isUuid(body.accountId))
      return NextResponse.json({ error: "Pilih QRIS dan rekening cabang." }, { status: 400 });
    try {
      if (inspectQris(payload).nmid !== body.nmid) fail("Periksa NMID.");
      convertQris(payload, MAX_QRIS);
    } catch {
      return NextResponse.json({ error: "Data QRIS statis tidak valid." }, { status: 400 });
    }
  }
  try {
    await withUserDbContext(s.userId, async (c) => {
      const outlet = await writeOutlet(c, s, body.outletId);
      const args = [s.businessId, outlet];
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", ["native-qris:" + outlet]);
      const {
        rows: [prior],
      } = await c.query(
        "SELECT account_id,revision FROM public.native_qris WHERE business_id=$1 AND outlet_id=$2",
        args,
      );
      if ((prior?.revision ?? null) !== body.revision) fail("Pengaturan telah berubah. Muat ulang halaman.");
      if (activate) {
        const account = await c.query(
          `SELECT id FROM public.financial_accounts WHERE business_id=$1 AND outlet_id=$2
          AND id=$3 AND account_type='qris_settlement' AND coa_code='1104' AND is_active`,
          [...args, body.accountId],
        );
        if (!account.rowCount) fail("Gunakan rekening settlement QRIS 1104 aktif di cabang ini.");
        await c.query(
          `INSERT INTO public.native_qris(business_id,outlet_id,account_id,payload)
          VALUES($1,$2,$3,$4) ON CONFLICT(outlet_id) DO UPDATE SET
          account_id=excluded.account_id,payload=excluded.payload,revision=gen_random_uuid(),updated_at=now()`,
          [...args, body.accountId, payload],
        );
      } else {
        if (!prior) fail("QRIS nominal tidak aktif.");
        await c.query("DELETE FROM public.native_qris WHERE business_id=$1 AND outlet_id=$2", args);
      }
      await c.query(
        `INSERT INTO public.audit_logs(business_id,actor_id,actor_role,action,entity_name,entity_id,new_data)
         VALUES($1,$2,'owner',$3,'native_qris',$4,$5)`,
        [
          s.businessId,
          s.userId,
          activate ? "QRIS_ACTIVATE" : "QRIS_DISABLE",
          outlet,
          { accountId: activate ? body.accountId : prior.account_id },
        ],
      );
    });
    return NextResponse.json({ data: { active: activate } }, { headers });
  } catch (err) {
    return pgErrorResponse(err, "POST native QRIS");
  }
}
