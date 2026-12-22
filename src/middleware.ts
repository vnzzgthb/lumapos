import { NextResponse, type NextRequest } from "next/server";
import {
  getSessionCookieOptions,
  LAST_ACTIVE_COOKIE_NAME,
  PIN_LOCK_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  SESSION_IDLE_TIMEOUT_MS,
  verifySessionToken,
} from "@/lib/auth/session";

const OWNER_DASHBOARD_ROLES = ["owner", "co_owner_finance"];

function clearAuthCookies(response: NextResponse) {
  response.cookies.delete(SESSION_COOKIE_NAME);
  response.cookies.delete(LAST_ACTIVE_COOKIE_NAME);
  response.cookies.delete(PIN_LOCK_COOKIE_NAME);
  return response;
}

export async function middleware(request: NextRequest) {
  const demoMode = process.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW === "true";
  const pathname = request.nextUrl.pathname;
  const isOwnerRoute = pathname.startsWith("/owner");
  const isPosRoute = pathname.startsWith("/pos");
  const isSuperAdminRoute = pathname.startsWith("/superadmin");
  const isPinLockRoute = pathname.startsWith("/pin-lock");
  const isChangePasswordRoute = pathname.startsWith("/change-password");
  const isLoginRoute = pathname.startsWith("/login");
  const isOnboarding = pathname.startsWith("/onboarding");
  const isApiRoute = pathname.startsWith("/api/");
  const isProtected =
    isOwnerRoute ||
    isPosRoute ||
    isPinLockRoute ||
    isSuperAdminRoute ||
    isChangePasswordRoute;

  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const lastActiveRaw = request.cookies.get(LAST_ACTIVE_COOKIE_NAME)?.value;
  const isPinLocked = request.cookies.get(PIN_LOCK_COOKIE_NAME)?.value === "1";

  let session = token ? await verifySessionToken(token) : null;
  let idleExpired = false;

  if (session) {
    if (!lastActiveRaw) {
      idleExpired = true;
      session = null;
    } else {
      const lastActive = Number(lastActiveRaw);
      if (!Number.isFinite(lastActive) || Date.now() - lastActive > SESSION_IDLE_TIMEOUT_MS) {
        idleExpired = true;
        session = null;
      }
    }
  }

  // Root localhost:3200 selalu ke /login bila belum login atau sesi idle/lama
  if (pathname === "/") {
    const dest = request.nextUrl.clone();
    dest.search = "";
    if (!session) {
      dest.pathname = "/login";
      if (idleExpired) dest.searchParams.set("reason", "idle_timeout");
      return clearAuthCookies(NextResponse.redirect(dest));
    }
    if (session.mustChangePassword) {
      dest.pathname = "/change-password";
    } else if (isPinLocked) {
      dest.pathname = "/pin-lock";
    } else if (session.isPlatformAdmin && !session.businessId) {
      dest.pathname = "/superadmin";
    } else if (!session.businessId && !demoMode) {
      dest.pathname = "/onboarding";
    } else if (OWNER_DASHBOARD_ROLES.includes(session.role)) {
      dest.pathname = "/owner";
    } else {
      dest.pathname = "/pos";
    }
    return NextResponse.redirect(dest);
  }

  // Wajib login untuk seluruh rute terlindungi & bersihkan cookie basi jika idle/kadaluarsa
  if (!session && (isProtected || isOnboarding)) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = "";
    if (idleExpired) {
      loginUrl.searchParams.set("reason", "idle_timeout");
    } else if (isOwnerRoute || isPosRoute) {
      loginUrl.searchParams.set("next", pathname);
    }
    return clearAuthCookies(NextResponse.redirect(loginUrl));
  }

  if (isLoginRoute) {
    if (idleExpired || (token && !session)) {
      return clearAuthCookies(NextResponse.next());
    }
    if (session) {
      const homeUrl = request.nextUrl.clone();
      homeUrl.search = "";
      if (session.mustChangePassword) {
        homeUrl.pathname = "/change-password";
      } else if (isPinLocked) {
        homeUrl.pathname = "/pin-lock";
      } else if (session.isPlatformAdmin && !session.businessId) {
        homeUrl.pathname = "/superadmin";
      } else if (!session.businessId && !demoMode) {
        homeUrl.pathname = "/onboarding";
      } else if (OWNER_DASHBOARD_ROLES.includes(session.role)) {
        homeUrl.pathname = "/owner";
      } else {
        homeUrl.pathname = "/pos";
      }
      return NextResponse.redirect(homeUrl);
    }
  }

  // Wajib ganti password pada login pertama sebelum mengakses halaman lain
  if (session && session.mustChangePassword && !isChangePasswordRoute && !isApiRoute) {
    const cpUrl = request.nextUrl.clone();
    cpUrl.pathname = "/change-password";
    cpUrl.search = "";
    return NextResponse.redirect(cpUrl);
  }
  if (session && !session.mustChangePassword && isChangePasswordRoute) {
    const dest = request.nextUrl.clone();
    dest.search = "";
    dest.pathname = session.isPlatformAdmin && !session.businessId
      ? "/superadmin"
      : !session.businessId && !demoMode
      ? "/onboarding"
      : OWNER_DASHBOARD_ROLES.includes(session.role)
      ? "/owner"
      : "/pos";
    return NextResponse.redirect(dest);
  }

  // Kunci layar PIN aktif: cegah bypass ke /pos atau /owner sebelum PIN dibuka
  if (session && isPinLocked && (isOwnerRoute || isPosRoute)) {
    const pinUrl = request.nextUrl.clone();
    pinUrl.pathname = "/pin-lock";
    pinUrl.search = "";
    return NextResponse.redirect(pinUrl);
  }

  if (session && !session.businessId && !demoMode && (isOwnerRoute || isPosRoute)) {
    const onboardingUrl = request.nextUrl.clone();
    onboardingUrl.pathname = "/onboarding";
    onboardingUrl.search = "";
    return NextResponse.redirect(onboardingUrl);
  }

  // Khusus Pemilik Tools (Super Admin)
  if (session && isSuperAdminRoute && !session.isPlatformAdmin) {
    const dest = request.nextUrl.clone();
    dest.pathname = OWNER_DASHBOARD_ROLES.includes(session.role) ? "/owner" : "/pos";
    dest.search = "";
    return NextResponse.redirect(dest);
  }

  // RBAC Ketat: Pegawai (cashier, outlet_manager, warehouse_staff) DILARANG mengakses Dashboard Utama /owner/*
  if (session && isOwnerRoute && !OWNER_DASHBOARD_ROLES.includes(session.role)) {
    const posUrl = request.nextUrl.clone();
    posUrl.pathname = "/pos";
    posUrl.search = "";
    return NextResponse.redirect(posUrl);
  }

  // Perpanjang timestamp aktivitas terakhir pada sesi aktif (tanpa maxAge = session cookie)
  const response = NextResponse.next();
  if (session && (isProtected || isOnboarding || isApiRoute)) {
    response.cookies.set(
      LAST_ACTIVE_COOKIE_NAME,
      String(Date.now()),
      getSessionCookieOptions(request)
    );
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
