import { NextResponse, type NextRequest } from "next/server";
import {
  getSessionCookieOptions,
  isHttpsRequest,
  LAST_ACTIVE_COOKIE_NAME,
  PIN_LOCK_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  signActivity,
  validActivity,
  verifySessionToken,
} from "@/lib/auth/session";

const OWNER_DASHBOARD_ROLES = ["owner", "co_owner_finance"];
const WAREHOUSE_ALLOWED_PATHS = ["/owner/inventory", "/owner/purchases"];
const PIN_LOCK_EXEMPT_API_PREFIXES = [
  "/api/pos/pin",
  "/api/auth/logout",
  "/api/auth/me",
  "/api/health",
  "/api/receipt/",
];
const MUST_CHANGE_EXEMPT_API_PREFIXES = [
  "/api/auth/change-password",
  "/api/auth/logout",
  "/api/auth/me",
  "/api/health",
  "/api/receipt/",
];

function homePathForSession(
  session: { role: string; businessId?: string | null; isPlatformAdmin?: boolean },
  demoMode: boolean
): string {
  if (session.isPlatformAdmin && !session.businessId) return "/superadmin";
  if (!session.businessId && !demoMode) return "/onboarding";
  if (session.role === "warehouse_staff") return "/owner/inventory";
  if (OWNER_DASHBOARD_ROLES.includes(session.role)) return "/owner";
  return "/pos";
}

function clearAuthCookies(response: NextResponse) {
  response.cookies.delete(SESSION_COOKIE_NAME);
  response.cookies.delete(LAST_ACTIVE_COOKIE_NAME);
  response.cookies.delete(PIN_LOCK_COOKIE_NAME);
  return response;
}

// Browser mutations must come from this host. The two machine APIs use
// their own bearer/signature checks and never authorize with a session cookie.
function sameOriginWrite(request: NextRequest) {
  const site = request.headers.get("sec-fetch-site");
  if (site === "cross-site" || site === "same-site") return false;
  const host = request.headers.get("host");
  const origin = request.headers.get("origin");
  const source = origin ?? request.headers.get("referer");
  if (!host || !source) return false;
  try {
    const target = new URL((isHttpsRequest(request) ? "https://" : "http://") + host);
    const supplied = new URL(source);
    return supplied.origin === target.origin && (!origin || origin === supplied.origin);
  } catch {
    return false;
  }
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
  if (isApiRoute && !["GET", "HEAD", "OPTIONS"].includes(request.method) &&
      pathname !== "/api/channel" && pathname !== "/api/notifications/midtrans" &&
      !sameOriginWrite(request)) {
    return NextResponse.json({ error: "Asal permintaan tidak sesuai." }, { status: 403 });
  }
  // Public opt-out is authorized only by its token. Keep the same-origin write check above.
  if (pathname === "/unsubscribe" || pathname === "/api/unsubscribe") return NextResponse.next();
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
  const idleExpired = !!session && !(await validActivity(lastActiveRaw, session.sessionId));
  if (idleExpired) session = null;

  if(session?.renewalOnly && !["/renew","/api/renew","/api/auth/logout","/api/health","/api/notifications/midtrans"].includes(pathname)){
    if(isApiRoute)return NextResponse.json({error:"Silakan perpanjang langganan."},{status:403});
    if(isProtected||isLoginRoute||isOnboarding||pathname==="/")return NextResponse.redirect(new URL("/renew",request.url));
  }
  if(pathname==="/renew"&&!session)return clearAuthCookies(NextResponse.redirect(new URL("/login",request.url)));

  // Anonymous visitors see the public site. Keep existing session and idle redirects.
  if (pathname === "/" && token) {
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
    } else {
      dest.pathname = homePathForSession(session, demoMode);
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
      } else {
        homeUrl.pathname = homePathForSession(session, demoMode);
      }
      return NextResponse.redirect(homeUrl);
    }
  }

  // Wajib ganti password pada login pertama sebelum mengakses halaman maupun API lain
  if (session && session.mustChangePassword) {
    if (isApiRoute) {
      const allowed = MUST_CHANGE_EXEMPT_API_PREFIXES.some((p) => pathname.startsWith(p));
      if (!allowed) {
        return NextResponse.json(
          { error: "MUST_CHANGE_PASSWORD: Wajib mengganti password awal terlebih dahulu." },
          { status: 403 }
        );
      }
    } else if (!isChangePasswordRoute) {
      const cpUrl = request.nextUrl.clone();
      cpUrl.pathname = "/change-password";
      cpUrl.search = "";
      return NextResponse.redirect(cpUrl);
    }
  }

  // Kunci layar PIN aktif: cegah bypass halaman (/owner, /pos, /superadmin) maupun /api/* sebelum PIN dibuka
  if (session && isPinLocked) {
    if (isApiRoute) {
      const allowed = PIN_LOCK_EXEMPT_API_PREFIXES.some((p) => pathname.startsWith(p));
      if (!allowed) {
        return NextResponse.json(
          { error: "PIN_LOCKED: Layar sedang terkunci PIN. Buka kunci terlebih dahulu." },
          { status: 423 }
        );
      }
    } else if (isOwnerRoute || isPosRoute || isSuperAdminRoute) {
      const pinUrl = request.nextUrl.clone();
      pinUrl.pathname = "/pin-lock";
      pinUrl.search = "";
      return NextResponse.redirect(pinUrl);
    }
  }

  // Super Admin tanpa bisnis diarahkan ke /superadmin (bukan /onboarding)
  if (session && session.isPlatformAdmin && !session.businessId && !demoMode) {
    if (isOwnerRoute || isPosRoute || isOnboarding) {
      const saUrl = request.nextUrl.clone();
      saUrl.pathname = "/superadmin";
      saUrl.search = "";
      return NextResponse.redirect(saUrl);
    }
  }

  // Pengguna yang belum memiliki usaha diarahkan ke /onboarding
  if (session && !session.businessId && !session.isPlatformAdmin && !demoMode && (isOwnerRoute || isPosRoute)) {
    const onboardingUrl = request.nextUrl.clone();
    onboardingUrl.pathname = "/onboarding";
    onboardingUrl.search = "";
    return NextResponse.redirect(onboardingUrl);
  }

  // Pengguna yang sudah memiliki usaha tidak perlu mengakses /onboarding lagi
  if (session && session.businessId && !demoMode && isOnboarding) {
    const homeUrl = request.nextUrl.clone();
    homeUrl.pathname = homePathForSession(session, demoMode);
    homeUrl.search = "";
    return NextResponse.redirect(homeUrl);
  }

  // Khusus Pemilik Tools (Super Admin)
  if (session && isSuperAdminRoute && !session.isPlatformAdmin) {
    const dest = request.nextUrl.clone();
    dest.pathname = homePathForSession(session, demoMode);
    dest.search = "";
    return NextResponse.redirect(dest);
  }

  // RBAC Ketat: Staf Gudang hanya diizinkan mengakses Inventaris & Pembelian PO
  if (session && session.role === "warehouse_staff") {
    const isAllowedWarehouse = WAREHOUSE_ALLOWED_PATHS.some(
      (p) => pathname === p || pathname.startsWith(`${p}/`)
    );
    if ((isOwnerRoute && !isAllowedWarehouse) || isPosRoute) {
      const invUrl = request.nextUrl.clone();
      invUrl.pathname = "/owner/inventory";
      invUrl.search = "";
      return NextResponse.redirect(invUrl);
    }
  }

  // Co-Owner Finance fokus pada panel admin (checkout/shift POS khusus owner, outlet_manager, cashier)
  if (session && session.role === "co_owner_finance" && isPosRoute) {
    const ownerUrl = request.nextUrl.clone();
    ownerUrl.pathname = "/owner";
    ownerUrl.search = "";
    return NextResponse.redirect(ownerUrl);
  }

  // RBAC Ketat: Pegawai kasir / manajer cabang DILARANG mengakses Dashboard Utama /owner/*
  if (
    session &&
    isOwnerRoute &&
    !OWNER_DASHBOARD_ROLES.includes(session.role) &&
    session.role !== "warehouse_staff"
  ) {
    const posUrl = request.nextUrl.clone();
    posUrl.pathname = "/pos";
    posUrl.search = "";
    return NextResponse.redirect(posUrl);
  }

  // Perpanjang timestamp aktivitas terakhir pada sesi aktif (tanpa maxAge = session cookie)
  const response = NextResponse.next();
  if (session && (isProtected || isOnboarding || isApiRoute)) {
    response.headers.set("Cache-Control", "private, no-store");
    // Background API polling must not keep an unattended device signed in.
    if (!isApiRoute) response.cookies.set(
      LAST_ACTIVE_COOKIE_NAME,
      await signActivity(session.sessionId),
      getSessionCookieOptions(request)
    );
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
