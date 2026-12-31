import { NextResponse } from "next/server";
import { isUuid, readJson } from "@/lib/api/routeHelpers";
import { platformQuery, withPlatformTransaction } from "@/lib/db/pool";
import { requireSuperAdmin, confirmAdmin } from "@/lib/platform/admin";
import { sendPromotion, subscriberAddress, subscriberMailReady } from "@/lib/platform/mail";

const eligible = `FROM public.platform_promo_preferences p
  JOIN public.platform_owner_whitelist w ON w.id=p.license_id AND lower(w.email)=p.recipient
  JOIN public.app_users u ON u.id=w.user_id AND lower(u.email)=p.recipient
  WHERE p.opted_out_at IS NULL AND w.status='active' AND w.deleted_at IS NULL
  AND (w.expires_at IS NULL OR w.expires_at>now())`;
const testAddress = () => process.env.PLATFORM_SECURITY_EMAIL?.trim() ?? "";
const error = (message: string, status = 400) => NextResponse.json({ error: message }, { status });
const result = (data: unknown) => NextResponse.json({ data }, { headers: { "Cache-Control": "private, no-store" } });

export async function GET() {
  const auth = await requireSuperAdmin();
  if ("response" in auth) return auth.response;
  const { rows: [counts] } = await platformQuery(`SELECT count(*)::int AS active,
    count(*) FILTER (WHERE w.expires_at<=now()+interval '7 days')::int AS soon ${eligible}`);
  const { rows: campaigns } = await platformQuery(`SELECT c.id,c.subject,c.audience,c.created_at,c.cancelled_at,
    count(*)::int AS total,count(*) FILTER (WHERE j.state='accepted')::int AS accepted,
    count(*) FILTER (WHERE j.state='failed')::int AS failed,count(*) FILTER (WHERE j.state='skipped')::int AS skipped
    FROM (SELECT * FROM public.platform_campaigns ORDER BY created_at DESC LIMIT 20) c
    JOIN public.platform_email_jobs j ON j.campaign_id=c.id
    GROUP BY c.id,c.subject,c.audience,c.created_at,c.cancelled_at ORDER BY c.created_at DESC`);
  const { rows: [automatic] } = await platformQuery(`SELECT
    count(*) FILTER (WHERE state='accepted')::int AS accepted,
    count(*) FILTER (WHERE state='failed')::int AS failed,
    count(*) FILTER (WHERE state IN ('pending','sending'))::int AS pending
    FROM public.platform_email_jobs WHERE kind<>'promo' AND created_at>=now()-interval '30 days'`);
  return result({ ready: subscriberMailReady(), test: subscriberAddress(testAddress()), counts, campaigns, automatic });
}

class Changed extends Error {}

export async function POST(request: Request) {
  const auth = await requireSuperAdmin();
  if ("response" in auth) return auth.response;
  const body = await readJson(request, 12288);
  if (!body || !isUuid(body.id)) return error("Permintaan tidak valid.");
  const { id, action, audience, count } = body;
  if (action === "cancel") {
    const denied = await confirmAdmin(auth.session, body);
    if (denied) return denied;
    await withPlatformTransaction(auth.session.userId, async client => {
      await client.query("UPDATE public.platform_campaigns SET cancelled_at=now() WHERE id=$1 AND cancelled_at IS NULL", [id]);
      await client.query("UPDATE public.platform_email_jobs SET state='skipped' WHERE campaign_id=$1 AND state='pending'", [id]);
    });
    return result({ cancelled: true });
  }
  if (!subscriberMailReady()) return error("Periksa pengirim, URL HTTPS dan penjadwal email.", 503);
  const subject = typeof body.subject === "string" ? body.subject.trim() : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if ((audience !== "active" && audience !== "soon")
    || subject.length < 4 || subject.length > 100 || message.length < 10 || message.length > 2000
    || /[\r\n]/.test(subject) || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(subject + message))
    return error("Periksa subjek, isi dan sasaran promo.");
  if (action !== "send" && action !== "test") return error("Tindakan tidak valid.");
  const denied = await confirmAdmin(auth.session, body);
  if (denied) return denied;
  if (action === "test") {
    if (!subscriberAddress(testAddress())) return error("Atur PLATFORM_SECURITY_EMAIL terlebih dahulu.");
    try {
      await sendPromotion(testAddress(), subject, message, "test-" + id);
      return result({ accepted: true });
    } catch { return error("Penyedia email belum mengonfirmasi pengiriman uji.", 502); }
  }
  if (!Number.isSafeInteger(count) || Number(count) < 1) return error("Tidak ada penerima.");
  try {
    return await withPlatformTransaction(auth.session.userId, async client => {
      // Serialize confirmations from different tabs and reject duplicate broadcasts.
      await client.query("SELECT pg_advisory_xact_lock(35003,1)");
      const existing = await client.query(`SELECT id,subject,message,audience FROM public.platform_campaigns
        WHERE id=$1 OR (created_at>now()-interval '24 hours' AND subject=$2 AND message=$3 AND cancelled_at IS NULL)
        ORDER BY (id=$1) DESC LIMIT 1`, [id,subject,message]);
      const prior = existing.rows[0];
      if (prior) return prior.id === id && prior.subject === subject && prior.message === message && prior.audience === audience
        ? result({ queued: true }) : error("Promo yang sama sudah dibuat. Periksa riwayat pengiriman.", 409);
      await client.query(`INSERT INTO public.platform_campaigns(id,actor,subject,message,audience)
        VALUES($1,$2,$3,$4,$5)`, [id,auth.session.userId,subject,message,audience]);
      const queued = await client.query(`INSERT INTO public.platform_email_jobs(license_id,kind,event_id,campaign_id,consent)
        SELECT w.id,'promo',$1,$1,p.token ${eligible} AND ($2='active' OR w.expires_at<=now()+interval '7 days')`,
        [id,audience]);
      if (queued.rowCount !== count) throw new Changed();
      return result({ queued: true });
    });
  } catch (e) {
    if (e instanceof Changed) return error("Jumlah penerima berubah. Segarkan daftar sebelum mengirim.", 409);
    throw e;
  }
}
