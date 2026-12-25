import { NextResponse } from "next/server";
import { withUserDbContext } from "@/lib/db/pool";
import { isDateStr, isUuid, pgErrorResponse, requireRole } from "@/lib/api/routeHelpers";

export async function GET(request: Request) {
  const auth = await requireRole(["owner", "co_owner_finance"]);
  if ("response" in auth) return auth.response;
  const { session } = auth;
  const params = new URL(request.url).searchParams;
  const start = params.get("startDate");
  const end = params.get("endDate");
  const outlet = params.get("outletId");
  const page = Number(params.get("page") ?? 1);
  if (!isDateStr(start) || !isDateStr(end) || (outlet !== null && !isUuid(outlet)) ||
      !Number.isSafeInteger(page) || page < 1) {
    return NextResponse.json({ error: "Periode, cabang atau halaman tidak valid." }, { status: 400 });
  }

  try {
    const { rows } = await withUserDbContext(session.userId, (client) => client.query(
      `WITH shifts AS (
         SELECT cs.*, COUNT(*) OVER ()::int AS total
         FROM public.cashier_shifts cs
         WHERE cs.business_id = $1 AND ($4::uuid IS NULL OR cs.outlet_id = $4)
           AND COALESCE(cs.closed_at,cs.opened_at) >= (LEAST($2::date,$3::date)::timestamp AT TIME ZONE 'Asia/Jakarta')
           AND COALESCE(cs.closed_at,cs.opened_at) < ((GREATEST($2::date,$3::date)+1)::timestamp AT TIME ZONE 'Asia/Jakarta')
         ORDER BY COALESCE(cs.closed_at,cs.opened_at) DESC, cs.id DESC
         LIMIT 50 OFFSET ($5::bigint - 1) * 50
       )
       SELECT s.id, s.total, s.status, s.opened_at, s.closed_at, o.name AS outlet_name,
              COALESCE(up.full_name,au.full_name,au.email,'Kasir') AS cashier_name,
              s.opening_cash, s.expected_cash, s.actual_cash, s.cash_variance,
              sales.orders, sales.cash, sales.non_cash, sales.kasbon,
              sales.void_cash + legacy.refund AS refund, logs.cash_in, logs.petty, logs.cash_drop
       FROM shifts s
       JOIN public.outlets o ON o.id=s.outlet_id AND o.business_id=s.business_id
       LEFT JOIN public.app_users au ON au.id=s.cashier_id
       LEFT JOIN public.users_profile up ON up.id=s.cashier_id
       CROSS JOIN LATERAL (
         SELECT COUNT(DISTINCT ord.id)::int AS orders,
                COALESCE(SUM(p.amount) FILTER (WHERE p.method='cash'),0) AS cash,
                COALESCE(SUM(p.amount) FILTER (WHERE p.method='cash' AND ord.status='voided'),0) AS void_cash,
                COALESCE(SUM(p.amount) FILTER (WHERE p.method NOT IN ('cash','kasbon','voucher')),0) AS non_cash,
                COALESCE(SUM(p.amount) FILTER (WHERE p.method='kasbon'),0) AS kasbon
         FROM public.orders ord
         LEFT JOIN public.order_payments p ON p.order_id=ord.id AND p.business_id=ord.business_id
         WHERE ord.business_id=s.business_id AND ord.outlet_id=s.outlet_id AND ord.shift_id=s.id
       ) sales
       CROSS JOIN LATERAL (
         SELECT COALESCE(SUM(rv.refund_amount),0) AS refund
         FROM public.refunds_voids rv
         WHERE rv.shift_id=s.id AND rv.business_id=s.business_id AND rv.outlet_id=s.outlet_id
           AND rv.refund_method='cash'
           AND NOT EXISTS (SELECT 1 FROM public.order_payments p WHERE p.order_id=rv.order_id)
       ) legacy
       CROSS JOIN LATERAL (
         SELECT COALESCE(SUM(amount) FILTER (WHERE log_type='cash_in'),0) AS cash_in,
                COALESCE(SUM(amount) FILTER (WHERE log_type='petty_cash_out'),0) AS petty,
                COALESCE(SUM(amount) FILTER (WHERE log_type='cash_drop'),0) AS cash_drop
         FROM public.shift_cash_logs
         WHERE shift_id=s.id AND business_id=s.business_id AND outlet_id=s.outlet_id
       ) logs
       ORDER BY COALESCE(s.closed_at,s.opened_at) DESC, s.id DESC`,
      [session.businessId, start, end, outlet, page]
    ));
    return NextResponse.json({ data: { shifts: rows, total: rows[0]?.total ?? 0 } });
  } catch (err) {
    return pgErrorResponse(err, "GET /api/owner/shifts");
  }
}
