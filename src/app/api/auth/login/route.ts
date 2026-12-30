import { allow, fail, loginSession } from "@/lib/auth/accounts";
import { PLATFORM_ID } from "@/lib/auth/factors";
import { NextResponse } from "next/server";
import { authQuery } from "@/lib/db/pool";
import { markSessionRevoked, readJson } from "@/lib/api/routeHelpers";
import {
  getSessionCookieOptions,
  LAST_ACTIVE_COOKIE_NAME,
  signActivity,
  PIN_LOCK_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  signSessionToken,
  type SessionPayload,
} from "@/lib/auth/session";
import {
  getPlatformAdminUsername,
  checkTenantAccessByBusinessId,
  isPlatformAdminEmail,
  normalizeOwnerLogin,
  verifyPlatformAdminCredentials,
} from "@/lib/auth/platformAdmin";
import { checkLoginRateLimit, extractClientIp } from "@/lib/auth/rateLimit";

const VALID_ROLES: readonly SessionPayload["role"][] = [
  "owner",
  "co_owner_finance",
  "outlet_manager",
  "cashier",
  "warehouse_staff",
];
const OWNER_ROLES: readonly SessionPayload["role"][] = ["owner", "co_owner_finance"];

function normalizeStaffIdentifier(raw: string): string {
  const clean = raw.trim().toLowerCase();
  if (!clean) return "";
  return clean.includes("@") ? clean : `${clean}@staff.lumapos.local`;
}

// Resolve the identity first. The membership lookup still runs under the
// existing branch policy for this user, including on a restricted connection.
async function loginIdentity(emails: string[]) {
  const result = await authQuery<{ id: string }>(
    `SELECT id FROM public.app_users WHERE LOWER(email)=ANY($1::text[])
     ORDER BY array_position($1::text[],LOWER(email)), id LIMIT 1`,
    [emails.map(email => email.toLowerCase())]
  );
  return result.rows[0]?.id;
}

export async function POST(request: Request) {
  const clientIp = extractClientIp(request);
  const rl = checkLoginRateLimit(clientIp);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: `Terlalu banyak percobaan login. Coba lagi dalam ${rl.retryAfterSec} detik.` },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
    );
  }

  const body = await readJson(request, 16 * 1024);
  if (!body) return NextResponse.json({ error: "Payload login tidak valid." }, { status: 400 });

  const demoMode = process.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW === "true";
  const cookieOpts = getSessionCookieOptions(request);

  // 1. Cek Login Super Admin (Pemilik Tools) terlebih dahulu
  const rawIdentifier = String(
    body.identifier ??
      (body.demoSession && typeof body.demoSession === "object"
        ? (body.demoSession as Record<string, unknown>).identifier
        : "") ??
      ""
  )
    .trim()
    .toLowerCase();
  const rawSecret = String(
    body.secret ??
      (body.demoSession && typeof body.demoSession === "object"
        ? (body.demoSession as Record<string, unknown>).secret
        : "") ??
      ""
  );
  const loginKind =
    body.loginKind === "owner" ||
    (body.demoSession &&
      typeof body.demoSession === "object" &&
      (body.demoSession as Record<string, unknown>).loginKind === "owner")
      ? "owner"
      : "staff";

  const factor=typeof body.factor==="string"?body.factor.trim().slice(0,64):"";
  const ua = request.headers.get("user-agent") || "Terminal Browser";
  if(!demoMode) {
    const account=loginKind==="owner"?normalizeOwnerLogin(rawIdentifier):String(body.storeCode??"").trim().toUpperCase()+":"+normalizeStaffIdentifier(rawIdentifier);
    try {
      if(!(await allow("ip:"+(clientIp??"local"),120,300)) ||
         !(await allow(loginKind+":"+account,loginKind==="owner"?12:15,300)))
        return fail("Terlalu banyak percobaan. Tunggu lima menit.",429);
    } catch {return fail("Verifikasi login belum tersedia. Hubungi pengelola.",503);}
  }

  if (loginKind === "owner" && rawIdentifier === getPlatformAdminUsername()) {
    if (!verifyPlatformAdminCredentials(rawIdentifier, rawSecret)) return fail("Kredensial tidak sesuai.",401);
    let adminSession:string|null=demoMode ? "demo-admin" : null;
    if(!demoMode) {
      try {
        const result=await loginSession({id:PLATFORM_ID,email:rawIdentifier,ua,ip:clientIp,password:rawSecret,factor});
        if(typeof result!=="string") return result;
        adminSession=result;
      } catch {return fail("Verifikasi akun tidak tersedia. Periksa konfigurasi keamanan.",503);}
    }
    const payload: SessionPayload = {
      userId: PLATFORM_ID,
      email: `${rawIdentifier}@platform.lumapos.local`,
      fullName: "Super Admin (Pemilik Tools)",
      role: "owner",
      businessId: null,
      outletId: null,
      sessionId: adminSession,
      isPlatformAdmin: true,
      mustChangePassword: false,
    };
    const token = await signSessionToken(payload);
    const res = NextResponse.json({
      data: {
        role: payload.role,
        fullName: payload.fullName,
        destination: "/superadmin",
      },
    });
    res.cookies.set(SESSION_COOKIE_NAME, token, cookieOpts);
    res.cookies.set(LAST_ACTIVE_COOKIE_NAME, await signActivity(payload.sessionId), cookieOpts);
    res.cookies.delete(PIN_LOCK_COOKIE_NAME);
    return res;
  }

  // 2. Mode Pratinjau Lokal (tanpa PostgreSQL)
  if (demoMode && body.demoSession && typeof body.demoSession === "object") {
    const ds = body.demoSession as Record<string, unknown>;
    if (loginKind === "owner") {
      const adminUser = String(ds.identifier ?? "").trim().toLowerCase();
      const adminPassword = String(ds.secret ?? "");
      const customValidated = ds.passwordVerified === true;
      const demoPassword = process.env.DEMO_ADMIN_PASSWORD;
      const demoVerified = demoPassword ? adminPassword === demoPassword : customValidated && !!adminPassword;
      const validAdminId =
        adminUser === "admin" ||
        adminUser === "owner" ||
        adminUser === "admin@lumapos.id" ||
        adminUser === "owner@lumapos.id";
      if (!validAdminId || !demoVerified) {
        return NextResponse.json(
          { error: "Username atau Password Admin Utama salah." },
          { status: 401 }
        );
      }

      const payload: SessionPayload = {
        userId: "demo-owner-01",
        email: "admin@lumapos.id",
        fullName: "Pemilik Usaha (Admin Utama)",
        role: "owner",
        businessId: "demo-biz-01",
        outletId: null,
        sessionId: `ses-owner-${Date.now()}`,
        isPlatformAdmin: false,
        mustChangePassword: false,
      };
      const token = await signSessionToken(payload);
      const res = NextResponse.json({
        data: { role: payload.role, fullName: payload.fullName, destination: "/owner" },
      });
      res.cookies.set(SESSION_COOKIE_NAME, token, cookieOpts);
      res.cookies.set(LAST_ACTIVE_COOKIE_NAME, await signActivity(payload.sessionId), cookieOpts);
      res.cookies.delete(PIN_LOCK_COOKIE_NAME);
      return res;
    }

    const role = ds.role as SessionPayload["role"];
    const fullName = String(ds.fullName ?? "").trim();
    const email = String(ds.email ?? "").trim().toLowerCase();
    const userId = String(ds.id ?? "").trim();
    if (!userId || !fullName || !VALID_ROLES.includes(role) || role === "owner") {
      return NextResponse.json({ error: "Data akun pegawai tidak valid." }, { status: 400 });
    }

    const payload: SessionPayload = {
      userId,
      email: email || `${userId}@staff.lumapos.local`,
      fullName,
      role,
      businessId: "demo-biz-01",
      outletId: String(ds.outletId ?? "out-1"),
      sessionId: String(ds.sessionId ?? `ses-${Date.now()}`),
      isPlatformAdmin: false,
      mustChangePassword: false,
    };
    const token = await signSessionToken(payload);
    const destination = OWNER_ROLES.includes(role) ? "/owner" : "/pos";
    const res = NextResponse.json({
      data: { role: payload.role, fullName: payload.fullName, destination },
    });
    res.cookies.set(SESSION_COOKIE_NAME, token, cookieOpts);
    res.cookies.set(LAST_ACTIVE_COOKIE_NAME, await signActivity(payload.sessionId), cookieOpts);
    res.cookies.delete(PIN_LOCK_COOKIE_NAME);
    return res;
  }

  // 3. Mode Live PostgreSQL 16
  if (!rawIdentifier) {
    return NextResponse.json({ error: "Username atau Email wajib diisi." }, { status: 400 });
  }

  // 3A. Login Pemilik Usaha / Admin Utama (Username & Password dari Super Admin)
  if (loginKind === "owner") {
    if (rawSecret.length < 6 || rawSecret.length > 72) {
      return NextResponse.json(
        { error: "Password Admin Utama minimal 6 karakter (maksimal 72 karakter)." },
        { status: 400 }
      );
    }

    const ownerEmail = normalizeOwnerLogin(rawIdentifier);
    try {
      const identity = await loginIdentity([ownerEmail, rawIdentifier]);
      const userRes = await authQuery<{
        user_id: string;
        email: string;
        full_name: string;
        has_password: boolean;
        password_matched: boolean;
        must_change_password: boolean;
        failed_login_attempts: number;
        locked_until: string | null;
        wl_status: "active" | "suspended" | null;
        wl_expires_at: string | null;
        membership_id: string | null;
        business_id: string | null;
        outlet_id: string | null;
        role: SessionPayload["role"] | null;
        member_active: boolean | null;
        legacy_pin_matched: boolean;
      }>(
        `SELECT u.id AS user_id,
                u.email,
                u.full_name,
                (u.password_hash IS NOT NULL) AS has_password,
                CASE
                  WHEN u.password_hash IS NOT NULL THEN (crypt($3, u.password_hash) = u.password_hash)
                  ELSE FALSE
                END AS password_matched,
                COALESCE(u.must_change_password, FALSE) AS must_change_password,
                COALESCE(u.failed_login_attempts, 0) AS failed_login_attempts,
                u.locked_until::text AS locked_until,
                w.status AS wl_status,
                w.expires_at::text AS wl_expires_at,
                sm.id AS membership_id,
                sm.business_id,
                sm.outlet_id,
                sm.role,
                sm.is_active AS member_active,
                CASE
                  WHEN sm.pin_hash IS NOT NULL THEN (crypt($3, sm.pin_hash) = sm.pin_hash)
                  ELSE FALSE
                END AS legacy_pin_matched
         FROM public.app_users u
         LEFT JOIN public.platform_owner_whitelist w
           ON w.user_id = u.id OR LOWER(w.email) = LOWER(u.email)
         LEFT JOIN public.staff_memberships sm
           ON sm.user_id = u.id AND sm.is_active = TRUE
         WHERE u.id = $1 AND LOWER(u.email) = ANY($2::text[])
         ORDER BY sm.created_at ASC
         LIMIT 1`,
        [identity, [rawIdentifier, ownerEmail], rawSecret], identity
      );

      const acc = userRes.rows[0];
      if (!acc) {
        return NextResponse.json(
          { error: "Akun belum terdaftar. Pilih Daftar usaha baru di halaman masuk." },
          { status: 401 }
        );
      }

      if (acc.role && !OWNER_ROLES.includes(acc.role)) {
        return NextResponse.json(
          { error: "Akun pegawai tidak memiliki izin mengakses Dashboard Admin Utama." },
          { status: 403 }
        );
      }

      // Cegah staf yang dinonaktifkan (role = NULL) lolos masuk sebagai Owner & onboarding gratis
      if (!acc.role && !isPlatformAdminEmail(acc.email) && acc.wl_status !== "active") {
        return NextResponse.json(
          {
            error:
              acc.wl_status === "suspended"
                ? "Akses usaha Anda sedang ditangguhkan oleh Admin. Hubungi Admin untuk aktivasi."
                : "Akun Anda tidak aktif atau belum terdaftar sebagai Admin Utama. Hubungi Admin LumaPOS.",
          },
          { status: 403 }
        );
      }

      if (acc.locked_until && new Date(acc.locked_until).getTime() > Date.now()) {
        return NextResponse.json(
          { error: "Akun terkunci 15 menit karena 5x salah memasukkan password." },
          { status: 423 }
        );
      }

      if (acc.wl_status === "suspended") {
        return NextResponse.json(
          { error: "Akses usaha Anda sedang ditangguhkan oleh Admin. Hubungi Admin untuk aktivasi." },
          { status: 403 }
        );
      }

      const renewalOnly = !!(acc.wl_expires_at && new Date(acc.wl_expires_at).getTime() <= Date.now());
      if(renewalOnly && (!acc.business_id || acc.role!=="owner" || acc.must_change_password || !acc.has_password)){
        return NextResponse.json({error:"Langganan berakhir. Hubungi pemilik usaha atau admin."},{status:403});
      }

      // Cek lisensi & status suspend/expired usaha (penting untuk co_owner_finance yang tidak ada di whitelist)
      if (acc.business_id && !isPlatformAdminEmail(acc.email)) {
        const tenantAccess = await checkTenantAccessByBusinessId(acc.business_id);
        if (!tenantAccess.ok && !(renewalOnly && tenantAccess.reason==="expired")) {
          return NextResponse.json(
            {
              error:
                tenantAccess.reason === "db_error"
                  ? "Verifikasi status usaha sementara tidak tersedia. Coba lagi."
                  : tenantAccess.reason === "expired"
                  ? "Masa aktif langganan usaha ini telah berakhir. Hubungi Admin LumaPOS."
                  : "Akses usaha ini sedang ditangguhkan sementara. Hubungi Admin LumaPOS.",
            },
            { status: tenantAccess.reason === "db_error" ? 503 : 403 }
          );
        }
      }

      const matched = acc.has_password ? acc.password_matched : acc.legacy_pin_matched;
      if (!matched) {
        const failed = await authQuery<{failed_login_attempts:number}>(
          `UPDATE public.app_users SET
            failed_login_attempts=CASE WHEN locked_until IS NOT NULL THEN 1 ELSE failed_login_attempts+1 END,
            locked_until=CASE WHEN locked_until IS NULL AND failed_login_attempts>=4 THEN now()+interval '15 minutes' END
           WHERE id=$1 AND (locked_until IS NULL OR locked_until<=now()) RETURNING failed_login_attempts`,
          [acc.user_id]
        );
        const nextAttempts=failed.rows[0]?.failed_login_attempts ?? 5;
        const rem = Math.max(0, 5 - nextAttempts);
        return NextResponse.json(
          { error: `Password Admin Utama salah. Sisa percobaan: ${rem}x.` },
          { status: 401 }
        );
      }

      if(acc.user_id===PLATFORM_ID) return fail("Akun tidak tersedia.",403);
      const sessionId=await loginSession({id:acc.user_id,business:acc.business_id,outlet:acc.outlet_id,ua,ip:clientIp,password:rawSecret,factor,email:acc.email});
      if(typeof sessionId!=="string") return sessionId;

      const role: SessionPayload["role"] = acc.role ?? "owner";
      const token = await signSessionToken({
        userId: acc.user_id,
        email: acc.email,
        fullName: acc.full_name,
        role,
        businessId: acc.business_id ?? null,
        outletId: acc.outlet_id ?? null,
        sessionId,
        isPlatformAdmin: isPlatformAdminEmail(acc.email),
        renewalOnly,
        mustChangePassword: acc.must_change_password,
      });

      const destination = renewalOnly ? "/renew" : acc.must_change_password
        ? "/change-password"
        : !acc.business_id
        ? "/onboarding"
        : "/owner";

      const response = NextResponse.json({
        data: { role, fullName: acc.full_name, destination },
      });
      response.cookies.set(SESSION_COOKIE_NAME, token, cookieOpts);
      response.cookies.set(LAST_ACTIVE_COOKIE_NAME, await signActivity(sessionId), cookieOpts);
      response.cookies.delete(PIN_LOCK_COOKIE_NAME);
      return response;
    } catch {
      console.error("POST /api/auth/login (owner) error");
      return NextResponse.json(
        { error: "Koneksi ke database PostgreSQL belum aktif atau migrasi belum dijalankan." },
        { status: 500 }
      );
    }
  }

  // 3B. Login Pegawai / Kasir (Kode Toko + Username + PIN 6-Digit)
  const storeCode = String(body.storeCode ?? "").trim().toUpperCase();
  const staffPin = rawSecret.trim();
  const normalizedStaffEmail = normalizeStaffIdentifier(rawIdentifier);

  if (!/^\d{6}$/.test(staffPin)) {
    return NextResponse.json(
      { error: "Login pegawai wajib menggunakan PIN 6 digit angka." },
      { status: 400 }
    );
  }
  if (!rawIdentifier.includes("@") && !/^[A-Z0-9_-]{2,20}$/.test(storeCode)) {
    return NextResponse.json(
      { error: "Masukkan Kode Toko yang diberikan oleh Pemilik Usaha." },
      { status: 400 }
    );
  }

  try {
    let targetBusinessId: string | null = null;
    let scopedStaffEmail = normalizedStaffEmail;
    if (storeCode) {
      const bizRes = await authQuery<{ id: string }>(
        "SELECT id FROM public.businesses WHERE UPPER(store_code) = $1 LIMIT 1",
        [storeCode]
      );
      if (!bizRes.rows[0]) {
        return NextResponse.json(
          { error: `Kode Toko "${storeCode}" tidak ditemukan.` },
          { status: 401 }
        );
      }
      targetBusinessId = bizRes.rows[0].id;
      if (!rawIdentifier.includes("@")) {
        const bizTag = targetBusinessId.replace(/-/g, "").slice(0, 8);
        scopedStaffEmail = `${rawIdentifier}.${bizTag}@staff.lumapos.local`;
      }
    }

    const identity = await loginIdentity([scopedStaffEmail, normalizedStaffEmail, rawIdentifier]);
    const found = await authQuery<{
      user_id: string;
      email: string;
      full_name: string;
      membership_id: string;
      business_id: string;
      outlet_id: string | null;
      role: SessionPayload["role"];
      is_active: boolean;
      has_pin: boolean;
      pin_failed_attempts: number;
      pin_locked_until: string | null;
      pin_matched: boolean;
    }>(
      `SELECT u.id AS user_id,
              u.email,
              u.full_name,
              sm.id AS membership_id,
              sm.business_id,
              sm.outlet_id,
              sm.role,
              sm.is_active,
              (sm.pin_hash IS NOT NULL) AS has_pin,
              sm.pin_failed_attempts,
              sm.pin_locked_until::text AS pin_locked_until,
              CASE
                WHEN sm.pin_hash IS NOT NULL THEN (crypt($3, sm.pin_hash) = sm.pin_hash)
                ELSE FALSE
              END AS pin_matched
       FROM public.app_users u
       JOIN public.staff_memberships sm ON sm.user_id = u.id
       WHERE ($4::uuid IS NULL OR sm.business_id = $4::uuid)
         AND u.id = $1 AND LOWER(u.email) = ANY($2::text[])
       ORDER BY sm.is_active DESC, sm.created_at ASC
       LIMIT 1`,
      [identity, [scopedStaffEmail, normalizedStaffEmail, rawIdentifier], staffPin, targetBusinessId], identity
    );

    const acc = found.rows[0];
    if (!acc) {
      return NextResponse.json(
        { error: "Akun pegawai tidak ditemukan. Pastikan Kode Toko dan Username benar." },
        { status: 401 }
      );
    }

    if (acc.role === "owner") {
      return NextResponse.json(
        { error: "Admin Utama wajib masuk melalui tab Admin Utama menggunakan Password." },
        { status: 403 }
      );
    }

    if (!acc.is_active) {
      return NextResponse.json(
        { error: "Akses login akun ini telah dinonaktifkan oleh Admin Utama." },
        { status: 403 }
      );
    }

    const tenantAccess = await checkTenantAccessByBusinessId(acc.business_id);
    if (!tenantAccess.ok) {
      return NextResponse.json(
        {
          error:
            tenantAccess.reason === "expired"
              ? "Masa aktif langganan usaha ini telah berakhir. Hubungi Admin LumaPOS."
              : "Akses usaha ini sedang ditangguhkan sementara. Hubungi Admin LumaPOS.",
        },
        { status: 403 }
      );
    }

    if (acc.pin_locked_until && new Date(acc.pin_locked_until).getTime() > Date.now()) {
      return NextResponse.json(
        { error: "Akun terkunci sementara (15 menit) karena 5x salah memasukkan PIN." },
        { status: 423 }
      );
    }

    if (!acc.has_pin) {
      return NextResponse.json(
        { error: "PIN login pegawai belum diatur oleh Admin Utama." },
        { status: 401 }
      );
    }

    if (!acc.pin_matched) {
      const failed=await authQuery<{pin_failed_attempts:number}>(
        `UPDATE public.staff_memberships SET
          pin_failed_attempts=CASE WHEN pin_locked_until IS NOT NULL THEN 1 ELSE pin_failed_attempts+1 END,
          pin_locked_until=CASE WHEN pin_locked_until IS NULL AND pin_failed_attempts>=4 THEN now()+interval '15 minutes' END
          WHERE id=$1 AND (pin_locked_until IS NULL OR pin_locked_until<=now()) RETURNING pin_failed_attempts`,
        [acc.membership_id],acc.user_id
      );
      if (!failed.rowCount) return fail("PIN sementara terkunci.",429);
      const nextAttempts=failed.rows[0].pin_failed_attempts;
      if (nextAttempts >= 5) {
        await authQuery(
          `INSERT INTO public.audit_logs (business_id, actor_id, actor_role, action, entity_name, entity_id, new_data)
           VALUES ($1, $2, $3, 'STAFF_LOGIN_LOCKOUT', 'staff_memberships', $4, $5::jsonb)`,
          [
            acc.business_id,
            acc.user_id,
            acc.role,
            acc.membership_id,
            JSON.stringify({ email: acc.email, attempts: nextAttempts }),
          ]
        );
      }
      const rem = Math.max(0, 5 - nextAttempts);
      return NextResponse.json(
        { error: `PIN login pegawai salah. Sisa percobaan: ${rem}x.` },
        { status: 401 }
      );
    }

    const resetPin = await authQuery(
      `UPDATE public.staff_memberships
       SET pin_failed_attempts = 0, pin_locked_until = NULL
       WHERE id = $1 AND (pin_locked_until IS NULL OR pin_locked_until<=now())`,
      [acc.membership_id], acc.user_id
    );
    if(!resetPin.rowCount) return fail("PIN sementara terkunci.",429);
    await authQuery("UPDATE public.app_users SET last_login_at = NOW() WHERE id = $1", [
      acc.user_id,
    ]);

    // Single-Session Enforcement (1 Akun Kasir = 1 Perangkat Aktif): cabut sesi lama akun ini
    const revokedOldStaff = await authQuery<{ id: string }>(
      `UPDATE public.active_sessions
       SET is_revoked = TRUE
       WHERE user_id = $1 AND is_revoked = FALSE
       RETURNING id`,
      [acc.user_id]
    );
    for (const r of revokedOldStaff.rows) {
      markSessionRevoked(r.id);
    }

    const sesRow = await authQuery<{ id: string }>(
      `INSERT INTO public.active_sessions
         (business_id, user_id, outlet_id, device_fingerprint, device_name, ip_address, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [
        acc.business_id,
        acc.user_id,
        acc.outlet_id,
        `pos-${acc.user_id.slice(0, 8)}`,
        ua.slice(0, 60),
        clientIp,
        ua,
      ]
    );
    const sessionId = sesRow.rows[0]?.id ?? null;

    await authQuery(
      `INSERT INTO public.audit_logs
         (business_id, actor_id, actor_role, action, entity_name, entity_id, ip_address, new_data)
       VALUES ($1, $2, $3, 'STAFF_LOGIN_SUCCESS', 'active_sessions', $4, $5, $6::jsonb)`,
      [
        acc.business_id,
        acc.user_id,
        acc.role,
        sessionId ?? acc.membership_id,
        clientIp,
        JSON.stringify({
          full_name: acc.full_name,
          email: acc.email,
          role: acc.role,
          device: ua.slice(0, 60),
        }),
      ]
    );

    const token = await signSessionToken({
      userId: acc.user_id,
      email: acc.email,
      fullName: acc.full_name,
      role: acc.role,
      businessId: acc.business_id,
      outletId: acc.outlet_id,
      sessionId,
      isPlatformAdmin: false,
      mustChangePassword: false,
    });

    const destination =
      acc.role === "warehouse_staff"
        ? "/owner/inventory"
        : OWNER_ROLES.includes(acc.role)
        ? "/owner"
        : "/pos";
    const response = NextResponse.json({
      data: { role: acc.role, fullName: acc.full_name, destination },
    });
    response.cookies.set(SESSION_COOKIE_NAME, token, cookieOpts);
    response.cookies.set(LAST_ACTIVE_COOKIE_NAME, await signActivity(sessionId), cookieOpts);
    response.cookies.delete(PIN_LOCK_COOKIE_NAME);
    return response;
  } catch {
    console.error("POST /api/auth/login (staff) error");
    return NextResponse.json(
      { error: "Koneksi ke database PostgreSQL belum aktif atau terjadi kesalahan server." },
      { status: 500 }
    );
  }
}
