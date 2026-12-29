import { platformQuery } from "@/lib/db/pool";
import { dateWIB } from "./billing";
import { snapConfig } from "./snap";

export function registrationReady() {
  return Boolean(
    snapConfig() &&
      process.env.BILLING_RESEND_KEY?.trim() &&
      process.env.BILLING_EMAIL_FROM?.trim() &&
      process.env.AUTH_SECRET &&
      process.env.AUTH_SECRET.trim().length >= 32 &&
      process.env.LUMAPOS_BILLING_WORKER === "true",
  );
}

export async function sendMail(to: string, subject: string, text: string, key: string) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
    headers: {
      Authorization: "Bearer " + process.env.BILLING_RESEND_KEY?.trim(),
      "Content-Type": "application/json",
      "Idempotency-Key": key,
    },
    body: JSON.stringify({ from: process.env.BILLING_EMAIL_FROM?.trim(), to: [to], subject, text }),
  });
  if (!response.ok || !(await response.json()).id) throw Error("Email unavailable");
}

export async function queueReminders() {
  await platformQuery("DELETE FROM public.platform_challenges WHERE created_at<now()-interval '2 hours'");
  await platformQuery(`UPDATE public.platform_signups SET full_name='',shop='',phone='',email='',password_hash=NULL
 WHERE NOT active AND email<>'' AND created_at<now()-interval '7 days'`);
  // Only addresses verified through self-service are eligible. Skip missed windows after downtime.
  await platformQuery(`INSERT INTO public.platform_mail(license_id,due_at,kind)
 SELECT w.id,w.expires_at,CASE WHEN w.expires_at<=now()+interval '24 hours' THEN '1'
 WHEN w.expires_at<=now()+interval '72 hours' THEN '3' ELSE '7' END
 FROM public.platform_owner_whitelist w
 WHERE w.status='active' AND w.deleted_at IS NULL AND w.expires_at>now()
 AND w.expires_at<=now()+interval '168 hours' AND w.created_at<now()-interval '1 hour'
 AND EXISTS(SELECT FROM public.platform_mail m WHERE m.license_id=w.id AND m.kind='active')
 ON CONFLICT DO NOTHING`);
}

export async function sendQueued() {
  const config = snapConfig();
  if (!config || !registrationReady()) return;
  const jobs = await platformQuery(`WITH claimed AS (
 SELECT m.id,w.email FROM public.platform_mail m JOIN public.platform_owner_whitelist w ON w.id=m.license_id
 WHERE m.sent_at IS NULL AND m.retry_at<=now() AND w.deleted_at IS NULL AND w.status='active'
 AND w.expires_at>now() AND (m.kind='active' OR (w.expires_at=m.due_at AND
 m.kind=CASE WHEN m.due_at<=now()+interval '24 hours' THEN '1' WHEN m.due_at<=now()+interval '72 hours' THEN '3' ELSE '7' END))
 ORDER BY m.retry_at LIMIT 20 FOR UPDATE OF m SKIP LOCKED)
 UPDATE public.platform_mail m SET retry_at=now()+interval '5 minutes'
 FROM claimed c WHERE m.id=c.id RETURNING m.id,c.email,m.due_at,m.kind`);
  for (const job of jobs.rows) {
    const active = job.kind === "active";
    try {
      await sendMail(
        job.email,
        active ? "Akun LumaPOS sudah aktif" : "Pengingat langganan LumaPOS",
        active
          ? `Pembayaran Anda berhasil. Masuk dengan email ini dan kata sandi Anda melalui Admin Utama di ${config.site}/login?owner=1`
          : `Masa aktif Anda berakhir pada ${dateWIB(job.due_at)}. Masuk sebagai Admin Utama dan pilih Perpanjang langganan di ${config.site}/renew`,
        job.id,
      );
      await platformQuery("UPDATE public.platform_mail SET sent_at=now() WHERE id=$1", [job.id]);
    } catch {
      console.warn("Email langganan tertunda. Pengiriman akan diulang.");
    }
  }
}
