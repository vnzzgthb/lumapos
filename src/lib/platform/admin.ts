import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import type { PoolClient } from "pg";
import { getServerSession, PIN_LOCK_COOKIE_NAME, type SessionPayload } from "@/lib/auth/session";
import { withAuthTransaction } from "@/lib/db/pool";
import {
  getPlatformAdminUsername,
  isPlatformAdminEmail,
  verifyPlatformAdminCredentials,
} from "@/lib/auth/platformAdmin";
import { lockAccount, PLATFORM_ID, verifyFactor } from "@/lib/auth/factors";
import { active, allow, fail } from "@/lib/auth/accounts";
import type { LicenseEvent } from "./licenses";

export async function requireSuperAdmin() {
  const session = await getServerSession();
  if (
    !session?.isPlatformAdmin ||
    !isPlatformAdminEmail(session.email) ||
    session.mustChangePassword ||
    process.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW === "true"
  ) {
    return {
      response: NextResponse.json({ error: "Forbidden: Khusus Super Admin." }, { status: 403 }),
    };
  }
  if (!(await active(session))) {
    const response = NextResponse.json({ error: "SESSION_REVOKED" }, { status: 401 });
    response.cookies.delete("lumapos_session");
    return { response };
  }
  const cookieStore = await cookies();
  if (cookieStore.get(PIN_LOCK_COOKIE_NAME)?.value === "1") {
    return {
      response: NextResponse.json(
        { error: "PIN_LOCKED: Layar sedang terkunci PIN. Buka kunci terlebih dahulu." },
        { status: 423 },
      ),
    };
  }
  return { session };
}

// Only record the license snapshot. Never persist temporary passwords, phone or notes in history.
export async function recordChange(
  client: PoolClient,
  id: string,
  action: LicenseEvent["action"],
  actor: string,
) {
  await client.query(
    `UPDATE public.platform_owner_whitelist SET updated_at=clock_timestamp(),
       license_history=jsonb_build_array(jsonb_build_object(
         'at', clock_timestamp(), 'actor', $2::text, 'action', $3::text, 'status', status,
         'expires_at', expires_at, 'max_outlets', max_outlets, 'max_staff', max_staff, 'plan_name', plan_name
       )) || (license_history - 19) WHERE id=$1`,
    [id, actor, action],
  );
}

// Verify credentials for this request only. Never issue a reusable elevated session.
export async function confirmAdmin(session: SessionPayload, body: Record<string, unknown>) {
  if (!session.isPlatformAdmin || !session.sessionId) return fail("Masuk kembali.", 401);
  if (!(await allow("confirm:" + session.userId, 12, 300)))
    return fail("Tunggu lima menit sebelum mencoba lagi.", 429);
  return withAuthTransaction(session.userId, async (client) => {
    await lockAccount(client, session.userId);
    const device = await client.query(
      session.businessId
        ? `SELECT 1 FROM public.active_sessions WHERE id=$1 AND user_id=$2 AND NOT is_revoked
           AND business_id=$3 AND outlet_id IS NOT DISTINCT FROM $4::uuid
           AND created_at>now()-interval '2 hours' FOR UPDATE`
        : `SELECT 1 FROM public.auth_devices WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL
           AND created_at>now()-interval '2 hours' FOR UPDATE`,
      session.businessId
        ? [session.sessionId, session.userId, session.businessId, session.outletId ?? null]
        : [session.sessionId, session.userId],
    );
    if (!device.rowCount) return fail("Sesi berakhir.", 401);
    const pass = typeof body.confirmPassword === "string" ? body.confirmPassword : "";
    const code = typeof body.confirmCode === "string" ? body.confirmCode.trim() : "";
    if (
      pass &&
      pass.length <= 512 &&
      code.length <= 64 &&
      (session.userId === PLATFORM_ID
        ? verifyPlatformAdminCredentials(getPlatformAdminUsername(), pass)
        : (
            await client.query(
              `SELECT 1 FROM public.app_users WHERE id=$1 AND email=$2 AND password_hash=crypt($3,password_hash)
             AND NOT must_change_password AND (locked_until IS NULL OR locked_until<=now()) FOR UPDATE`,
              [session.userId, session.email, pass],
            )
          ).rowCount === 1)
    ) {
      const result = await verifyFactor(client, session.userId, code);
      if (result === "off" || result === "verified" || result === "recovery") return null;
    }
    await client.query("INSERT INTO public.security_events(kind) VALUES('confirm_failed')");
    return fail("Konfirmasi gagal. Periksa kata sandi dan gunakan kode baru jika Authenticator aktif.", 403);
  });
}
