import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { dbQuery } from "@/lib/db/pool";
import { getServerSession, PIN_LOCK_COOKIE_NAME } from "@/lib/auth/session";
import {
  formatOwnerUsername,
  getPlatformAdminUsername,
  invalidateTenantAccessCache,
  isPlatformAdminEmail,
  normalizeOwnerLogin,
} from "@/lib/auth/platformAdmin";
import { isUuid, markSessionRevoked, readJson, strField } from "@/lib/api/routeHelpers";

const USERNAME_OR_EMAIL_RE = /^([a-z0-9._-]{3,40}|[^\s@]+@[^\s@]+\.[^\s@]+)$/;

async function requireSuperAdmin() {
  const session = await getServerSession();
  if (!session || (!session.isPlatformAdmin && !isPlatformAdminEmail(session.email))) {
    return {
      response: NextResponse.json({ error: "Forbidden: Khusus Super Admin." }, { status: 403 }),
    };
  }
  const cookieStore = await cookies();
  if (cookieStore.get(PIN_LOCK_COOKIE_NAME)?.value === "1") {
    return {
      response: NextResponse.json(
        { error: "PIN_LOCKED: Layar sedang terkunci PIN. Buka kunci terlebih dahulu." },
        { status: 423 }
      ),
    };
  }
  return { session };
}

export async function GET() {
  const auth = await requireSuperAdmin();
  if ("response" in auth) return auth.response;

  try {
    const res = await dbQuery<{
      id: string;
      user_id: string | null;
      email: string;
      full_name: string | null;
      must_change_password: boolean | null;
      business_label: string | null;
      status: "active" | "suspended";
      max_outlets: number;
      max_staff: number;
      expires_at: string | null;
      notes: string | null;
      created_at: string;
      business_id: string | null;
      business_name: string | null;
      store_code: string | null;
      last_login_at: string | null;
      outlet_count: number | null;
      staff_count: number | null;
    }>(
      `SELECT w.id,
              COALESCE(w.user_id, u.id) AS user_id,
              w.email,
              u.full_name,
              u.must_change_password,
              w.business_label,
              w.status,
              w.max_outlets,
              w.max_staff,
              w.expires_at::text AS expires_at,
              w.notes,
              w.created_at::text AS created_at,
              b.id AS business_id,
              b.name AS business_name,
              b.store_code,
              u.last_login_at::text AS last_login_at,
              (SELECT COUNT(*)::int FROM public.outlets o WHERE o.business_id = b.id AND o.is_active = TRUE) AS outlet_count,
              (SELECT COUNT(*)::int FROM public.staff_memberships sm WHERE sm.business_id = b.id AND sm.is_active = TRUE AND sm.role <> 'owner') AS staff_count
       FROM public.platform_owner_whitelist w
       LEFT JOIN public.app_users u ON u.id = w.user_id OR LOWER(u.email) = LOWER(w.email)
       LEFT JOIN public.businesses b ON b.owner_user_id = u.id
       ORDER BY w.created_at DESC`
    );

    const tenants = res.rows.map((r) => ({
      ...r,
      username: formatOwnerUsername(r.email),
    }));

    return NextResponse.json({ data: { tenants } });
  } catch (err) {
    console.error("GET /api/superadmin/tenants error:", err);
    return NextResponse.json(
      {
        error:
          "Gagal memuat daftar akun UMKM. Pastikan migrasi 02-saas-hardening.sql sudah dijalankan.",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const auth = await requireSuperAdmin();
  if ("response" in auth) return auth.response;
  const { session } = auth;

  const body = await readJson(request);
  if (!body) {
    return NextResponse.json({ error: "Payload JSON tidak valid." }, { status: 400 });
  }

  const rawUsername = strField(body.username ?? body.email, 160).toLowerCase();
  const fullName = strField(body.fullName, 120);
  const password = typeof body.password === "string" ? body.password : "";
  const businessLabel = strField(body.businessLabel, 120) || fullName || null;
  const notes = strField(body.notes, 300) || null;
  const maxOutlets = Number(body.maxOutlets ?? 1);
  const maxStaff = Number(body.maxStaff ?? 3);
  const isLifetime = body.isLifetime === true || body.durationDays === null || body.durationDays === "";
  const durationDays = isLifetime ? null : Number(body.durationDays);

  if (
    !USERNAME_OR_EMAIL_RE.test(rawUsername) ||
    !fullName ||
    password.length < 8 ||
    password.length > 72 ||
    !Number.isInteger(maxOutlets) ||
    maxOutlets < 1 ||
    maxOutlets > 100 ||
    !Number.isInteger(maxStaff) ||
    maxStaff < 1 ||
    maxStaff > 500 ||
    (!isLifetime && (!Number.isInteger(durationDays) || durationDays! < 1 || durationDays! > 3650))
  ) {
    return NextResponse.json(
      {
        error:
          "Nama, Username (min 3 karakter), Password sementara (8–72 karakter), kuota, dan durasi hari (1–3650 / Lifetime) wajib valid.",
      },
      { status: 400 }
    );
  }

  const normalizedEmail = normalizeOwnerLogin(rawUsername);
  const expiresAtIso =
    durationDays !== null
      ? new Date(Date.now() + durationDays * 86_400_000).toISOString()
      : null;

  try {
    const reservedSuperUser = getPlatformAdminUsername();
    if (rawUsername === reservedSuperUser || rawUsername === `${reservedSuperUser}@platform.lumapos.local`) {
      return NextResponse.json(
        { error: `Username "${rawUsername}" dicadangkan untuk Super Admin. Gunakan username lain.` },
        { status: 409 }
      );
    }

    const dupCheck = await dbQuery<{ id: string; full_name: string | null }>(
      `SELECT id, full_name FROM public.app_users WHERE LOWER(email) = $1
       UNION ALL
       SELECT id, business_label AS full_name FROM public.platform_owner_whitelist WHERE LOWER(email) = $1
       LIMIT 1`,
      [normalizedEmail]
    );
    if (dupCheck.rows[0]) {
      return NextResponse.json(
        {
          error: `Username "${rawUsername}" sudah digunakan oleh akun lain (${dupCheck.rows[0].full_name || "terdaftar"}). Gunakan username berbeda, atau edit/reset password pada daftar tenant.`,
        },
        { status: 409 }
      );
    }

    const userRes = await dbQuery<{ id: string; email: string }>(
      `INSERT INTO public.app_users
         (email, full_name, password_hash, must_change_password, failed_login_attempts, locked_until, is_email_verified)
       VALUES ($1, $2, crypt($3, gen_salt('bf', 10)), TRUE, 0, NULL, TRUE)
       RETURNING id, email`,
      [normalizedEmail, fullName, password]
    );
    const userId = userRes.rows[0].id;

    const wlRes = await dbQuery(
      `INSERT INTO public.platform_owner_whitelist
         (user_id, email, business_label, status, max_outlets, max_staff, expires_at, notes, created_by_email)
       VALUES ($1, $2, $3, 'active', $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        userId,
        normalizedEmail,
        businessLabel,
        maxOutlets,
        maxStaff,
        expiresAtIso,
        notes,
        session.email,
      ]
    );

    invalidateTenantAccessCache();
    return NextResponse.json(
      {
        data: {
          ...wlRes.rows[0],
          username: formatOwnerUsername(normalizedEmail),
          tempPassword: password,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("POST /api/superadmin/tenants error:", err);
    return NextResponse.json({ error: "Gagal membuat akun Owner UMKM." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const auth = await requireSuperAdmin();
  if ("response" in auth) return auth.response;

  const body = await readJson(request);
  if (!body || !isUuid(body.id)) {
    return NextResponse.json({ error: "ID akun UMKM valid wajib diisi." }, { status: 400 });
  }

  try {
    // 1. Reset password sementara + paksa ganti password saat login berikutnya
    if (typeof body.resetPassword === "string" && body.resetPassword.length > 0) {
      const tempPass = body.resetPassword;
      if (tempPass.length < 8 || tempPass.length > 72) {
        return NextResponse.json(
          { error: "Password sementara wajib 8–72 karakter." },
          { status: 400 }
        );
      }
      const wl = await dbQuery<{ user_id: string | null; email: string }>(
        "SELECT user_id, email FROM public.platform_owner_whitelist WHERE id = $1 LIMIT 1",
        [body.id]
      );
      const row = wl.rows[0];
      if (!row) {
        return NextResponse.json({ error: "Akun UMKM tidak ditemukan." }, { status: 404 });
      }
      const updatedUser = await dbQuery<{ id: string }>(
        `UPDATE public.app_users
         SET password_hash = crypt($1, gen_salt('bf', 10)),
             must_change_password = TRUE,
             failed_login_attempts = 0,
             locked_until = NULL,
             updated_at = NOW()
         WHERE id = $2 OR LOWER(email) = LOWER($3)
         RETURNING id`,
        [tempPass, row.user_id, row.email]
      );
      // Putus seluruh sesi aktif perangkat owner agar password lama langsung tidak berlaku
      for (const u of updatedUser.rows) {
        const rev = await dbQuery<{ id: string }>(
          `UPDATE public.active_sessions
           SET is_revoked = TRUE, revoked_at = NOW()
           WHERE user_id = $1 AND is_revoked = FALSE
           RETURNING id`,
          [u.id]
        );
        for (const s of rev.rows) {
          markSessionRevoked(s.id);
        }
      }
      return NextResponse.json({
        data: {
          id: body.id,
          username: formatOwnerUsername(row.email),
          tempPassword: tempPass,
        },
      });
    }

    // 2. Ubah masa aktif (tambah X hari custom atau set Lifetime)
    if (body.setLifetime === true) {
      const res = await dbQuery(
        `UPDATE public.platform_owner_whitelist
         SET expires_at = NULL, status = 'active', updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [body.id]
      );
      if (!res.rows[0]) {
        return NextResponse.json({ error: "Akun UMKM tidak ditemukan." }, { status: 404 });
      }
      invalidateTenantAccessCache();
      return NextResponse.json({ data: res.rows[0] });
    }

    if (body.extendDays !== undefined) {
      const days = Number(body.extendDays);
      if (!Number.isInteger(days) || days < 1 || days > 3650) {
        return NextResponse.json(
          { error: "Jumlah hari perpanjangan harus antara 1 sampai 3650 hari." },
          { status: 400 }
        );
      }
      const res = await dbQuery(
        `UPDATE public.platform_owner_whitelist
         SET expires_at = GREATEST(NOW(), COALESCE(expires_at, NOW())) + ($1 || ' days')::interval,
             status = 'active',
             updated_at = NOW()
         WHERE id = $2
         RETURNING *`,
        [String(days), body.id]
      );
      if (!res.rows[0]) {
        return NextResponse.json({ error: "Akun UMKM tidak ditemukan." }, { status: 404 });
      }
      invalidateTenantAccessCache();
      return NextResponse.json({ data: res.rows[0] });
    }

    // 3. Ubah status (active/suspended) atau kuota
    const status =
      body.status === "active" || body.status === "suspended" ? body.status : undefined;
    const maxOutlets = body.maxOutlets !== undefined ? Number(body.maxOutlets) : undefined;
    const maxStaff = body.maxStaff !== undefined ? Number(body.maxStaff) : undefined;

    if (
      (maxOutlets !== undefined && (!Number.isInteger(maxOutlets) || maxOutlets < 1)) ||
      (maxStaff !== undefined && (!Number.isInteger(maxStaff) || maxStaff < 1))
    ) {
      return NextResponse.json({ error: "Nilai kuota tidak valid." }, { status: 400 });
    }

    const res = await dbQuery(
      `UPDATE public.platform_owner_whitelist
       SET status = COALESCE($1, status),
           max_outlets = COALESCE($2, max_outlets),
           max_staff = COALESCE($3, max_staff),
           updated_at = NOW()
       WHERE id = $4
       RETURNING *`,
      [status ?? null, maxOutlets ?? null, maxStaff ?? null, body.id]
    );
    if (!res.rows[0]) {
      return NextResponse.json({ error: "Akun UMKM tidak ditemukan." }, { status: 404 });
    }
    invalidateTenantAccessCache();
    return NextResponse.json({ data: res.rows[0] });
  } catch (err) {
    console.error("PATCH /api/superadmin/tenants error:", err);
    return NextResponse.json({ error: "Gagal memperbarui akun UMKM." }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const auth = await requireSuperAdmin();
  if ("response" in auth) return auth.response;

  const id = new URL(request.url).searchParams.get("id");
  if (!isUuid(id)) {
    return NextResponse.json({ error: "Parameter id valid wajib diisi." }, { status: 400 });
  }

  try {
    // Cek terlebih dahulu apakah akun sudah onboarding / memiliki usaha aktif — dilarang hapus agar lisensi tidak lepas
    const check = await dbQuery<{ user_id: string | null; has_business: boolean }>(
      `SELECT w.user_id,
              EXISTS (
                SELECT 1 FROM public.businesses b
                LEFT JOIN public.app_users u ON u.id = b.owner_user_id
                WHERE (w.user_id IS NOT NULL AND b.owner_user_id = w.user_id)
                   OR LOWER(u.email) = LOWER(w.email)
              ) AS has_business
       FROM public.platform_owner_whitelist w
       WHERE w.id = $1
       LIMIT 1`,
      [id]
    );
    const target = check.rows[0];
    if (!target) {
      return NextResponse.json({ error: "Akun UMKM tidak ditemukan." }, { status: 404 });
    }
    if (target.has_business) {
      return NextResponse.json(
        {
          error:
            "Akun UMKM yang sudah memiliki usaha aktif tidak dapat dihapus dari daftar lisensi. Gunakan tombol Suspend atau biarkan masa aktif berakhir.",
        },
        { status: 409 }
      );
    }

    const wl = await dbQuery<{ user_id: string | null }>(
      "DELETE FROM public.platform_owner_whitelist WHERE id = $1 RETURNING user_id",
      [id]
    );
    const userId = wl.rows[0]?.user_id;
    if (userId) {
      // Hapus app_users hanya jika belum punya usaha/keanggotaan
      await dbQuery(
        `DELETE FROM public.app_users
         WHERE id = $1
           AND NOT EXISTS (SELECT 1 FROM public.businesses WHERE owner_user_id = $1)
           AND NOT EXISTS (SELECT 1 FROM public.staff_memberships WHERE user_id = $1)`,
        [userId]
      );
    }
    invalidateTenantAccessCache();
    return NextResponse.json({ data: { deleted: true } });
  } catch (err) {
    console.error("DELETE /api/superadmin/tenants error:", err);
    return NextResponse.json({ error: "Gagal menghapus akun UMKM." }, { status: 500 });
  }
}
