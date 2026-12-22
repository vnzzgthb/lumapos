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
      const [ovRes, kdsRes, jobsRes] = await Promise.all([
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
