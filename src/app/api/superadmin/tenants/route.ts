import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import type { PoolClient } from "pg";
import { validProfile, validQuota, type LicenseEvent } from "@/lib/platform/licenses";
import { platformQuery as dbQuery, withPlatformTransaction } from "@/lib/db/pool";
import { getServerSession, PIN_LOCK_COOKIE_NAME } from "@/lib/auth/session";
import {
  formatOwnerUsername,
  lockQuota,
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

// Only record the license snapshot. Never persist temporary passwords, phone or notes in history.
async function recordChange(client: PoolClient, id: string, action: LicenseEvent["action"], actor: string) {
  await client.query(
    `UPDATE public.platform_owner_whitelist SET updated_at=clock_timestamp(),
       license_history=jsonb_build_array(jsonb_build_object(
         'at', clock_timestamp(), 'actor', $2::text, 'action', $3::text, 'status', status,
         'expires_at', expires_at, 'max_outlets', max_outlets, 'max_staff', max_staff, 'plan_name', plan_name
       )) || (license_history - 19) WHERE id=$1`, [id, actor, action]);
}

export async function GET(request: Request) {
  const auth = await requireSuperAdmin();
  if ("response" in auth) return auth.response;

  try {
    const history = new URL(request.url).searchParams.get("history");
    if (history !== null) {
      if (!isUuid(history)) return NextResponse.json({error:"ID tidak valid."}, {status:400});
      const result = await dbQuery("SELECT license_history FROM public.platform_owner_whitelist WHERE id=$1 AND deleted_at IS NULL", [history]);
      return NextResponse.json({ data: result.rows[0]?.license_history ?? [] }, {headers: {"Cache-Control":"private, no-store"}});
    }
    const res = await dbQuery(
      `SELECT w.id,
              w.updated_at::text AS version, w.plan_name, w.contact_phone,
              w.email,
              u.full_name,
              u.must_change_password,
              w.business_label,
              w.status,
              w.max_outlets,
              w.max_staff,
              w.expires_at,
              w.notes,
              w.created_at,
              b.id AS business_id,
              b.name AS business_name,
              b.store_code,
              u.last_login_at,
              pc.outlet_count, pc.staff_count
       FROM public.platform_owner_whitelist w
       LEFT JOIN public.app_users u ON u.id = w.user_id OR (w.user_id IS NULL AND LOWER(u.email) = LOWER(w.email))
       LEFT JOIN public.businesses b ON b.owner_user_id = u.id
       CROSS JOIN LATERAL public.platform_counts(b.id,u.id) pc
       WHERE w.deleted_at IS NULL
       ORDER BY w.created_at DESC`
    );

    const tenants = res.rows.map((r) => ({
      ...r,
      username: formatOwnerUsername(r.email),
    }));

    return NextResponse.json({ data: { tenants } }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    console.error("GET /api/superadmin/tenants error:", err);
    return NextResponse.json(
      {
        error:
          "Gagal memuat daftar akun UMKM. Periksa migrasi database hingga SQL 18.",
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
  const maxOutlets = body.maxOutlets ?? 1;
  const maxStaff = body.maxStaff ?? 3;
  const isLifetime = body.isLifetime === true;
  const durationDays = isLifetime ? null : body.durationDays;

  if (
    !USERNAME_OR_EMAIL_RE.test(rawUsername) ||
    !fullName ||
    password.length < 8 ||
    Buffer.byteLength(password) > 72 ||
    !validProfile(body) ||
    !validQuota(maxOutlets, maxStaff) ||
    (!isLifetime && (typeof durationDays !== "number" || !Number.isInteger(durationDays) || durationDays < 1 || durationDays > 3650))
  ) {
    return NextResponse.json(
      {
        error:
          "Nama, Username (min 3 karakter), sandi sementara (min. 8 karakter, maks. 72 byte), kuota, dan durasi hari (1–3650 / Lifetime) wajib valid.",
      },
      { status: 400 }
    );
  }

  const normalizedEmail = normalizeOwnerLogin(rawUsername);
  const expiresAtIso =
    typeof durationDays === "number"
      ? new Date(Date.now() + durationDays * 86_400_000).toISOString()
      : null;

  try {
    if (isPlatformAdminEmail(rawUsername) || isPlatformAdminEmail(normalizedEmail)) {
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

    const id = await withPlatformTransaction(session.userId, async client => {
      const user = await client.query(
        `INSERT INTO public.app_users
          (email, full_name, password_hash, must_change_password, failed_login_attempts, locked_until, is_email_verified)
         VALUES ($1,$2,crypt($3,gen_salt('bf',10)),TRUE,0,NULL,TRUE) RETURNING id`,
        [normalizedEmail, fullName, password]);
      const wl = await client.query(
        `INSERT INTO public.platform_owner_whitelist
           (user_id,email,business_label,max_outlets,max_staff,expires_at,notes,created_by_email,plan_name,contact_phone)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [user.rows[0].id, normalizedEmail, businessLabel, maxOutlets, maxStaff, expiresAtIso, notes,
          session.email, strField(body.planName,60) || null, strField(body.contactPhone,24) || null]);
      await recordChange(client, wl.rows[0].id, "create", session.email);
      return wl.rows[0].id;
    });
    invalidateTenantAccessCache();
    return NextResponse.json({ data: { id, username: formatOwnerUsername(normalizedEmail) } }, { status: 201 });
  } catch (err) {
    const code = (err as {code?: string}).code;
    if (code === "23505") return NextResponse.json({ error: "Username sudah digunakan." }, { status: 409 });
    console.error("POST tenants", code);
    return NextResponse.json({ error: "Gagal membuat akun Owner UMKM." }, { status: 500 });
  }
}

class Rejected extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}

export async function PATCH(request: Request) {
  const auth = await requireSuperAdmin();
  if ("response" in auth) return auth.response;
  const body = await readJson(request);
  if (!body || !isUuid(body.id) || typeof body.version !== "string") {
    return NextResponse.json({ error: "Muat ulang daftar untuk mendapatkan versi akun terbaru." }, { status: 400 });
  }
  const id = body.id;
  const actions = ["resetPassword", "extendDays", "setLifetime", "status", "edit"].filter(k => k in body);
  if (actions.length !== 1) return NextResponse.json({ error: "Pilih satu tindakan." }, { status: 400 });

  try {
    const revoked = await withPlatformTransaction(auth.session.userId, async client => {
      const { rows: [row] } = await client.query(
        `SELECT w.user_id, w.email, w.updated_at::text AS version, w.status, w.expires_at,
                u.id AS owner_id, b.id AS business_id
         FROM public.platform_owner_whitelist w
         LEFT JOIN public.app_users u ON lower(u.email)=lower(w.email) AND (w.user_id IS NULL OR u.id=w.user_id)
         LEFT JOIN public.businesses b ON b.owner_user_id=u.id
         WHERE w.id=$1 AND w.deleted_at IS NULL FOR UPDATE OF w`, [id]);
      if (!row || row.version !== body.version) {
        throw new Rejected("Data pelanggan berubah. Muat ulang daftar sebelum melanjutkan.");
      }
      if (isPlatformAdminEmail(row.email) || row.email.toLowerCase() === auth.session.email.toLowerCase()) {
        throw new Rejected("Akun Super Admin dilindungi.", 403);
      }
      if (row.user_id && !row.owner_id) throw new Rejected("Periksa hubungan akun dengan pemilik.");
      let action: LicenseEvent["action"];
      const sessions: string[] = [];
      if (body.edit === true) {
        const { maxOutlets, maxStaff } = body;
        if (!validQuota(maxOutlets, maxStaff) || !validProfile(body) ||
            !["businessLabel","planName","contactPhone","notes"].every(k => typeof body[k] === "string")) {
          throw new Rejected("Periksa data pelanggan, nomor telepon dan kuota.", 400);
        }
        if (row.business_id) {
          await lockQuota(client, row.business_id);
          const { rows: [used] } = await client.query(
            "SELECT * FROM public.platform_counts($1,$2)", [row.business_id, row.owner_id]);
          if (Number(maxOutlets) < used.outlet_count || Number(maxStaff) < used.staff_count) {
            throw new Rejected(`Kuota kurang dari pemakaian aktif (${used.outlet_count} cabang, ${used.staff_count} pegawai).`);
          }
        }
        await client.query(
          `UPDATE public.platform_owner_whitelist SET business_label=$2, plan_name=$3, contact_phone=$4,
             notes=$5, max_outlets=$6, max_staff=$7 WHERE id=$1`,
          [id, strField(body.businessLabel,120) || null, strField(body.planName,60) || null,
           strField(body.contactPhone,24) || null, strField(body.notes,300) || null, maxOutlets, maxStaff]);
        action = "edit";
      } else if (body.status === "active" || body.status === "suspended") {
        if (row.status === body.status) throw new Rejected("Status sudah sesuai.");
        await client.query("UPDATE public.platform_owner_whitelist SET status=$2 WHERE id=$1", [id, body.status]);
        action = body.status;
      } else if (body.setLifetime === true || body.extendDays !== undefined) {
        if (!row.expires_at) throw new Rejected("Lisensi sudah Lifetime.");
        if (body.setLifetime === true) {
          await client.query("UPDATE public.platform_owner_whitelist SET expires_at=NULL WHERE id=$1", [id]);
          action = "lifetime";
        } else {
          const days = body.extendDays;
          if (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > 3650) {
            throw new Rejected("Durasi harus 1–3650 hari.", 400);
          }
          await client.query(
            `UPDATE public.platform_owner_whitelist
             SET expires_at=greatest(now(),expires_at) + $2::int * interval '24 hours' WHERE id=$1`, [id, days]);
          action = "extend";
        }
      } else if (typeof body.resetPassword === "string") {
        if (body.resetPassword.length < 8 || Buffer.byteLength(body.resetPassword) > 72) {
          throw new Rejected("Sandi minimal 8 karakter dan maksimal 72 byte.", 400);
        }
        if (!row.owner_id) throw new Rejected("Periksa hubungan akun dengan pemilik.");
        await client.query(
          `UPDATE public.app_users SET password_hash=crypt($1,gen_salt('bf',10)), must_change_password=true,
             failed_login_attempts=0, locked_until=NULL, updated_at=now() WHERE id=$2`,
          [body.resetPassword, row.owner_id]);
        const result = await client.query(
          `UPDATE public.active_sessions SET is_revoked=true, revoked_at=now()
           WHERE user_id=$1 AND NOT is_revoked RETURNING id`, [row.owner_id]);
        sessions.push(...result.rows.map(s => s.id));
        action = "reset";
      } else {
        throw new Rejected("Tindakan tidak valid.", 400);
      }
      await recordChange(client, id, action, auth.session.email);
      return sessions;
    });
    revoked.forEach(sid => markSessionRevoked(sid));
    invalidateTenantAccessCache();
    return NextResponse.json({ data: { id } });
  } catch (err) {
    if (err instanceof Rejected) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("PATCH tenants", (err as {code?: string}).code);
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

  const body = await readJson(request);
  const username = strField(body?.confirmUsername, 160);
  const business = body?.businessId;
  if (!username || (business !== null && !isUuid(business))) {
    return NextResponse.json({ error: "Konfirmasi nama pengguna dan usaha diperlukan." }, { status: 400 });
  }
  const email = normalizeOwnerLogin(username);
  if (isPlatformAdminEmail(email) || isPlatformAdminEmail(username) ||
      email === auth.session.email.toLowerCase()) {
    return NextResponse.json({ error: "Akun Super Admin dilindungi." }, { status: 403 });
  }

  try {
    const { rows: [outcome] } = await dbQuery<{
      result: "deleted" | "archived" | "stale" | "busy" | "linked";
      revoked: string[] | null;
    }>("SELECT * FROM public.retire_tenant($1, $2, $3, $4)", [id, email, business, auth.session.email]);
    if (outcome.result === "busy") {
      return NextResponse.json({ error: "Tutup shift dan selesaikan pengajuan aktif dahulu." }, { status: 409 });
    }
    if (outcome.result === "linked") {
      return NextResponse.json({ error: "Periksa hubungan akun dengan usaha dan keanggotaan lain." }, { status: 409 });
    }
    if (outcome.result !== "deleted" && outcome.result !== "archived") {
      return NextResponse.json({ error: "Nama pengguna tidak cocok atau data berubah. Muat ulang daftar." }, { status: 409 });
    }
    for (const sid of outcome.revoked ?? []) markSessionRevoked(sid);
    invalidateTenantAccessCache();
    return NextResponse.json({ data: { deleted: true, archived: outcome.result === "archived" } });
  } catch (err) {
    console.error("DELETE /api/superadmin/tenants error:", err);
    return NextResponse.json({ error: "Gagal menghapus akun UMKM." }, { status: 500 });
  }
}
