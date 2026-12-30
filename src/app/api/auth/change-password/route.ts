import { active as activeAccount } from "@/lib/auth/accounts";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { authQuery } from "@/lib/db/pool";
import {
  getServerSession,
  getSessionCookieOptions,
  LAST_ACTIVE_COOKIE_NAME,
  signActivity,
  PIN_LOCK_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  signSessionToken,
} from "@/lib/auth/session";
import { readJson } from "@/lib/api/routeHelpers";

export async function POST(request: Request) {
  const session = await getServerSession();
  if (!session || (process.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW!=="true" && !(await activeAccount(session)))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const cookieStore = await cookies();
  if (cookieStore.get(PIN_LOCK_COOKIE_NAME)?.value === "1") {
    return NextResponse.json(
      { error: "PIN_LOCKED: Buka kunci layar PIN terlebih dahulu sebelum mengubah kredensial." },
      { status: 423 }
    );
  }

  const body = await readJson(request, 16 * 1024);
  const currentPassword = typeof body?.currentPassword === "string" ? body.currentPassword : "";
  const newPassword = typeof body?.newPassword === "string" ? body.newPassword : "";

  try {
    // Jika bukan login pertama paksa (must_change_password = FALSE), wajib verifikasi password/PIN lama
    const userCheck = await authQuery<{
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
             AND sm.business_id = $3 AND sm.outlet_id IS NOT DISTINCT FROM $4::uuid
             AND sm.is_active = TRUE
             AND sm.pin_hash IS NOT NULL
             AND sm.pin_hash = crypt($2, sm.pin_hash)
         ) AS pin_ok
       FROM public.app_users u
       WHERE u.id = $1
       LIMIT 1`,
      [session.userId, currentPassword, session.businessId ?? null, session.outletId ?? null], session.userId
    );
    const uRow = userCheck.rows[0];
    const isStaffPinAccount =
      session.role !== "owner" && !session.isPlatformAdmin && !uRow?.must_change_password;

    if (isStaffPinAccount) {
      if (!/^\d{6}$/.test(newPassword.trim())) {
        return NextResponse.json(
          { error: "PIN login pegawai baru wajib tepat 6 digit angka." },
          { status: 400 }
        );
      }
    } else if (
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

    if (uRow && !uRow.must_change_password) {
      if (!currentPassword) {
        return NextResponse.json(
          { error: "Masukkan password / PIN saat ini untuk keamanan verifikasi." },
          { status: 400 }
        );
      }
      const verified = isStaffPinAccount
        ? uRow.pin_ok || uRow.pass_ok
        : uRow.has_pass
        ? uRow.pass_ok
        : uRow.pin_ok;
      if (!verified) {
        return NextResponse.json(
          { error: "Password / PIN saat ini salah." },
          { status: 400 }
        );
      }
    }

    if (isStaffPinAccount) {
      // Pegawai non-owner login menggunakan PIN 6 digit pada staff_memberships.pin_hash
      await authQuery(
        `UPDATE public.staff_memberships
         SET pin_hash = crypt($1, gen_salt('bf', 10)),
             pin_failed_attempts = 0,
             pin_locked_until = NULL,
             updated_at = NOW()
         WHERE user_id = $2 AND business_id = $3 AND outlet_id IS NOT DISTINCT FROM $4::uuid AND is_active = TRUE`,
        [newPassword.trim(), session.userId, session.businessId, session.outletId ?? null], session.userId
      );
    } else {
      // Owner / Superadmin: perbarui HANYA app_users.password_hash (jangan timpa pin_hash 6 digit /pin-lock!)
      await authQuery(
        `UPDATE public.app_users
         SET password_hash = crypt($1, gen_salt('bf', 10)),
             must_change_password = FALSE,
             failed_login_attempts = 0,
             locked_until = NULL,
             updated_at = NOW()
         WHERE id = $2`,
        [newPassword, session.userId]
      );
    }

    const token = await signSessionToken({
      ...session,
      mustChangePassword: false,
    });
    const destination =
      session.isPlatformAdmin && !session.businessId
        ? "/superadmin"
        : !session.businessId
        ? "/onboarding"
        : session.role === "warehouse_staff"
        ? "/owner/inventory"
        : ["owner", "co_owner_finance"].includes(session.role)
        ? "/owner"
        : "/pos";

    const cookieOpts = getSessionCookieOptions(request);
    const res = NextResponse.json({ data: { ok: true, destination } });
    res.cookies.set(SESSION_COOKIE_NAME, token, cookieOpts);
    res.cookies.set(LAST_ACTIVE_COOKIE_NAME, await signActivity(session.sessionId), cookieOpts);
    return res;
  } catch {
    console.error("POST /api/auth/change-password error");
    return NextResponse.json(
      { error: "Gagal menyimpan kredensial baru ke database." },
      { status: 500 }
    );
  }
}
