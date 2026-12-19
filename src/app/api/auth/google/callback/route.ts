import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { dbQuery } from "@/lib/db/pool";
import { SESSION_COOKIE_NAME, signSessionToken, type SessionPayload } from "@/lib/auth/session";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || url.origin;

  const cookieStore = await cookies();
  const savedState = cookieStore.get("lumapos_oauth_state")?.value;
  const codeVerifier = cookieStore.get("lumapos_pkce_verifier")?.value;

  if (!code || !state || !savedState || state !== savedState || !codeVerifier) {
    return NextResponse.redirect(`${siteUrl}/login?error=invalid_oauth_state`);
  }

  try {
    // 1. Exchange PKCE Authorization Code -> Google Access Token
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID ?? "",
        client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "",
        redirect_uri: `${siteUrl}/api/auth/google/callback`,
        grant_type: "authorization_code",
        code_verifier: codeVerifier,
      }),
    });

    if (!tokenRes.ok) {
      return NextResponse.redirect(`${siteUrl}/login?error=google_token_failed`);
    }

    const tokenJson = (await tokenRes.json()) as { access_token?: string };
    if (!tokenJson.access_token) {
      return NextResponse.redirect(`${siteUrl}/login?error=missing_access_token`);
    }

    // 2. Fetch Verified Google User Profile
    const userRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
    });
    const gUser = (await userRes.json()) as {
      sub: string;
      email: string;
      name?: string;
      picture?: string;
    };

    if (!gUser.email) {
      return NextResponse.redirect(`${siteUrl}/login?error=no_email`);
    }

    // 3. Upsert ke public.app_users (otomatis memicu trigger sync profile & whitelist staff_invitations!)
    const userRow = await dbQuery<{ id: string; email: string; full_name: string }>(
      `INSERT INTO public.app_users (email, google_sub, full_name, avatar_url, last_login_at)
       VALUES (LOWER($1), $2, $3, $4, NOW())
       ON CONFLICT (email) DO UPDATE
       SET google_sub = EXCLUDED.google_sub,
           full_name = EXCLUDED.full_name,
           avatar_url = EXCLUDED.avatar_url,
           last_login_at = NOW()
       RETURNING id, email, full_name`,
      [gUser.email, gUser.sub, gUser.name || gUser.email.split("@")[0], gUser.picture || null]
    );
    const appUser = userRow.rows[0];

    // 4. Cek Keanggotaan Aktif (Layer 2 RBAC Whitelist)
    const memberRow = await dbQuery<{
      business_id: string;
      outlet_id: string | null;
      role: SessionPayload["role"];
    }>(
      `SELECT business_id, outlet_id, role
       FROM public.staff_memberships
       WHERE user_id = $1 AND is_active = TRUE
       LIMIT 1`,
      [appUser.id]
    );

    const membership = memberRow.rows[0];

    // Catat perangkat di active_sessions jika sudah punya bisnis
    let sessionId: string | null = null;
    if (membership) {
      const ua = request.headers.get("user-agent") || "Web Browser";
      const sesRow = await dbQuery<{ id: string }>(
        `INSERT INTO public.active_sessions (business_id, user_id, outlet_id, device_fingerprint, device_name, user_agent)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [membership.business_id, appUser.id, membership.outlet_id, `web-${appUser.id.slice(0, 8)}`, ua.slice(0, 60), ua]
      );
      sessionId = sesRow.rows[0]?.id ?? null;
    }

    const role: SessionPayload["role"] = membership?.role ?? "owner";
    const token = await signSessionToken({
      userId: appUser.id,
      email: appUser.email,
      fullName: appUser.full_name,
      role,
      businessId: membership?.business_id ?? null,
      outletId: membership?.outlet_id ?? null,
      sessionId,
    });

    const demoMode = process.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW === "true";
    const destination =
      !membership?.business_id && !demoMode
        ? "/onboarding"
        : ["owner", "co_owner_finance"].includes(role)
        ? "/owner"
        : "/pos";
    const response = NextResponse.redirect(`${siteUrl}${destination}`);

    const isProd = process.env.NODE_ENV === "production";
    response.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      secure: isProd,
      sameSite: "lax",
      maxAge: 60 * 60 * 24 * 7,
      path: "/",
    });
    response.cookies.delete("lumapos_oauth_state");
    response.cookies.delete("lumapos_pkce_verifier");

    return response;
  } catch (err) {
    console.error("Google OAuth Callback Error:", err);
    return NextResponse.redirect(`${siteUrl}/login?error=server_db_error`);
  }
}
