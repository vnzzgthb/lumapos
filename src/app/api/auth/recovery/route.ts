import { after } from "next/server";
import { randomBytes, randomUUID } from "node:crypto";
import { allow, digest, fail, ok, revoke } from "@/lib/auth/accounts";
import { lockAccount, PLATFORM_ID } from "@/lib/auth/factors";
import { isPlatformAdminEmail } from "@/lib/auth/platformAdmin";
import { extractClientIp } from "@/lib/auth/rateLimit";
import { readJson } from "@/lib/api/routeHelpers";
import { authQuery, platformQuery, withAuthTransaction } from "@/lib/db/pool";
import { sendSecurityMail } from "@/lib/platform/mail";

// Only paid, email-verified self-service identities may use this flow.
async function issue(email: string) {
  if (isPlatformAdminEmail(email) || email.endsWith(".local")) return;
  const {
    rows: [owner],
  } = await platformQuery(
    `SELECT w.user_id FROM public.platform_owner_whitelist w
    JOIN public.app_users u ON u.id=w.user_id AND lower(u.email)=lower(w.email)
    WHERE lower(w.email)=$1 AND w.status='active' AND w.deleted_at IS NULL
    AND EXISTS(SELECT 1 FROM public.platform_mail m WHERE m.license_id=w.id AND m.kind='active')`,
    [email],
  );
  if (!owner?.user_id || owner.user_id === PLATFORM_ID) return;
  const token = randomBytes(32).toString("base64url");
  const stored = await withAuthTransaction(owner.user_id, async (client) => {
    await lockAccount(client, owner.user_id);
    await client.query("SELECT id FROM public.app_users WHERE id=$1 FOR UPDATE", [owner.user_id]);
    return client.query(
      `INSERT INTO public.auth_resets(user_id,digest,until_at)
    SELECT id,$2,now()+interval '15 minutes' FROM public.app_users
    WHERE id=$1 AND lower(email)=$3 AND is_email_verified AND NOT must_change_password
    ON CONFLICT(user_id) DO UPDATE SET digest=excluded.digest,until_at=excluded.until_at`,
      [owner.user_id, digest(token), email],
    );
  });
  if (!stored.rowCount) return;
  await sendSecurityMail(
    email,
    {
      subject: "Atur ulang kata sandi LumaPOS",
      title: "Buat kata sandi baru",
      preview: "Tautan pemulihan akun Anda berlaku 15 menit.",
      intro:
        "Kami menerima permintaan penggantian kata sandi. Gunakan tautan ini hanya jika Anda yang meminta.",
      label: "Tautan sekali pakai",
      value: "Berlaku 15 menit",
      action: { text: "Atur ulang kata sandi", path: ("/reset#" + token) as `/reset#${string}` },
      note: "Jangan teruskan email ini. Jika Anda tidak meminta perubahan, abaikan email ini. Verifikasi dua langkah tetap berlaku.",
    },
    randomUUID(),
  );
}
export async function POST(request: Request) {
  if (process.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW === "true") return fail("Tidak tersedia di demo.", 403);
  try {
    if (Number(request.headers.get("content-length")) > 4096) return fail("Data terlalu besar.", 413);
    const data = await readJson(request, 16 * 1024);
    if (!data) return fail("Data tidak valid.");
    if (!(await allow("reset-ip:" + (extractClientIp(request) ?? "local"), 20, 900)))
      return fail("Tunggu 15 menit.", 429);
    if (data.action === "request") {
      const email = typeof data.email === "string" ? data.email.trim().toLowerCase() : "";
      if (email.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail("Periksa email.");
      if ((await allow("reset-email:" + email, 1, 60)) && (await allow("reset-hour:" + email, 5, 3600))) {
        after(async () => {
          try {
            await issue(email);
          } catch {
            console.warn("Pengiriman email pemulihan tertunda.");
          }
        });
      }
      return ok({ sent: true });
    }
    const token = typeof data.token === "string" ? data.token : "";
    if (data.action !== "reset" || !/^[\w-]{43}$/.test(token)) return fail("Tautan tidak berlaku.");
    const password = typeof data.password === "string" ? data.password : "";
    if (password.trim().length < 12 || Buffer.byteLength(password) > 72 || password.includes("\0"))
      return fail("Gunakan minimal 12 karakter dan maksimal 72 byte.");
    const hash = digest(token);
    const {
      rows: [row],
    } = await authQuery("SELECT user_id FROM public.auth_resets WHERE digest=$1 AND until_at>now()", [hash]);
    if (!row) return fail("Tautan sudah dipakai atau kedaluwarsa.");
    const id = row.user_id;
    return await withAuthTransaction(id, async (client) => {
      await lockAccount(client, id);
      const {
        rows: [u],
      } = await client.query(
        `SELECT email FROM public.app_users WHERE id=$1 AND is_email_verified
        AND NOT must_change_password AND EXISTS(SELECT 1 FROM public.platform_owner_whitelist WHERE user_id=$1 AND status='active') FOR UPDATE`,
        [id],
      );
      if (!u || id === PLATFORM_ID || isPlatformAdminEmail(u.email)) return fail("Tautan tidak berlaku.");
      const used = await client.query(
        "DELETE FROM public.auth_resets WHERE user_id=$1 AND digest=$2 AND until_at>clock_timestamp()",
        [id, hash],
      );
      if (!used.rowCount) return fail("Tautan sudah dipakai atau kedaluwarsa.");
      await client.query(
        "UPDATE public.app_users SET password_hash=crypt($2,gen_salt('bf',10)),failed_login_attempts=0,locked_until=NULL,updated_at=now() WHERE id=$1",
        [id, password],
      );
      await revoke(client, id);
      return ok({ saved: true });
    });
  } catch {
    return fail("Pemulihan akun belum tersedia.", 503);
  }
}
