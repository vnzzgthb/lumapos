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

type Message = {
  subject: string;
  preview: string;
  title: string;
  intro: string;
  label: string;
  value: string;
  note: string;
  action?: { text: string; path: "/login?owner=1" | "/renew" | `/reset#${string}` };
};

function escapeHtml(s: string) {
  return s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function renderMail(message: Message, security=false) {
  const config = security ? {site:securityOrigin(),mode:"security"} : snapConfig();
  if (!config) throw Error("Email unavailable");
  const { preview, title, intro, label, value, note, action } = message;
  const sandbox = config.mode === "sandbox";
  const url = action ? config.site + action.path : "";
  const text = [
    sandbox ? "LumaPOS · Simulasi Sandbox" : "LumaPOS",
    title,
    intro,
    label + "\n" + value,
    action && action.text + "\n" + url,
    note,
    "Email ini dikirim otomatis oleh LumaPOS.",
  ]
    .filter(Boolean)
    .join("\n\n");
  const html = `<!doctype html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#F4E7F8;font:16px/1.55 Arial,sans-serif;color:#1F1D36">
<div style="display:none;max-height:0;overflow:hidden">${escapeHtml(preview)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background:#FFFFFF;border-top:5px solid #7C5CBF;border-radius:16px">
<tr><td align="left" style="padding:28px 24px">
<div style="font-size:22px;font-weight:bold"><img src="${config.site}/icon-192.png" width="38" height="38" style="vertical-align:middle;margin-right:9px" alt="">LumaPOS</div>
${sandbox ? '<p style="color:#7C5CBF;font-size:13px">Simulasi Sandbox · Tanpa pembayaran riil</p>' : ""}
<h1 style="margin:24px 0 10px;font-size:24px;line-height:1.25">${escapeHtml(title)}</h1>
<p style="margin:0 0 20px">${escapeHtml(intro)}</p>
<div style="padding:18px 8px;background:#F4E7F8;text-align:center;border-radius:12px">
<div style="color:#1F1D36;font-size:14px;font-weight:bold">${escapeHtml(label)}</div>
<div style="margin-top:6px;font-weight:bold;${action ? "font-size:18px" : "font-size:32px;letter-spacing:5px;font-variant-numeric:tabular-nums"}">${escapeHtml(value)}</div>
</div>
${
  action
    ? `<p style="margin:22px 0;text-align:center"><a href="${url}" style="display:inline-block;background:#7C5CBF;color:#FFFFFF;text-decoration:none;padding:13px 22px;border-radius:10px;font-weight:bold">${escapeHtml(action.text)}</a></p>
<p style="font-size:13px">Jika tombol tidak berfungsi, buka tautan berikut di browser Anda.<br><a href="${url}" style="color:#7C5CBF;word-break:break-all">${url}</a></p>`
    : ""
}
<p style="margin:20px 0 0;font-size:14px">${escapeHtml(note)}</p>
</td></tr></table>
<p style="font-size:12px;color:#1F1D36">Email ini dikirim otomatis oleh LumaPOS.</p>
</td></tr></table></body></html>`;
  return { subject: message.subject, text, html };
}

export function sendOtp(to: string, otp: string, key: string) {
  return sendMail(
    to,
    {
      subject: "Kode verifikasi LumaPOS",
      preview: "Verifikasi alamat email untuk melanjutkan pendaftaran usaha Anda.",
      title: "Verifikasi email Anda",
      intro:
        "Masukkan kode berikut di halaman pendaftaran LumaPOS. Kode berlaku selama 10 menit dan hanya dapat digunakan satu kali.",
      label: "Kode verifikasi",
      value: otp,
      note: "Tim LumaPOS tidak pernah meminta kode ini. Jangan bagikan kepada siapa pun. Jika Anda tidak mendaftar, abaikan email ini.",
    },
    key,
  );
}

function securityOrigin(){
  const url=(process.env.BILLING_PUBLIC_URL || process.env.NEXT_PUBLIC_SITE_URL || "").trim().replace(/\/$/,"");
  if(!/^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/i.test(url)) throw Error("Invalid account site");
  return url;
}
export function sendSecurityMail(to:string,message:Message,key:string){
  if(!process.env.BILLING_RESEND_KEY?.trim() || !process.env.BILLING_EMAIL_FROM?.trim()) throw Error("Email unavailable");
  return sendMail(to,message,key,true);
}
async function sendMail(to: string, message: Message, key: string,security=false) {
  const content = renderMail(message,security);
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
    body: JSON.stringify({ from: process.env.BILLING_EMAIL_FROM?.trim(), to: [to], ...content }),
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
        {
          subject: active ? "Akun LumaPOS sudah aktif" : "Pengingat langganan LumaPOS",
          preview: active
            ? "Pembayaran terverifikasi. Anda sudah bisa mengelola toko."
            : "Periksa masa aktif dan pilih paket berikutnya.",
          title: active ? "Selamat datang di LumaPOS" : "Masa aktif segera berakhir",
          intro: active
            ? "Pembayaran Anda berhasil dan akun sudah aktif. Masuk sebagai Admin Utama dengan alamat email ini dan kata sandi yang Anda buat saat mendaftar."
            : "Agar akses ke toko tetap aktif, masuk sebagai Admin Utama dan pilih paket perpanjangan. Sisa masa aktif Anda tetap dihitung.",
          label: "Aktif hingga",
          value: dateWIB(job.due_at),
          action: active
            ? { text: "Masuk ke LumaPOS", path: "/login?owner=1" }
            : { text: "Perpanjang langganan", path: "/renew" },
          note: active
            ? "Setelah masuk, lengkapi profil toko dan tambahkan produk pertama Anda. Jaga kerahasiaan kata sandi dan kode verifikasi."
            : "Jika Anda baru saja membayar, periksa status pembayaran sebelum membuat tagihan baru.",
        },
        job.id,
      );
      await platformQuery("UPDATE public.platform_mail SET sent_at=now() WHERE id=$1", [job.id]);
    } catch {
      console.warn("Email langganan tertunda. Pengiriman akan diulang.");
    }
  }
}
