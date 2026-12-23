import { NextResponse } from "next/server";
import { dbQuery } from "@/lib/db/pool";
import {
  getServerSession,
  getSessionCookieOptions,
  LAST_ACTIVE_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  signSessionToken,
} from "@/lib/auth/session";
import { readJson } from "@/lib/api/routeHelpers";

export async function POST(request: Request) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await readJson(request);
  const currentPassword = typeof body?.currentPassword === "string" ? body.currentPassword : "";
  const newPassword = typeof body?.newPassword === "string" ? body.newPassword : "";
  if (
    newPassword.length < 8 ||
    newPassword.length > 72 ||
    !/[A-Za-z]/.test(newPassword) ||
    !/\d/.test(newPassword)
  ) {
    return NextResponse.json(
      { error: "Password baru wajib 8–72 karakter dan mengandung kombinasi huruf serta angka." },
      { status: 400 }
    );
  }

  try {
    // Jika bukan login pertama paksa (must_change_password = FALSE), wajib verifikasi password/PIN lama
    const userCheck = await dbQuery<{
      must_change_password: boolean;
      has_pass: boolean;
      pass_ok: boolean;
      pin_ok: boolean;
    }>(
      `SELECT
         COALESCE(u.must_change_password, FALSE) AS must_change_password,
         (u.password_hash IS NOT NULL) AS has_pass,
         (u.password_hash IS NOT NULL AND u.password_hash = crypt($2, u.password_hash)) AS pass_ok,
         EXISTS (
           SELECT 1 FROM public.staff_memberships sm
           WHERE sm.user_id = u.id
             AND sm.pin_hash IS NOT NULL
             AND sm.pin_hash = crypt($2, sm.pin_hash)
         ) AS pin_ok
       FROM public.app_users u
       WHERE u.id = $1
       LIMIT 1`,
      [session.userId, currentPassword]
    );
    const uRow = userCheck.rows[0];
    if (uRow && !uRow.must_change_password) {
      if (!currentPassword) {
        return NextResponse.json(
          { error: "Masukkan password / PIN saat ini untuk keamanan verifikasi." },
          { status: 400 }
        );
      }
      const verified = uRow.has_pass ? uRow.pass_ok : uRow.pin_ok;
      if (!verified) {
        return NextResponse.json(
          { error: "Password / PIN saat ini salah." },
          { status: 400 }
        );
      }
    }

    await dbQuery(
      `UPDATE public.app_users
       SET password_hash = crypt($1, gen_salt('bf', 10)),
           must_change_password = FALSE,
           failed_login_attempts = 0,
           locked_until = NULL,
           updated_at = NOW()
       WHERE id = $2`,
      [newPassword, session.userId]
    );

    if (session.businessId) {
      await dbQuery(
        `UPDATE public.staff_memberships
         SET pin_hash = crypt($1, gen_salt('bf', 10)),
             pin_failed_attempts = 0,
             pin_locked_until = NULL,
             updated_at = NOW()
         WHERE user_id = $2 AND business_id = $3 AND role = 'owner'`,
        [newPassword, session.userId, session.businessId]
      );
    }

    const token = await signSessionToken({
      ...session,
      mustChangePassword: false,
    });
    const destination = session.isPlatformAdmin && !session.businessId
      ? "/superadmin"
      : !session.businessId
      ? "/onboarding"
      : ["owner", "co_owner_finance"].includes(session.role)
      ? "/owner"
      : "/pos";

    const cookieOpts = getSessionCookieOptions(request);
    const res = NextResponse.json({ data: { ok: true, destination } });
    res.cookies.set(SESSION_COOKIE_NAME, token, cookieOpts);
    res.cookies.set(LAST_ACTIVE_COOKIE_NAME, String(Date.now()), cookieOpts);
    return res;
  } catch (err) {
    console.error("POST /api/auth/change-password error:", err);
    return NextResponse.json(
      { error: "Gagal menyimpan password baru ke database." },
      { status: 500 }
    );
  }
}
