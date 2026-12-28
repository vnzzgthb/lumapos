import { NextResponse } from "next/server";
import { withUserDbContext } from "@/lib/db/pool";
import { isUuid, requireRole, readJson, pgErrorResponse, strField } from "@/lib/api/routeHelpers";
import { writeOutlet } from "@/lib/api/outletScope";
import { fail } from "@/lib/commerce";
import type { PoolClient } from "pg";

async function monthSummary(c: PoolClient, b: string, month: string) {
  const {
    rows: [summary],
  } = await c.query(
    `WITH entries AS (
        SELECT e.id,coalesce(sum(l.debit),0) debit,coalesce(sum(l.credit),0) credit,
          coalesce(sum(l.credit-l.debit) FILTER (WHERE a.code IN ('4101','4102','4103','4201','5101','6201') OR a.category='expense'),0) profit
        FROM public.journal_entries e LEFT JOIN public.journal_lines l ON l.journal_entry_id=e.id AND l.business_id=$1
        LEFT JOIN public.chart_of_accounts a ON a.business_id=$1 AND a.code=l.account_code
        WHERE e.business_id=$1 AND e.entry_date>=$2::date AND e.entry_date<$2::date+interval '1 month' GROUP BY e.id
     ) SELECT count(*)::int journals, coalesce(sum(debit),0) debit, coalesce(sum(credit),0) credit,
       coalesce(sum(profit),0) profit, count(*) FILTER (WHERE debit<>credit OR debit=0)::int exceptions,
       (SELECT count(*)::int FROM public.cashier_shifts WHERE business_id=$1 AND status='open'
         AND (opened_at AT TIME ZONE 'Asia/Jakarta')::date<$2::date+interval '1 month') shifts,
       ($2::date<date_trunc('month',now() AT TIME ZONE 'Asia/Jakarta')::date) past,
       EXISTS(SELECT FROM public.period_closures WHERE business_id=$1 AND month_start=$2::date) closed
       FROM entries`,
    [b, month + "-01"],
  );
  return summary;
}

function monthOK(raw: unknown): raw is string {
  return typeof raw === "string" && /^20\d{2}-(0[1-9]|1[0-2])$/.test(raw);
}
export async function GET(request: Request) {
  const auth = await requireRole(["owner", "co_owner_finance"]);
  if ("response" in auth) return auth.response;
  const { session: s } = auth;
  const q = new URL(request.url).searchParams;
  const outlet = q.get("outletId"),
    month = q.get("month");
  if ((outlet && !isUuid(outlet)) || !monthOK(month))
    return NextResponse.json({ error: "Filter tidak valid." }, { status: 400 });
  try {
    const data = await withUserDbContext(s.userId, async (c) => {
      const args = [s.businessId, outlet ? await writeOutlet(c, s, outlet) : null];
      const { rows: branches } = await c.query(
        `SELECT b.name,count(o.id)::int sales,coalesce(sum(o.net_amount),0) total,
          coalesce(sum(m.gross_profit),0) gross_profit,
          count(DISTINCT o.customer_id)::int members
         FROM public.outlets b LEFT JOIN public.orders o ON o.outlet_id=b.id AND o.business_id=b.business_id
         AND o.status='completed' AND o.created_at>=now()-interval '30 days'
         LEFT JOIN public.order_financial_metrics m ON m.order_id=o.id AND m.business_id=b.business_id
         WHERE b.business_id=$1 AND ($2::uuid IS NULL OR b.id=$2) AND b.is_active
         GROUP BY b.id ORDER BY total DESC,b.name`,
        args,
      );
      const { rows: stock } = await c.query(
        `WITH velocity AS (
          SELECT o.outlet_id,i.product_id,i.variant_id,sum(i.qty*i.conversion_factor) sold
          FROM public.orders o JOIN public.order_items i ON i.order_id=o.id AND i.business_id=$1
          WHERE o.business_id=$1 AND ($2::uuid IS NULL OR o.outlet_id=$2) AND o.status='completed'
            AND o.created_at>=now()-interval '30 days' GROUP BY 1,2,3
        ), forecast AS (
          SELECT o.name branch,concat_ws(' · ',p.name,v.variant_name) product,b.qty_on_hand qty,
            coalesce(x.sold,0) sold, CASE WHEN x.sold>0 THEN floor(greatest(b.qty_on_hand,0)*30/x.sold) END days,
            greatest(0,ceil(greatest(b.reorder_point,coalesce(x.sold,0)*14/30)-b.qty_on_hand)) restock
          FROM public.inventory_balances b JOIN public.products p ON p.id=b.product_id AND p.business_id=$1
          JOIN public.outlets o ON o.id=b.outlet_id AND o.is_active
          LEFT JOIN public.product_variants v ON v.id=b.variant_id
          LEFT JOIN velocity x ON x.outlet_id=b.outlet_id AND x.product_id=b.product_id
            AND x.variant_id IS NOT DISTINCT FROM b.variant_id
          WHERE b.business_id=$1 AND ($2::uuid IS NULL OR b.outlet_id=$2) AND p.track_inventory AND p.is_active
            AND (b.variant_id IS NULL OR v.is_active)
        ) SELECT * FROM forecast WHERE restock>0 OR sold=0 AND qty>0
          ORDER BY restock DESC,days,product LIMIT 40`,
        args,
      );
      const { rows: members } = await c.query(
        `SELECT c.name,c.points_balance points,count(*)::int visits,
          (now() AT TIME ZONE 'Asia/Jakarta')::date-(max(o.created_at) AT TIME ZONE 'Asia/Jakarta')::date inactive
         FROM public.customers c JOIN public.orders o ON c.id=o.customer_id AND o.business_id=c.business_id
         WHERE c.business_id=$1 AND NOT c.is_anonymized AND o.status='completed'
           AND ($2::uuid IS NULL OR o.outlet_id=$2) GROUP BY c.id
         HAVING max(o.created_at)<now()-interval '30 days' ORDER BY count(*) DESC,inactive DESC LIMIT 15`,
        args,
      );
      return {
        branches,
        stock,
        members,
        summary: !outlet && s.role === "owner" ? await monthSummary(c, s.businessId, month) : null,
      };
    });
    return NextResponse.json({ data });
  } catch (err) {
    return pgErrorResponse(err, "GET insights");
  }
}

export async function POST(request: Request) {
  const auth = await requireRole(["owner"]);
  if ("response" in auth) return auth.response;
  const { session: s } = auth;
  const body = await readJson(request);
  const month = body?.month,
    reason = strField(body?.reason, 240);
  if (
    !body ||
    !monthOK(month) ||
    body.confirm !== true ||
    (body.action !== "close" && body.action !== "reopen") ||
    reason.length < 5 ||
    body.outletId
  )
    return NextResponse.json(
      { error: "Konfirmasi bulan dan isi alasan untuk seluruh usaha." },
      { status: 400 },
    );
  try {
    const data = await withUserDbContext(s.userId, async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", ["period:" + s.businessId]);
      const summary = await monthSummary(c, s.businessId, month);
      const key = [s.businessId, month + "-01"];
      const closing = body.action === "close";
      if (!summary.past || closing === summary.closed) fail("Periksa kembali bulan dan status buku.");
      if (closing) {
        if (summary.exceptions || summary.shifts || !summary.journals)
          fail("Periksa shift dan keseimbangan jurnal.");
        if (body.debit !== summary.debit || body.journals !== summary.journals)
          fail("Jurnal berubah. Muat ulang ringkasan.");
        await c.query(
          "INSERT INTO public.period_closures(business_id,month_start,snapshot,closed_by) VALUES($1,$2,$3,$4)",
          [...key, summary, s.userId],
        );
      } else {
        await c.query("DELETE FROM public.period_closures WHERE business_id=$1 AND month_start=$2", key);
      }
      await c.query(
        `INSERT INTO public.audit_logs(business_id,actor_id,actor_role,action,entity_name,entity_id,new_data)
        VALUES($1,$2,'owner',$3,'period_closures',$4,$5)`,
        [s.businessId, s.userId, closing ? "period_close" : "period_reopen", month, { summary, reason }],
      );
      return { closed: closing };
    });
    return NextResponse.json({ data });
  } catch (err) {
    return pgErrorResponse(err, "POST insights");
  }
}
