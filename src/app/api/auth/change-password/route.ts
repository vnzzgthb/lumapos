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
