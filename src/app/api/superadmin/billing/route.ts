import { registrationReady } from "@/lib/platform/mail";
import { settle } from "@/lib/platform/settle";
import { snapConfig, syncSnap } from "@/lib/platform/snap";
import { validRates, validMoney, type Rates } from "@/lib/platform/pricing";
import { NextResponse } from "next/server";
import { isUuid, readJson } from "@/lib/api/routeHelpers";
import { invalidateTenantAccessCache, isPlatformAdminEmail } from "@/lib/auth/platformAdmin";
import { platformQuery, withPlatformTransaction } from "@/lib/db/pool";
import { recordChange, requireSuperAdmin } from "@/lib/platform/admin";

const ok = (data: unknown) =>
  NextResponse.json({ data }, { headers: { "Cache-Control": "private, no-store" } });
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const stale = () => fail("Data sudah berubah. Muat ulang tagihan.", 409);
const fields = `w.id,w.status,w.expires_at,w.plan_name,w.updated_at::text AS version,
  w.billing_enabled,w.billing_amount,w.billing_days,w.daily_override`;

export async function GET(request: Request) {
  const auth = await requireSuperAdmin();
  if ("response" in auth) return auth.response;
  const id = new URL(request.url).searchParams.get("id");
  try {
    if (id === null) {
      const totals = await platformQuery(`WITH bills AS (
        SELECT *, status='paid' AND closed_at >=
          (date_trunc('month',now() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta')
          AND closed_at<=now() AS this_month
        FROM public.platform_invoices
      ) SELECT coalesce(jsonb_agg(jsonb_build_object(
        'license_id',license_id,'number',number::text,'amount',amount::text,'due_at',due_at)
        ORDER BY due_at,number) FILTER (WHERE status='open'),'[]'::jsonb) AS open,
        count(*) FILTER (WHERE status='open')::int AS pending,
        count(*) FILTER (WHERE status='open' AND due_at<=now())::int AS overdue,
        coalesce(sum(amount) FILTER (WHERE status='open'),0) AS unpaid,
        coalesce(sum(amount) FILTER (WHERE this_month),0) AS month_paid,
        coalesce(sum(amount) FILTER (WHERE this_month AND closed_by<>'midtrans:sandbox'),0) AS month_received,
        coalesce(sum(amount) FILTER (WHERE this_month AND closed_by='midtrans:sandbox'),0) AS month_simulated,
        count(DISTINCT license_id) FILTER (WHERE this_month AND closed_by<>'midtrans:sandbox')::int AS month_payers
        FROM bills`);
      const customers = await platformQuery(`WITH payers AS (
        SELECT license_id,min(closed_at) AS first_paid,max(closed_at) AS last_paid
        FROM public.platform_invoices WHERE status='paid' AND closed_by<>'midtrans:sandbox'
        AND closed_at<=now() GROUP BY license_id
      ), period AS (SELECT date_trunc('month',now() AT TIME ZONE 'Asia/Jakarta')
        AT TIME ZONE 'Asia/Jakarta' AS start_at)
      SELECT count(*) FILTER (WHERE first_paid>=start_at)::int AS acquired,
        count(*) FILTER (WHERE first_paid<start_at AND last_paid>=start_at)::int AS returning,
        (SELECT count(*)::int FROM public.platform_owner_whitelist WHERE deleted_at IS NULL
          AND status='active' AND expires_at>now() AND expires_at<=now()+interval '7 days') AS expiring
      FROM payers CROSS JOIN period`);
      const referrals = await platformQuery(`SELECT pricing_snapshot->>'code' AS code,
        pricing_snapshot->>'referrer' AS referrer,count(DISTINCT license_id)::int AS paid
        FROM public.platform_invoices WHERE status='paid' AND closed_by='midtrans:production'
        AND pricing_snapshot->>'referrer' IS NOT NULL GROUP BY 1,2 ORDER BY paid DESC,1,2`);
      const runs = await platformQuery("SELECT * FROM public.platform_billing_runs");
      const pricing = await platformQuery(
        "SELECT settings, revision,signup_open FROM public.platform_pricing",
      );
      const signups =
        await platformQuery(`SELECT g.email,g.shop,g.amount,s.id,s.state,s.started_at,s.checked_at,s.provider_ref
        FROM public.platform_signups g JOIN public.platform_snap s ON s.signup_id=g.id
        WHERE s.state IN ('creating','pending','review') AND s.reviewed_at IS NULL
        ORDER BY (s.state='review') DESC,s.started_at DESC LIMIT 50`);
      const callbacks =
        await platformQuery(`SELECT s.id,s.state,s.notifications,s.notified_at,s.checked_at,s.provider_ref,coalesce(i.amount,g.amount) AS amount,
        s.signup_id IS NOT NULL AS signup FROM public.platform_snap s
        LEFT JOIN public.platform_invoices i ON i.id=s.invoice_id LEFT JOIN public.platform_signups g ON g.id=s.signup_id
        ORDER BY s.started_at DESC LIMIT 20`);
      const reviews = await platformQuery(
        `SELECT i.number,s.id,s.provider_ref,i.amount FROM public.platform_snap s JOIN public.platform_invoices i ON i.id=s.invoice_id WHERE s.state='review' AND s.reviewed_at IS NULL ORDER BY s.started_at DESC LIMIT 30`,
      );
      const revenue =
        await platformQuery(`SELECT to_char(closed_at AT TIME ZONE 'Asia/Jakarta','YYYY-MM') AS month,
       count(*)::int AS invoices, sum(amount) AS total,
       coalesce(sum(amount) FILTER (WHERE closed_by='midtrans:production'),0) AS snap,
       coalesce(sum(amount) FILTER (WHERE closed_by<>'midtrans:sandbox'),0) AS received,
       coalesce(sum(amount) FILTER (WHERE closed_by NOT IN ('midtrans:production','midtrans:sandbox')),0) AS manual,
       count(*) FILTER (WHERE closed_by<>'midtrans:sandbox')::int AS receipts,
       coalesce(sum(amount) FILTER (WHERE closed_by='midtrans:sandbox'),0) AS sandbox
       FROM public.platform_invoices WHERE status='paid' GROUP BY 1 ORDER BY 1 DESC LIMIT 12`);
      return ok({
        customers: customers.rows[0],
        referrals: referrals.rows,
        ready: registrationReady(),
        signups: signups.rows,
        callbacks: callbacks.rows,
        revenue: revenue.rows,
        pricing: pricing.rows[0],
        reviews: reviews.rows,
        mode: snapConfig()?.mode ?? null,
        ...totals.rows[0],
        runs: runs.rows,
        worker: process.env.LUMAPOS_BILLING_WORKER === "true",
      });
    }
    if (!isUuid(id)) return fail("ID tidak valid.");
    const result = await platformQuery(
      `SELECT ${fields},coalesce((
        SELECT jsonb_agg(item ORDER BY item.number DESC) FROM (
          SELECT id,number,plan_name,status,amount,days,due_at,issued_at,closed_at,renewed_until,payment_ref,void_reason,pricing_snapshot,
            (SELECT s.id FROM public.platform_snap s WHERE s.invoice_id=platform_invoices.id AND s.state IN ('creating','pending') LIMIT 1) snap_id
          FROM public.platform_invoices WHERE license_id=w.id ORDER BY number DESC LIMIT 20
        ) item),'[]'::jsonb) AS invoices
      FROM public.platform_owner_whitelist w WHERE w.id=$1 AND w.deleted_at IS NULL`,
      [id],
    );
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
    if (action === "review" && isUuid(body.snapId)) {
      const note = typeof body.note === "string" ? body.note.trim() : "";
      if (note.length < 5 || note.length > 240) return fail("Catatan penyelesaian harus 5–240 karakter.");
      const done = await platformQuery(
        `UPDATE public.platform_snap SET review_note=$2,reviewed_at=now(),reviewed_by=$3
        WHERE id=$1 AND state='review' AND reviewed_at IS NULL`,
        [body.snapId, note, actor],
      );
      return done.rowCount ? ok({ saved: true }) : stale();
    }
    if (action === "registration" && typeof enabled === "boolean" && Number.isInteger(body.revision)) {
      if (enabled && !registrationReady())
        return fail("Lengkapi Midtrans, email, dan worker terlebih dahulu.");
      const changed = await platformQuery(
        `UPDATE public.platform_pricing SET signup_open=$1,revision=revision+1,
       changed_by=$2,changed_at=now() WHERE revision=$3 AND (NOT $1 OR (settings->>'daily')::int>0)`,
        [enabled, actor, body.revision],
      );
      return changed.rowCount ? ok({ saved: true }) : stale();
    }
    if (action === "pricing") {
      const rates = body.settings as Rates;
      if (!validRates(rates) || !Number.isInteger(body.revision))
        return fail("Periksa harga, batas hari, diskon berurutan dan kode voucher.");
      const refs = [...new Set(rates.vouchers.flatMap(v => v.referrer === undefined ? [] : [v.referrer]))];
      if (!refs.every(id => isUuid(id) && id === id.toLowerCase())) return fail("Rujukan tidak valid.");
      return await withPlatformTransaction(auth.session.userId, async client => {
        if (refs.length) {
          const eligible = await client.query(
            `SELECT id FROM public.platform_owner_whitelist WHERE id=ANY($1::uuid[])
             AND status='active' AND deleted_at IS NULL AND user_id IS NOT NULL
             AND (expires_at IS NULL OR expires_at>now()) FOR SHARE`, [refs]);
          if (eligible.rowCount !== refs.length) return fail("Pilih pemilik aktif untuk setiap referral.");
        }
        const changed = await client.query(
          `UPDATE public.platform_pricing SET settings=$1,revision=revision+1,changed_by=$2,changed_at=now(),
          signup_open=signup_open AND ($1::jsonb->>'daily')::int>0
          WHERE revision=$3`,
          [JSON.stringify(rates), actor, body.revision],
        );
        return changed.rowCount ? ok({ saved: true }) : stale();
      });
    }
    if (action === "sync" && isUuid(body.snapId)) {
      return ok({ state: await syncSnap(body.snapId) });
    }
    if (action === "run") {
      const result = await platformQuery("SELECT public.issue_platform_invoices($1) AS created", [actor]);
      return ok(result.rows[0]);
    }
    if (!isUuid(id) || typeof body.version !== "string") return fail("Lisensi tidak valid.");
    const response = await withPlatformTransaction(auth.session.userId, async (client) => {
      const {
        rows: [row],
      } = await client.query(
        `SELECT ${fields},w.email,b.id AS business_id
        FROM public.platform_owner_whitelist w LEFT JOIN public.businesses b ON b.owner_user_id=w.user_id
        WHERE w.id=$1 AND w.deleted_at IS NULL FOR UPDATE OF w`,
        [id],
      );
      if (!row || !row.business_id || isPlatformAdminEmail(row.email))
        return fail("Akun tidak tersedia.", 404);
      const active = row.status === "active" && row.expires_at;
      if (action === "override") {
        if (row.version !== body.version) return stale();
        if (body.daily !== null && !validMoney(body.daily)) return fail("Harga harian tidak valid.");
        await client.query("UPDATE public.platform_owner_whitelist SET daily_override=$2 WHERE id=$1", [
          id,
          body.daily,
        ]);
        await recordChange(client, id, "billing", actor);
        return ok({ saved: true });
      }
      if (action === "configure" || action === "issue") {
        if (!active || row.version !== body.version) return stale();
        if (action === "configure") {
          if (
            typeof amount !== "number" ||
            !Number.isSafeInteger(amount) ||
            amount < 1 ||
            amount > 999999999999 ||
            typeof days !== "number" ||
            !Number.isInteger(days) ||
            days < 7 ||
            days > 3650 ||
            typeof enabled !== "boolean"
          )
            return fail("Masukkan nominal rupiah bulat dan periode 7–3650 hari.");
          const changed = await client.query(
            `UPDATE public.platform_owner_whitelist SET
            billing_amount=$2,billing_days=$3,billing_enabled=$4 WHERE id=$1 AND NOT EXISTS (
              SELECT FROM public.platform_invoices WHERE license_id=$1 AND status='open')`,
            [id, amount, days, enabled],
          );
          if (!changed.rowCount) return fail("Selesaikan tagihan terbuka terlebih dahulu.", 409);
        } else {
          const result = await client.query("SELECT public.issue_platform_invoices($1,$2) AS created", [
            actor,
            id,
          ]);
          if (!result.rows[0].created) return fail("Tagihan sudah terbit atau penagihan belum aktif.", 409);
        }
        await recordChange(client, id, action === "issue" ? "issue" : "billing", actor);
        return ok({ saved: true });
      }

      if (!isUuid(invoiceId) || (action !== "pay" && action !== "void")) return fail("Aksi tidak valid.");
      const {
        rows: [bill],
      } = await client.query(
        `SELECT i.status,i.amount,i.payment_ref,
      EXISTS(SELECT FROM public.platform_snap s WHERE s.invoice_id=i.id AND s.state IN ('creating','pending')) AS processing,
      i.due_at=w.expires_at AS current_cycle
        FROM public.platform_invoices i JOIN public.platform_owner_whitelist w ON w.id=i.license_id
        WHERE i.id=$1 AND i.license_id=$2 FOR UPDATE OF i`,
        [invoiceId, id],
      );
      if (!bill) return fail("Tagihan tidak ditemukan.", 404);
      if (bill.processing) return fail("Periksa pembayaran Midtrans yang masih diproses.", 409);
      const ref = typeof body.reference === "string" ? body.reference.trim().toUpperCase() : "";
      if (action === "pay") {
        if (
          ref.startsWith("SNAP:") ||
          amount !== Number(bill.amount) ||
          !/^[A-Z0-9._:/-]{3,80}$/.test(ref) ||
          body.verified !== true
        )
          return fail("Periksa nominal, referensi dan konfirmasi dana masuk.");
        if (bill.status === "paid" && ref === bill.payment_ref) return ok({ replay: true });
      }
      if (!active || row.version !== body.version || bill.status !== "open" || !bill.current_cycle)
        return stale();
      if (action === "void") {
        const reason = typeof body.reason === "string" ? body.reason.trim() : "";
        if (reason.length < 3 || reason.length > 240) return fail("Alasan harus 3–240 karakter.");
        await client.query(
          `UPDATE public.platform_invoices SET status='void',closed_at=now(),closed_by=$2,
          void_reason=$3 WHERE id=$1`,
          [invoiceId, actor, reason],
        );
        await client.query("UPDATE public.platform_owner_whitelist SET billing_enabled=false WHERE id=$1", [
          id,
        ]);
        await recordChange(client, id, "cancel", actor);
      } else {
        await settle(client, id, invoiceId, actor, ref);
      }
      return ok({ saved: true });
    });
    if (response.ok && action === "pay") invalidateTenantAccessCache();
    return response;
  } catch (error) {
    if ((error as { code?: string })?.code === "23505")
      return fail("Referensi pembayaran sudah dipakai.", 409);
    return fail("Gagal memproses tagihan.", 500);
  }
}
