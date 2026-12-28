import { NextResponse } from "next/server";
import { isUuid, readJson } from "@/lib/api/routeHelpers";
import { invalidateTenantAccessCache, isPlatformAdminEmail } from "@/lib/auth/platformAdmin";
import { platformQuery, withPlatformTransaction } from "@/lib/db/pool";
import { recordChange, requireSuperAdmin } from "@/lib/platform/admin";

const ok = (data: unknown) => NextResponse.json({ data }, { headers: { "Cache-Control": "private, no-store" } });
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const stale = () => fail("Data sudah berubah. Muat ulang tagihan.", 409);
const fields = `w.id,w.status,w.expires_at,w.plan_name,w.updated_at::text AS version,
  w.billing_enabled,w.billing_amount,w.billing_days`;

export async function GET(request: Request) {
  const auth = await requireSuperAdmin();
  if ("response" in auth) return auth.response;
  const id = new URL(request.url).searchParams.get("id");
  try {
    if (id === null) {
      const totals = await platformQuery(`SELECT coalesce(jsonb_agg(jsonb_build_object(
        'license_id',license_id,'number',number::text,'amount',amount::text,'due_at',due_at)
        ORDER BY due_at,number) FILTER (WHERE status='open'),'[]'::jsonb) AS open,
        count(*) FILTER (WHERE status='open')::int AS pending,
        count(*) FILTER (WHERE status='open' AND due_at<=now())::int AS overdue,
        coalesce(sum(amount) FILTER (WHERE status='open'),0) AS unpaid,
        coalesce(sum(amount) FILTER (WHERE status='paid' AND closed_at >=
          (date_trunc('month',now() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta')),0) AS month_paid
        FROM public.platform_invoices`);
      const runs = await platformQuery("SELECT * FROM public.platform_billing_runs");
      return ok({ ...totals.rows[0], runs: runs.rows,
        worker: process.env.LUMAPOS_BILLING_WORKER === "true" });
    }
    if (!isUuid(id)) return fail("ID tidak valid.");
    const result = await platformQuery(`SELECT ${fields},coalesce((
        SELECT jsonb_agg(item ORDER BY item.number DESC) FROM (
          SELECT id,number,plan_name,status,amount,days,due_at,issued_at,closed_at,renewed_until,payment_ref,void_reason
          FROM public.platform_invoices WHERE license_id=w.id ORDER BY number DESC LIMIT 20
        ) item),'[]'::jsonb) AS invoices
      FROM public.platform_owner_whitelist w WHERE w.id=$1 AND w.deleted_at IS NULL`, [id]);
    return result.rows.length ? ok(result.rows[0]) : fail("Lisensi tidak ditemukan.", 404);
  } catch {
    return fail("Gagal memuat data tagihan.", 500);
  }
}

export async function POST(request: Request) {
  const auth = await requireSuperAdmin();
  if ("response" in auth) return auth.response;
  const body = await readJson(request);
  if (!body) return fail("Data tidak valid.");
  const { action, id, amount, days, enabled, invoiceId } = body;
  const actor = auth.session.email;
  try {
    if (action === "run") {
      const result = await platformQuery("SELECT public.issue_platform_invoices($1) AS created", [actor]);
      return ok(result.rows[0]);
    }
    if (!isUuid(id) || typeof body.version !== "string") return fail("Lisensi tidak valid.");
    const response = await withPlatformTransaction(auth.session.userId, async client => {
      const { rows: [row] } = await client.query(`SELECT ${fields},w.email,b.id AS business_id
        FROM public.platform_owner_whitelist w LEFT JOIN public.businesses b ON b.owner_user_id=w.user_id
        WHERE w.id=$1 AND w.deleted_at IS NULL FOR UPDATE OF w`, [id]);
      if (!row || !row.business_id || isPlatformAdminEmail(row.email)) return fail("Akun tidak tersedia.", 404);
      const active = row.status === "active" && row.expires_at;
      if (action === "configure" || action === "issue") {
        if (!active || row.version !== body.version) return stale();
        if (action === "configure") {
          if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 1 || amount > 999999999999 ||
            typeof days !== "number" || !Number.isInteger(days) || days < 7 || days > 3650 || typeof enabled !== "boolean")
            return fail("Masukkan nominal rupiah bulat dan periode 7–3650 hari.");
          const changed = await client.query(`UPDATE public.platform_owner_whitelist SET
            billing_amount=$2,billing_days=$3,billing_enabled=$4 WHERE id=$1 AND NOT EXISTS (
              SELECT FROM public.platform_invoices WHERE license_id=$1 AND status='open')`, [id, amount, days, enabled]);
          if (!changed.rowCount) return fail("Selesaikan tagihan terbuka terlebih dahulu.", 409);
        } else {
          const result = await client.query("SELECT public.issue_platform_invoices($1,$2) AS created", [actor, id]);
          if (!result.rows[0].created) return fail("Tagihan sudah terbit atau penagihan belum aktif.", 409);
        }
        await recordChange(client, id, action === "issue" ? "issue" : "billing", actor);
        return ok({ saved: true });
      }

      if (!isUuid(invoiceId) || (action !== "pay" && action !== "void")) return fail("Aksi tidak valid.");
      const { rows: [bill] } = await client.query(`SELECT i.status,i.amount,i.payment_ref,i.due_at=w.expires_at AS current_cycle
        FROM public.platform_invoices i JOIN public.platform_owner_whitelist w ON w.id=i.license_id
        WHERE i.id=$1 AND i.license_id=$2 FOR UPDATE OF i`, [invoiceId, id]);
      if (!bill) return fail("Tagihan tidak ditemukan.", 404);
      const ref = typeof body.reference === "string" ? body.reference.trim().toUpperCase() : "";
      if (action === "pay") {
        if (amount !== Number(bill.amount) || !/^[A-Z0-9._:/-]{3,80}$/.test(ref) || body.verified !== true)
          return fail("Periksa nominal, referensi dan konfirmasi dana masuk.");
        if (bill.status === "paid" && ref === bill.payment_ref) return ok({ replay: true });
      }
      if (!active || row.version !== body.version || bill.status !== "open" || !bill.current_cycle) return stale();
      if (action === "void") {
        const reason = typeof body.reason === "string" ? body.reason.trim() : "";
        if (reason.length < 3 || reason.length > 240) return fail("Alasan harus 3–240 karakter.");
        await client.query(`UPDATE public.platform_invoices SET status='void',closed_at=now(),closed_by=$2,
          void_reason=$3 WHERE id=$1`, [invoiceId, actor, reason]);
        await client.query("UPDATE public.platform_owner_whitelist SET billing_enabled=false WHERE id=$1", [id]);
        await recordChange(client, id, "cancel", actor);
      } else {
        // Close first so the license change trigger only voids unrelated manual changes.
        await client.query(`UPDATE public.platform_invoices SET status='paid',closed_at=now(),closed_by=$2,
          payment_ref=$3,renewed_until=greatest(now(),due_at)+days*interval '24 hours' WHERE id=$1`,
          [invoiceId, actor, ref]);
        await client.query(`UPDATE public.platform_owner_whitelist SET expires_at=(
          SELECT renewed_until FROM public.platform_invoices WHERE id=$2) WHERE id=$1`, [id, invoiceId]);
        await recordChange(client, id, "paid", actor);
      }
      return ok({ saved: true });
    });
    if (response.ok && action === "pay") invalidateTenantAccessCache();
    return response;
  } catch (error) {
    if ((error as {code?: string})?.code === "23505") return fail("Referensi pembayaran sudah dipakai.", 409);
    return fail("Gagal memproses tagihan.", 500);
  }
}
