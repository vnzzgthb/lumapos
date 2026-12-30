import { checkSessionRevokedStatus } from "@/lib/api/routeHelpers";
import { after, NextResponse } from "next/server";
import { createHmac, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { authQuery, platformQuery, withAuthTransaction } from "@/lib/db/pool";
import { lockAccount, PLATFORM_ID, verifyFactor } from "./factors";
import type { SessionPayload } from "./session";
import { sendSecurityMail } from "@/lib/platform/mail";
import { dateWIB } from "@/lib/platform/billing";

export const fail = (error: string, status = 400) =>
  NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
export const ok = (data: object) =>
  NextResponse.json({ data }, { headers: { "Cache-Control": "private, no-store" } });
export const digest = (value: string) =>
  createHmac("sha256", process.env.AUTH_SECRET!)
    .update("account:" + value)
    .digest("hex");

// Atomically claim a slot before expensive checks, shared across web workers.
export async function allow(scope: string, limit: number, seconds: number) {
  const r = await authQuery(
    `INSERT INTO public.auth_limits(bucket,hits,until_at)
    VALUES($1,1,now()+$2*interval '1 second') ON CONFLICT(bucket) DO UPDATE SET
    hits=CASE WHEN auth_limits.until_at<=now() THEN 1 ELSE auth_limits.hits+1 END,
    until_at=CASE WHEN auth_limits.until_at<=now() THEN excluded.until_at ELSE auth_limits.until_at END
    WHERE auth_limits.until_at<=now() OR auth_limits.hits<=$3 RETURNING hits`,
    [digest(scope), seconds, limit],
  );
  if (Math.random() < 0.02) await authQuery("DELETE FROM public.auth_limits WHERE until_at<=now()");
  if (r.rows[0]?.hits === limit + 1) {
    const kind = scope.startsWith("reset-") ? "limit_recovery"
      : /^(manage|confirm):/.test(scope) ? "limit_account" : "limit_login";
    await authQuery("INSERT INTO public.security_events(kind) VALUES($1)", [kind]);
    return false;
  }
  return !!r.rowCount;
}

export function deviceName(ua: string) {
  const browser = /Edg/.test(ua)
    ? "Edge"
    : /Firefox|FxiOS/.test(ua)
      ? "Firefox"
      : /Chrome|CriOS/.test(ua)
        ? "Chrome"
        : /Safari/.test(ua)
          ? "Safari"
          : "Browser";
  const os = /Android/.test(ua)
    ? "Android"
    : /iPhone|iPad/.test(ua)
      ? "iOS"
      : /Windows/.test(ua)
        ? "Windows"
        : /Macintosh/.test(ua)
          ? "macOS"
          : /Linux/.test(ua)
            ? "Linux"
            : "perangkat lain";
  return browser + " · " + os;
}

export async function active(s: SessionPayload) {
  if (!s.sessionId) return false;
  if (s.businessId) return (await checkSessionRevokedStatus(s)) === "active";
  const result = await authQuery(
    "SELECT 1 FROM public.auth_devices WHERE user_id=$1 AND id=$2 AND revoked_at IS NULL AND created_at>now()-interval '2 hours'",
    [s.userId, s.sessionId],
  );
  return !!result.rowCount;
}

export async function revoke(client: PoolClient, id: string, except: string | null = null) {
  await client.query(
    "UPDATE public.active_sessions SET is_revoked=true,revoked_at=now() WHERE user_id=$1 AND NOT is_revoked AND id IS DISTINCT FROM $2",
    [id, except],
  );
  await client.query(
    "UPDATE public.auth_devices SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL AND id IS DISTINCT FROM $2",
    [id, except],
  );
}

type Login = {
  id: string;
  business?: string | null;
  outlet?: string | null;
  ua: string;
  ip: string | null;
  password: string;
  factor: string;
  email: string;
};
export async function loginSession(a: Login) {
  const device = deviceName(a.ua);
  const result = await withAuthTransaction(a.id, async (client) => {
    await lockAccount(client, a.id);
    let address: string | undefined;
    if (a.id === PLATFORM_ID) {
      address = process.env.PLATFORM_SECURITY_EMAIL?.trim();
    } else {
      // Recheck the credential under lock so a concurrent reset cannot issue a stale session.
      const {
        rows: [user],
      } = await client.query(
        `SELECT email,is_email_verified,password_hash IS NULL AS legacy,
        password_hash=crypt($2,password_hash) AS matched FROM public.app_users
        WHERE id=$1 AND email=$3 AND (locked_until IS NULL OR locked_until<=now()) FOR UPDATE`,
        [a.id, a.password, a.email],
      );
      if (!user || (!user.legacy && !user.matched))
        return fail("Masuk ulang dengan kata sandi terbaru.", 401);
      if (user.is_email_verified && !/\.local$/i.test(user.email)) address = user.email;
    }
    const status = await verifyFactor(client, a.id, a.factor);
    if (status === "required") return ok({ factorRequired: true });
    if (status === "invalid")
      return fail("Kode salah atau sudah digunakan. Tunggu kode baru atau gunakan kode pemulihan.", 401);
    if (a.id !== PLATFORM_ID) {
      await client.query(
        "UPDATE public.app_users SET failed_login_attempts=0,locked_until=NULL,last_login_at=now() WHERE id=$1",
        [a.id],
      );
      await revoke(client, a.id);
    }
    const session = a.business
      ? await client.query(
          `INSERT INTO public.active_sessions
      (business_id,user_id,outlet_id,device_fingerprint,device_name,ip_address,user_agent)
      VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
          [a.business, a.id, a.outlet, "owner-" + a.id.slice(0, 8), device, a.ip, a.ua.slice(0, 512)],
        )
      : await client.query(
          "INSERT INTO public.auth_devices(user_id,device_name) VALUES($1,$2) RETURNING id",
          [a.id, device],
        );
    if (!a.business)
      await client.query("DELETE FROM public.auth_devices WHERE created_at<now()-interval '30 days'");
    return { sessionId: String(session.rows[0].id), address, recovery: status === "recovery" };
  });
  if (result instanceof NextResponse) return result;
  const to = result.address;
  if (to && process.env.BILLING_RESEND_KEY && process.env.BILLING_EMAIL_FROM) {
    after(async () => {
      try {
        if (
          a.id !== PLATFORM_ID &&
          !(
            await platformQuery(
              `SELECT 1 FROM public.platform_owner_whitelist w JOIN public.platform_mail m ON m.license_id=w.id
            WHERE w.user_id=$1 AND lower(w.email)=lower($2) AND m.kind='active' AND w.deleted_at IS NULL`,
              [a.id, to],
            )
          ).rowCount
        )
          return;
        await sendSecurityMail(
          to,
          {
            subject: "Login baru di LumaPOS",
            title: "Ada login baru",
            preview: "Periksa aktivitas masuk akun Anda.",
            intro:
              "Akun Anda diakses melalui " +
              device +
              "." +
              (result.recovery ? " Satu kode pemulihan telah digunakan." : ""),
            label: "Waktu masuk",
            value: dateWIB(Date.now()),
            note: "Jika ini bukan Anda, buka LumaPOS dari alamat yang Anda kenal. Putuskan sesi asing dan segera ubah kata sandi.",
          },
          randomUUID(),
        );
      } catch {
        console.warn("Notifikasi login tidak terkirim.");
      }
    });
  }
  return result.sessionId;
}
