import { NextResponse } from "next/server";
import { isUuid, ownerPeriod, pgErrorResponse, requireRole } from "@/lib/api/routeHelpers";
import { withUserDbContext } from "@/lib/db/pool";

const OWNER_ROLES = ["owner", "co_owner_finance"] as const;

export async function GET(request: Request) {
  const auth = await requireRole(OWNER_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;
  const { searchParams } = new URL(request.url);
  const period = ownerPeriod(searchParams);
  if (!period) return NextResponse.json({ error: "Rentang tanggal tidak valid." }, { status: 400 });
  const rawOutletId = searchParams.get("outletId");
  if (rawOutletId && !isUuid(rawOutletId)) {
    return NextResponse.json({ error: "Format outletId tidak valid." }, { status: 400 });
  }
  const outletId = rawOutletId || null;
  const { start: startDate, end: endDate } = period;

  try {
    const data = await withUserDbContext(session.userId, async (client) => {
      const [ovRes, kdsRes, jobsRes, activeShiftsRes, abcProductsRes] = await Promise.all([
        client.query(
          "SELECT public.get_owner_dashboard_overview($1, $2, $3::date, $4::date) AS overview",
          [session.businessId, outletId, startDate, endDate]
        ),
        client.query<{
          id: string;
          invoice_number: string;
          order_type: string;
          table_number: string | null;
          kds_status: string;
          created_at: string;
          items_summary: string | null;
        }>(
          `SELECT o.id, o.invoice_number, o.order_type, o.table_number, o.kds_status, o.created_at,
                  (
                    SELECT string_agg(oi.qty::text || 'x ' || oi.product_name_snapshot, ', ')
                    FROM public.order_items oi
                    WHERE oi.order_id = o.id
                  ) AS items_summary
           FROM public.orders o
           WHERE o.business_id = $1
             AND o.status <> 'voided'
             AND o.kds_status IS NOT NULL
             AND o.order_type IN ('dine_in', 'takeaway', 'ojol', 'delivery')
             AND EXISTS (
               SELECT 1
               FROM public.order_items oi2
               LEFT JOIN public.products p2 ON p2.id = oi2.product_id
               LEFT JOIN public.categories c2 ON c2.id = p2.category_id
               WHERE oi2.order_id = o.id
                 AND COALESCE(LOWER(c2.kitchen_station), '') <> 'none'
             )
             AND ($2::uuid IS NULL OR o.outlet_id = $2::uuid)
           ORDER BY CASE WHEN o.kds_status <> 'served' THEN 0 ELSE 1 END, o.created_at DESC
           LIMIT 20`,
          [session.businessId, outletId]
        ),
        client.query<{
          id: string;
          job_number: string;
          object_label: string;
          status: string;
          created_at: string;
        }>(
          `SELECT id, job_number, object_label, status, created_at
           FROM public.service_job_orders
           WHERE business_id = $1
             AND status <> 'cancelled'
             AND ($2::uuid IS NULL OR outlet_id = $2::uuid)
           ORDER BY CASE WHEN status IN ('queued', 'in_progress') THEN 0 ELSE 1 END, created_at DESC
           LIMIT 20`,
          [session.businessId, outletId]
        ),
        client.query<{
          id: string;
          outlet_id: string;
          outlet_name: string;
          cashier_name: string;
          opening_cash: string;
          cash_sales: string;
          cash_in: string;
          cash_out: string;
          estimated_drawer_cash: string;
          orders_count: number;
          opened_at: string;
        }>(
          `SELECT cs.id, cs.outlet_id,
                  COALESCE(o.name, 'Cabang') AS outlet_name,
                  COALESCE(up.full_name, au.full_name, au.email, 'Kasir') AS cashier_name,
                  cs.opening_cash,
                  COALESCE(sales.cash_sales, 0) AS cash_sales,
                  COALESCE(logs.cash_in, 0) AS cash_in,
                  COALESCE(logs.cash_out, 0) AS cash_out,
                  (cs.opening_cash + COALESCE(sales.cash_sales, 0) + COALESCE(logs.cash_in, 0) - COALESCE(logs.cash_out, 0)) AS estimated_drawer_cash,
                  COALESCE(sales.orders_count, 0)::int AS orders_count,
                  cs.opened_at
           FROM public.cashier_shifts cs
           LEFT JOIN public.outlets o ON o.id = cs.outlet_id
           LEFT JOIN public.app_users au ON au.id = cs.cashier_id
           LEFT JOIN public.users_profile up ON up.id = cs.cashier_id
           LEFT JOIN LATERAL (
             SELECT COALESCE(SUM(op.amount), 0) AS cash_sales, COUNT(DISTINCT ord.id) AS orders_count
             FROM public.orders ord
             LEFT JOIN public.order_payments op ON op.order_id = ord.id AND op.method = 'cash'
             WHERE ord.shift_id = cs.id AND ord.status = 'completed'
           ) sales ON TRUE
           LEFT JOIN LATERAL (
             SELECT
               COALESCE(SUM(CASE WHEN l.log_type = 'cash_in' THEN l.amount ELSE 0 END), 0) AS cash_in,
               COALESCE(SUM(CASE WHEN l.log_type IN ('petty_cash_out', 'cash_drop') THEN l.amount ELSE 0 END), 0) AS cash_out
             FROM public.shift_cash_logs l
             WHERE l.shift_id = cs.id
           ) logs ON TRUE
           WHERE cs.business_id = $1
             AND cs.status = 'open'
             AND ($2::uuid IS NULL OR cs.outlet_id = $2::uuid)
           ORDER BY cs.opened_at DESC
           LIMIT 10`,
          [session.businessId, outletId]
        ),
        client.query<{
          id: string;
          name: string;
          qty_sold: string;
          revenue: string;
        }>(
          `SELECT oi.product_id AS id,
                  MAX(oi.product_name_snapshot) AS name,
                  COALESCE(SUM(oi.qty), 0) AS qty_sold,
                  COALESCE(SUM(oi.line_total), 0) AS revenue
           FROM public.order_items oi
           JOIN public.orders o ON o.id = oi.order_id
           WHERE o.business_id = $1
             AND o.status = 'completed'
             AND ($2::uuid IS NULL OR o.outlet_id = $2::uuid)
             AND (o.created_at AT TIME ZONE 'Asia/Jakarta')::date
                 BETWEEN $3::date
                     AND $4::date
           GROUP BY oi.product_id
           ORDER BY revenue DESC, oi.product_id`,
          [session.businessId, outletId, startDate, endDate]
        ),
      ]);

      // Track the first sale independently of the reporting period. Never combine
      // setup tasks from different outlets when the dashboard covers all branches.
      const setup = session.role === "owner" ? await client.query(
        `WITH branches AS (
           SELECT id, name, enabled_modes FROM public.outlets
           WHERE business_id = $1 AND is_active AND ($2::uuid IS NULL OR id = $2)
           LIMIT 2
         ), branch AS (
           SELECT * FROM branches WHERE (SELECT count(*) FROM branches) = 1
         ), catalog AS NOT MATERIALIZED (
           SELECT p.id, p.product_type, p.track_inventory FROM public.products p
           JOIN branch b ON public.product_at_outlet(p.outlet_overrides, b.id)
           WHERE p.business_id = $1 AND p.is_active AND p.is_sellable
         )
         SELECT b.id AS outlet_id, b.name, b.enabled_modes,
           EXISTS (SELECT FROM public.financial_accounts WHERE business_id = $1 AND outlet_id = b.id
                   AND is_active AND account_type = 'cash_drawer') AS payment,
           EXISTS (SELECT FROM catalog) AS product,
           EXISTS (SELECT FROM catalog p WHERE p.product_type = 'service' OR NOT p.track_inventory
                   OR EXISTS (SELECT FROM public.inventory_balances i WHERE i.business_id = $1
                     AND i.outlet_id = b.id AND i.product_id = p.id AND i.qty_on_hand > 0)) AS stock,
           EXISTS (SELECT FROM public.staff_memberships WHERE business_id = $1 AND outlet_id = b.id
                   AND is_active AND role = 'cashier') AS cashier,
           EXISTS (SELECT FROM public.cashier_shifts WHERE business_id = $1 AND outlet_id = b.id
                   AND cashier_id = $3 AND status = 'open') AS shift,
           EXISTS (SELECT FROM public.orders WHERE business_id = $1 AND outlet_id = b.id
                   AND status = 'completed') AS sale
         FROM branch b`,
        [session.businessId, outletId, session.userId]
      ) : null;

      const health = await client.query(
        `WITH period AS (
           SELECT $3::date::timestamp AT TIME ZONE 'Asia/Jakarta' AS beginning,
                  ($4::date+1)::timestamp AT TIME ZONE 'Asia/Jakarta' AS ending
         )
         SELECT (SELECT count(*)::int FROM public.cashier_shifts s, period
            WHERE s.business_id=$1 AND ($2::uuid IS NULL OR s.outlet_id=$2)
              AND s.closed_at>=beginning AND s.closed_at<ending AND s.status='closed'
              AND s.cash_variance<>0 AND (s.variance_resolution->>'action'='review'
                OR (s.variance_resolution IS NULL AND NOT coalesce(s.variance_waived,false)))) AS discrepancies,
           coalesce(sum(n),0)::int AS reversals,
           count(*) FILTER (WHERE n>1)::int AS repeated
         FROM (SELECT count(*) AS n FROM public.orders o, period
            WHERE o.business_id=$1 AND ($2::uuid IS NULL OR o.outlet_id=$2)
              AND o.created_at>=beginning AND o.created_at<ending
              AND o.status IN ('voided','refunded_partial','refunded_full')
            GROUP BY o.shift_id) AS per_shift`,
        [session.businessId, outletId, startDate, endDate]
      );
      const overview = (ovRes.rows[0]?.overview ?? {}) as Record<string, unknown>;
      const kdsOrders = kdsRes.rows;
      const serviceJobs = jobsRes.rows;
      const kdsPendingCount = kdsOrders.filter((k) => k.kds_status !== "served").length;
      const jobsPendingCount = serviceJobs.filter(
        (j) => j.status === "queued" || j.status === "in_progress"
      ).length;

      return {
        ...overview,
        health: health.rows[0],
        setup: setup?.rows[0] ?? null,
        abc_products: abcProductsRes.rows,
        active_shifts: activeShiftsRes.rows,
        live_operations: {
          kds_pending_count: kdsPendingCount,
          jobs_pending_count: jobsPendingCount,
          kds_orders: kdsOrders,
          service_jobs: serviceJobs,
        },
      };
    });
    return NextResponse.json({ data });
  } catch (err) {
    return pgErrorResponse(err, "GET /api/owner/overview");
  }
}
