import { NextResponse } from "next/server";
import type { PoolClient } from "pg";
import { withUserDbContext } from "@/lib/db/pool";
import { writeOutlet } from "@/lib/api/outletScope";
import { isUuid, pgErrorResponse, readJson, requireRole } from "@/lib/api/routeHelpers";

// One snapshot across all periods. Keep BIGINT IDs and currency as strings.
async function review(client: PoolClient, businessId: string, outletId: string) {
  const { rows } = await client.query(
    `WITH stock AS (
       SELECT coalesce(sum(i.stock_value),0) AS value,
         bool_or(i.check_layers OR (i.qty_on_hand<>0 AND
           (NOT p.is_active OR NOT p.track_inventory OR p.product_type='service'))) AS uncertain
       FROM public.inventory_valued i JOIN public.products p ON p.id=i.product_id AND p.business_id=i.business_id
       WHERE i.business_id=$1 AND i.outlet_id=$2
     ), ledger AS (
       SELECT coalesce(sum(l.debit-l.credit) FILTER (WHERE e.outlet_id=$2),0) AS balance,
         bool_or(e.reference_type='manual' OR e.outlet_id IS NULL OR
           (e.reference_type IN ('initial_stock','quick_restock','stock_correction')
             AND e.stock_movement_id IS NULL)) AS ambiguous
       FROM public.journal_entries e JOIN public.journal_lines l
         ON l.journal_entry_id=e.id AND l.business_id=e.business_id AND l.account_code='1201'
       WHERE e.business_id=$1 AND (e.outlet_id=$2 OR e.outlet_id IS NULL)
     ), missing AS (
       SELECT m.id,m.reference_type AS kind, m.product_id,m.variant_id,m.qty_change,m.unit_cost,
         round(m.qty_change*m.unit_cost,2) AS amount,
         (m.created_at AT TIME ZONE 'Asia/Jakarta')::date AS day
       FROM public.stock_movements m
       WHERE m.business_id=$1 AND m.outlet_id=$2 AND m.qty_change>0 AND m.unit_cost>0
         AND round(m.qty_change*m.unit_cost,2)>0
         AND ((m.reference_type='initial_stock' AND m.movement_type='initial')
           OR (m.reference_type='quick_restock' AND m.movement_type='adjustment_in'))
         AND NOT EXISTS (SELECT FROM public.journal_entries j
           WHERE j.business_id=$1 AND j.stock_movement_id=m.id)
     ), totals AS (
       SELECT count(*)::int AS pending, coalesce(sum(amount),0) AS expected FROM missing
     )
     SELECT value, balance, value-balance AS gap, pending, expected,
       coalesce(uncertain,false) AS uncertain, coalesce(ambiguous,false) AS ambiguous,
       (value-balance=expected AND pending>0 AND uncertain IS NOT TRUE AND ambiguous IS NOT TRUE) AS eligible,
       m.id::text AS movement, m.kind, m.amount, m.day::text, m.qty_change AS qty, m.unit_cost AS cost,
       concat_ws(' · ',p.name,v.variant_name) AS product
     FROM stock CROSS JOIN ledger CROSS JOIN totals
     LEFT JOIN (SELECT * FROM missing ORDER BY id LIMIT 1) m ON true
     LEFT JOIN public.products p ON p.id=m.product_id AND p.business_id=$1
     LEFT JOIN public.product_variants v ON v.id=m.variant_id AND v.business_id=$1`,
    [businessId, outletId]
  );
  return rows[0];
}

export async function GET(request: Request) {
  const auth = await requireRole(["owner"]);
  if ("response" in auth) return auth.response;
  const { session } = auth;
  const outlet = new URL(request.url).searchParams.get("outletId");
  if (!isUuid(outlet)) return NextResponse.json({ error: "Pilih satu cabang." }, { status: 400 });
  try {
    const data = await withUserDbContext(session.userId, async client =>
      review(client, session.businessId, await writeOutlet(client, session, outlet)));
    return NextResponse.json({ data });
  } catch (err) {
    return pgErrorResponse(err, "GET /api/owner/stock-review");
  }
}

export async function POST(request: Request) {
  const auth = await requireRole(["owner"]);
  if ("response" in auth) return auth.response;
  const { session } = auth;
  const body = await readJson(request);
  if (!body || !isUuid(body.outletId) || typeof body.movement !== "string" ||
      typeof body.amount !== "string" || (body.source !== "capital" && body.source !== "surplus") || body.confirm !== true) {
    return NextResponse.json({ error: "Periksa cabang, mutasi dan sumber barang." }, { status: 400 });
  }
  try {
    const data = await withUserDbContext(session.userId, async client => {
      const outlet = await writeOutlet(client, session, body.outletId);
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", ["review:" + outlet]);
      const current = await review(client, session.businessId, outlet);
      if (!current.eligible || current.movement !== body.movement || current.amount !== body.amount ||
          (current.kind === "initial_stock" && body.source !== "capital")) return null;
      const { rows } = await client.query("SELECT public.post_stock_receipt($1,$2::bigint,$3,true) AS id",
        [session.businessId, current.movement, body.source]);
      return rows[0];
    });
    if (!data) return NextResponse.json({ error: "Saldo atau sumber tidak sesuai. Periksa kembali mutasi." }, { status: 409 });
    return NextResponse.json({ data }, { status: 201 });
  } catch (err) {
    return pgErrorResponse(err, "POST /api/owner/stock-review");
  }
}
