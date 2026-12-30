import { requireSuperAdmin } from "@/lib/platform/admin";
import { platformQuery } from "@/lib/db/pool";
import { fail, ok } from "@/lib/auth/accounts";

export async function GET(request: Request) {
  try {
    const auth = await requireSuperAdmin();
    if ("response" in auth) return auth.response;
    const {
      rows: [summary],
    } = await platformQuery(
      `
      WITH recent AS (
        SELECT kind, occurred_at, id, kind IN ('limit_login','limit_recovery','limit_account','confirm_failed',
          'factor_disabled','recovery_used') AS attention FROM public.security_events
        WHERE occurred_at >= now() - interval '24 hours'
      )
      SELECT count(*)::int AS total,
        count(*) FILTER (WHERE attention)::int AS alerts,
        (SELECT coalesce(json_agg(e),'[]'::json) FROM (
          SELECT kind, occurred_at FROM recent WHERE (NOT $1::boolean OR attention) ORDER BY occurred_at DESC, id LIMIT 20
        ) e) AS events FROM recent`,
      [new URL(request.url).searchParams.get("view") === "alerts"],
    );
    return ok(summary);
  } catch {
    return fail("Pemantauan belum tersedia. Periksa migrasi dan izin basis data.", 503);
  }
}
