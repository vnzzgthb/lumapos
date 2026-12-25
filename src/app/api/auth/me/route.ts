import { NextResponse } from "next/server";
import { authQuery } from "@/lib/db/pool";
import {
  getServerSession,
  getSessionCookieOptions,
  LAST_ACTIVE_COOKIE_NAME,
  PIN_LOCK_COOKIE_NAME,
  SESSION_COOKIE_NAME,
} from "@/lib/auth/session";
import { checkTenantAccessByBusinessId } from "@/lib/auth/platformAdmin";

export async function GET(request: Request) {
  const session = await getServerSession();
  if (!session) {
    const res = NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    res.cookies.delete(SESSION_COOKIE_NAME);
    res.cookies.delete(LAST_ACTIVE_COOKIE_NAME);
    res.cookies.delete(PIN_LOCK_COOKIE_NAME);
    return res;
  }

  const demoMode = process.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW === "true";
  if (!demoMode && session.sessionId && process.env.DATABASE_URL) {
    try {
      const check = await authQuery<{ is_revoked: boolean }>(
        "SELECT is_revoked FROM public.active_sessions WHERE id = $1 LIMIT 1",
        [session.sessionId]
      );
      if (check.rows.length === 0 || check.rows[0].is_revoked) {
        const res = NextResponse.json({ error: "SESSION_REVOKED" }, { status: 401 });
        res.cookies.delete(SESSION_COOKIE_NAME);
        res.cookies.delete(LAST_ACTIVE_COOKIE_NAME);
        res.cookies.delete(PIN_LOCK_COOKIE_NAME);
        return res;
      }
    } catch {
      return NextResponse.json(
        { error: "Verifikasi sesi database sementara tidak tersedia." },
        { status: 503 }
      );
    }
  }

  let licenseExpiresAt: string | null = null;
  if (!demoMode && session.businessId && process.env.DATABASE_URL && !session.isPlatformAdmin) {
    const access = await checkTenantAccessByBusinessId(session.businessId);
    if (!access.ok) {
      if (access.reason === "db_error") {
        return NextResponse.json(
          { error: "Verifikasi lisensi database sementara tidak tersedia." },
          { status: 503 }
        );
      }
      const res = NextResponse.json(
        { error: "Akses usaha sedang ditangguhkan atau masa langganan berakhir." },
        { status: 403 }
      );
      res.cookies.delete(SESSION_COOKIE_NAME);
      res.cookies.delete(LAST_ACTIVE_COOKIE_NAME);
      res.cookies.delete(PIN_LOCK_COOKIE_NAME);
      return res;
    }
    licenseExpiresAt = access.expiresAt ?? null;
  }

  const res = NextResponse.json({
    data: {
      userId: session.userId,
      email: session.email,
      fullName: session.fullName,
      role: session.role,
      businessId: session.businessId ?? null,
      outletId: session.outletId ?? null,
      sessionId: session.sessionId ?? null,
      isPlatformAdmin: session.isPlatformAdmin === true,
      mustChangePassword: session.mustChangePassword === true,
      licenseExpiresAt,
    },
  });
  res.cookies.set(LAST_ACTIVE_COOKIE_NAME, String(Date.now()), getSessionCookieOptions(request));
  return res;
}
