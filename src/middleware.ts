import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/auth/session";

export async function middleware(request: NextRequest) {
  const demoMode = process.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW === "true";
  const pathname = request.nextUrl.pathname;
  const isProtected = pathname.startsWith("/owner") || pathname.startsWith("/pos");
  const isOnboarding = pathname.startsWith("/onboarding");

  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = token ? await verifySessionToken(token) : null;

  if (!session && (isProtected || isOnboarding) && !demoMode) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.searchParams.set("next", pathname);
    return NextResponse.redirect(loginUrl);
  }

  if (session && !session.businessId && !demoMode && isProtected) {
    const onboardingUrl = request.nextUrl.clone();
    onboardingUrl.pathname = "/onboarding";
    onboardingUrl.search = "";
    return NextResponse.redirect(onboardingUrl);
  }

  // RBAC Route Guard: Cegah kasir & staf gudang masuk ke /owner/*
  if (session && pathname.startsWith("/owner")) {
    if (!["owner", "co_owner_finance"].includes(session.role)) {
      const posUrl = request.nextUrl.clone();
      posUrl.pathname = "/pos";
      return NextResponse.redirect(posUrl);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
