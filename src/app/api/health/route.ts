import { NextResponse } from "next/server";
import { dbQuery, authQuery, platformQuery } from "@/lib/db/pool";

export async function GET() {
  let dbStatus = "not_configured";
  const strict = process.env.LUMAPOS_REQUIRE_RLS === "true";
  if (strict || process.env.DATABASE_URL) {
    try {
      if (strict) {
        const result = await dbQuery(`SELECT current_user='lumapos_app' AND count(*)=10
          AND bool_and(row_security_active(oid)) AS ok FROM pg_class
          WHERE relnamespace='public'::regnamespace AND relname IN
          ('outlets','staff_memberships','orders','order_payments','financial_accounts','journal_entries',
           'inventory_balances','purchase_orders','cashier_shifts','audit_logs')`);
        const auth = await authQuery("SELECT current_user='lumapos_auth' AS ok");
        const platform = await platformQuery("SELECT current_user='lumapos_platform' AS ok");
        if (!result.rows[0]?.ok || !auth.rows[0]?.ok || !platform.rows[0]?.ok)
          throw new Error("Konfigurasi database tidak lengkap.");
      } else await dbQuery("SELECT 1");
      dbStatus = "connected";
    } catch {
      dbStatus = "error";
    }
  }

  return NextResponse.json(
    {
      status: dbStatus === "error" ? "degraded" : "ok",
      service: "lumapos-postgres-web",
      database: dbStatus,
      timestamp: new Date().toISOString(),
    },
    { status: dbStatus === "error" ? 503 : 200 }
  );
}
