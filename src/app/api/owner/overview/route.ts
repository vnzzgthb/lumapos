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
      const [ovRes, kdsRes, jobsRes, activeShiftsRes] = await Promise.all([
        client.query(
          "SELECT public.get_owner_dashboard_overview($1, $2, COALESCE($3::date, CURRENT_DATE - 6), COALESCE($4::date, CURRENT_DATE)) AS overview",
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
             AND EXISTS (
               SELECT 1
               FROM public.order_items oi2
               LEFT JOIN public.products p2 ON p2.id = oi2.product_id
               LEFT JOIN public.categories c2 ON c2.id = p2.category_id
               WHERE oi2.order_id = o.id
                 AND (
                   c2.kitchen_station IN ('kitchen', 'bar')
                   OR (
                     c2.kitchen_station IS NULL
                     AND o.order_type IN ('dine_in', 'takeaway', 'ojol', 'delivery')
                   )
                 )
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
      ]);

      const overview = (ovRes.rows[0]?.overview ?? {}) as Record<string, unknown>;
      const kdsOrders = kdsRes.rows;
      const serviceJobs = jobsRes.rows;
      const kdsPendingCount = kdsOrders.filter((k) => k.kds_status !== "served").length;
      const jobsPendingCount = serviceJobs.filter(
        (j) => j.status === "queued" || j.status === "in_progress"
      ).length;

      return {
        ...overview,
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
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
