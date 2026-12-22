import Decimal from "decimal.js";
import { NextResponse } from "next/server";
import { withUserDbContext } from "@/lib/db/pool";
import { checkTenantAccessByBusinessId } from "@/lib/auth/platformAdmin";
import {
  isUuid,
  parseDecimal,
  pgErrorResponse,
  readJson,
  requireRole,
  strField,
  type StaffRole,
} from "@/lib/api/routeHelpers";

const GET_ROLES = ["owner", "co_owner_finance", "outlet_manager"] as const;
const INVITE_ROLES = ["owner", "outlet_manager"] as const;
const ALL_STAFF_ROLES: readonly StaffRole[] = [
  "owner",
  "co_owner_finance",
  "outlet_manager",
  "cashier",
  "warehouse_staff",
];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function GET() {
  const auth = await requireRole(GET_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;

  try {
    const [data, tenantAccess] = await Promise.all([
      withUserDbContext(session.userId, async (client) => {
        const [bizRes, outlets, memberships, invitations] = await Promise.all([
          client.query<{ id: string; name: string; store_code: string | null }>(
            `SELECT id, name, store_code FROM public.businesses WHERE id = $1 LIMIT 1`,
            [session.businessId]
          ),
          client.query(
            `SELECT id, name, code, phone, address, invoice_prefix, receipt_footer,
                    google_review_url, qris_image_path, receipt_logo_path, tax_rate, tax_inclusive,
                    service_charge_rate, enabled_modes, geofence_enabled, geofence_lat,
                    geofence_lng, geofence_radius_m, is_active, created_at
             FROM public.outlets
             WHERE business_id = $1
             ORDER BY created_at ASC`,
            [session.businessId]
          ),
          // Exclude pin_hash value from API output, only expose boolean has_pin + live monitoring stats.
          client.query(
            `SELECT sm.id, sm.outlet_id, o.name AS outlet_name, sm.user_id,
                    COALESCE(up.full_name, au.full_name) AS full_name,
                    COALESCE(up.email, au.email) AS email,
                    up.avatar_url, sm.role,
                    sm.max_discount_pct, sm.base_salary, sm.is_active,
                    (sm.pin_hash IS NOT NULL) AS has_pin,
                    au.last_login_at,
                    (
                      SELECT COUNT(*)::int
                      FROM public.active_sessions s
                      WHERE s.business_id = sm.business_id
                        AND s.user_id = sm.user_id
                        AND s.is_revoked = FALSE
                    ) AS active_sessions_count,
                    sm.pin_locked_until, sm.created_at
             FROM public.staff_memberships sm
             LEFT JOIN public.app_users au ON au.id = sm.user_id
             LEFT JOIN public.users_profile up ON up.id = sm.user_id
             LEFT JOIN public.outlets o ON o.id = sm.outlet_id
             WHERE sm.business_id = $1
             ORDER BY sm.created_at ASC`,
            [session.businessId]
          ),
          client.query(
            `SELECT si.id, si.outlet_id, o.name AS outlet_name, si.email, si.role,
                    si.max_discount_pct, si.status, si.expires_at, si.accepted_at, si.created_at
             FROM public.staff_invitations si
             LEFT JOIN public.outlets o ON o.id = si.outlet_id
             WHERE si.business_id = $1
             ORDER BY si.created_at DESC`,
            [session.businessId]
          ),
        ]);

        return {
          business: bizRes.rows[0] ?? null,
          outlets: outlets.rows,
          staffMemberships: memberships.rows,
          invitations: invitations.rows,
        };
      }),
      checkTenantAccessByBusinessId(session.businessId),
    ]);

    return NextResponse.json({
      data: {
        ...data,
        quotas: {
          maxOutlets: tenantAccess.maxOutlets,
          maxStaff: tenantAccess.maxStaff,
        },
      },
    });
  } catch (err) {
    return pgErrorResponse(err, "GET /api/owner/staff");
  }
}

export async function POST(request: Request) {
  const auth = await requireRole(INVITE_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;

  const body = await readJson(request);
  if (!body) return NextResponse.json({ error: "Payload JSON tidak valid." }, { status: 400 });

  try {
    if (body.action === "create_outlet") {
      if (session.role !== "owner") {
        return NextResponse.json({ error: "Hanya Owner yang dapat menambah cabang." }, { status: 403 });
      }
      const name = strField(body.name, 100);
      const code = strField(body.code, 20).toUpperCase();
      const taxRate = parseDecimal(body.taxRate ?? 0, { max: new Decimal(100) });
      const serviceChargeRate = parseDecimal(body.serviceChargeRate ?? 0, { max: new Decimal(100) });
      if (!name || !/^[A-Z0-9_-]{2,20}$/.test(code) || !taxRate || !serviceChargeRate) {
        return NextResponse.json({ error: "Nama, kode cabang (2-20 alfanumerik), atau tarif tidak valid." }, { status: 400 });
      }
      const enabledModes = Array.isArray(body.enabledModes)
        ? body.enabledModes.filter((m): m is string => typeof m === "string" && m.length > 0)
        : ["retail"];

      const tenantQuota = await checkTenantAccessByBusinessId(session.businessId);
      const data = await withUserDbContext(session.userId, async (client) => {
        const countRes = await client.query<{ cnt: number }>(
          "SELECT COUNT(*)::int AS cnt FROM public.outlets WHERE business_id = $1 AND is_active = TRUE",
          [session.businessId]
        );
        if ((countRes.rows[0]?.cnt ?? 0) >= tenantQuota.maxOutlets) {
          throw {
            code: "P0001",
            message: `Kuota cabang paket Anda (${tenantQuota.maxOutlets} cabang) telah tercapai. Hubungi Admin untuk upgrade.`,
          };
        }
        const res = await client.query(
          `INSERT INTO public.outlets
             (business_id, name, code, phone, address, tax_rate, tax_inclusive, service_charge_rate, enabled_modes)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::text[])
           RETURNING *`,
          [
            session.businessId,
            name,
            code,
            strField(body.phone, 40) || null,
            strField(body.address, 300) || null,
            taxRate.toFixed(2),
            body.taxInclusive === true,
            serviceChargeRate.toFixed(2),
            enabledModes.length > 0 ? enabledModes : ["retail"],
          ]
        );
        return res.rows[0];
      });
      return NextResponse.json({ data }, { status: 201 });
    }

    if (body.action === "create_staff_account") {
      if (session.role !== "owner") {
        return NextResponse.json(
          { error: "Hanya Admin Utama (Owner) yang dapat membuat akun login pegawai." },
          { status: 403 }
        );
      }
      const fullName = strField(body.fullName, 120);
      const rawLogin = strField(body.loginId, 160).toLowerCase();
      // Scope username kasir ke business_id agar 100% anti-bentrok antar UMKM berbeda.
      const bizTag = session.businessId.replace(/-/g, "").slice(0, 8);
      const loginEmail = rawLogin.includes("@")
        ? rawLogin
        : /^[a-z0-9._-]{3,40}$/.test(rawLogin)
        ? `${rawLogin}.${bizTag}@staff.lumapos.local`
        : "";
      const pin = strField(body.pin, 6);
      const role = body.role as StaffRole;
      const maxDiscountPct = parseDecimal(body.maxDiscountPct ?? 5, { max: new Decimal(100) });
      const baseSalary = parseDecimal(body.baseSalary ?? 0);

      if (
        !fullName ||
        !EMAIL_RE.test(loginEmail) ||
        !/^\d{6}$/.test(pin) ||
        !ALL_STAFF_ROLES.includes(role) ||
        role === "owner" ||
        !maxDiscountPct ||
        !baseSalary
      ) {
        return NextResponse.json(
          {
            error:
              "Nama, Username/Email (min 3 karakter), PIN 6 digit angka, dan role pegawai wajib valid.",
          },
          { status: 400 }
        );
      }

      const tenantQuota = await checkTenantAccessByBusinessId(session.businessId);

      const data = await withUserDbContext(session.userId, async (client) => {
        const staffCountRes = await client.query<{ cnt: number }>(
          `SELECT COUNT(*)::int AS cnt
           FROM public.staff_memberships
           WHERE business_id = $1 AND is_active = TRUE AND role <> 'owner'`,
          [session.businessId]
        );
        const existingUser = await client.query<{ id: string }>(
          "SELECT id FROM public.app_users WHERE LOWER(email) = $1 LIMIT 1",
          [loginEmail]
        );
        if (existingUser.rows[0]) {
          const foreignCheck = await client.query(
            `SELECT 1 FROM public.staff_memberships
             WHERE user_id = $1 AND business_id <> $2
             LIMIT 1`,
            [existingUser.rows[0].id, session.businessId]
          );
          if ((foreignCheck.rowCount ?? 0) > 0) {
            throw {
              code: "P0001",
              message: "Username/Email tersebut sudah terdaftar pada usaha lain. Gunakan username berbeda.",
            };
          }
        } else if ((staffCountRes.rows[0]?.cnt ?? 0) >= tenantQuota.maxStaff) {
          throw {
            code: "P0001",
            message: `Kuota akun pegawai paket Anda (${tenantQuota.maxStaff} akun) telah tercapai. Hubungi Admin untuk upgrade.`,
          };
        }

        const uRes = await client.query<{ id: string; email: string; full_name: string }>(
          `INSERT INTO public.app_users (email, full_name, is_email_verified)
           VALUES ($1, $2, TRUE)
           ON CONFLICT (email) DO UPDATE
           SET full_name = EXCLUDED.full_name,
               updated_at = NOW()
           RETURNING id, email, full_name`,
          [loginEmail, fullName]
        );
        const targetUser = uRes.rows[0];

        const mRes = await client.query(
          `INSERT INTO public.staff_memberships
             (business_id, outlet_id, user_id, role, pin_hash, max_discount_pct, base_salary, is_active)
           VALUES ($1, $2, $3, $4::public.staff_role, crypt($5, gen_salt('bf', 10)), $6, $7, TRUE)
           ON CONFLICT (business_id, user_id) DO UPDATE
           SET outlet_id = EXCLUDED.outlet_id,
               role = EXCLUDED.role,
               pin_hash = crypt($5, gen_salt('bf', 10)),
               pin_failed_attempts = 0,
               pin_locked_until = NULL,
               max_discount_pct = EXCLUDED.max_discount_pct,
               base_salary = EXCLUDED.base_salary,
               is_active = TRUE,
               updated_at = NOW()
           RETURNING id, user_id, role, is_active`,
          [
            session.businessId,
            isUuid(body.outletId) ? body.outletId : null,
            targetUser.id,
            role,
            pin,
            maxDiscountPct.toFixed(2),
            baseSalary.toFixed(2),
          ]
        );

        await client.query(
          `INSERT INTO public.audit_logs
             (business_id, actor_id, actor_role, action, entity_name, entity_id, new_data)
           VALUES ($1, $2, $3, 'STAFF_ACCOUNT_CREATED', 'staff_memberships', $4, $5::jsonb)`,
          [
            session.businessId,
            session.userId,
            session.role,
            mRes.rows[0].id,
            JSON.stringify({
              full_name: fullName,
              login: loginEmail,
              role,
              max_discount_pct: maxDiscountPct.toFixed(2),
            }),
          ]
        );

        return {
          membershipId: mRes.rows[0].id,
          email: targetUser.email,
          fullName: targetUser.full_name,
          role,
        };
      });

      return NextResponse.json({ data }, { status: 201 });
    }

    if (body.action === "invite_staff") {
      const email = strField(body.email, 160).toLowerCase();
      const role = body.role as StaffRole;
      const maxDiscountPct = parseDecimal(body.maxDiscountPct ?? 5, { max: new Decimal(100) });
      if (!EMAIL_RE.test(email) || !ALL_STAFF_ROLES.includes(role) || !maxDiscountPct) {
        return NextResponse.json({ error: "Email Google, role, atau batas diskon tidak valid." }, { status: 400 });
      }
      if (session.role === "outlet_manager" && ["owner", "co_owner_finance"].includes(role)) {
        return NextResponse.json(
          { error: "Manajer cabang tidak dapat mengundang role Owner/Finance." },
          { status: 403 }
        );
      }

      const tenantQuota = await checkTenantAccessByBusinessId(session.businessId);
      const data = await withUserDbContext(session.userId, async (client) => {
        const countRes = await client.query<{ cnt: number }>(
          "SELECT COUNT(*)::int AS cnt FROM public.outlets WHERE business_id = $1 AND is_active = TRUE",
          [session.businessId]
        );
        if ((countRes.rows[0]?.cnt ?? 0) >= tenantQuota.maxOutlets) {
          throw {
            code: "P0001",
            message: `Kuota cabang paket Anda (${tenantQuota.maxOutlets} cabang) telah tercapai. Hubungi Admin untuk upgrade.`,
          };
        }
        const res = await client.query(
          `INSERT INTO public.staff_invitations
             (business_id, outlet_id, email, role, max_discount_pct, status, invited_by)
           VALUES ($1, $2, $3, $4::public.staff_role, $5, 'pending', $6)
           ON CONFLICT (business_id, email) DO UPDATE
           SET outlet_id = EXCLUDED.outlet_id,
               role = EXCLUDED.role,
               max_discount_pct = EXCLUDED.max_discount_pct,
               status = 'pending',
               expires_at = NOW() + INTERVAL '7 days',
               invited_by = EXCLUDED.invited_by
           RETURNING *`,
          [
            session.businessId,
            isUuid(body.outletId) ? body.outletId : null,
            email,
            role,
            maxDiscountPct.toFixed(2),
            session.userId,
          ]
        );
        return res.rows[0];
      });
      return NextResponse.json({ data }, { status: 201 });
    }

    return NextResponse.json({ error: "Action tidak dikenali." }, { status: 400 });
  } catch (err) {
    return pgErrorResponse(err, "POST /api/owner/staff");
  }
}

export async function PATCH(request: Request) {
  const auth = await requireRole(INVITE_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;

  const body = await readJson(request);
  if (!body) return NextResponse.json({ error: "Payload JSON tidak valid." }, { status: 400 });

  try {
    if (body.action === "revoke_invitation") {
      if (!isUuid(body.invitationId)) {
        return NextResponse.json({ error: "invitationId valid wajib diisi." }, { status: 400 });
      }
      const revoked = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query(
          `UPDATE public.staff_invitations
           SET status = 'revoked'
           WHERE id = $1 AND business_id = $2
           RETURNING id, email, status`,
          [body.invitationId, session.businessId]
        );
        return res.rows[0] ?? null;
      });
      if (!revoked) return NextResponse.json({ error: "Undangan tidak ditemukan." }, { status: 404 });
      return NextResponse.json({ data: revoked });
    }

    if (session.role !== "owner") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (body.action === "update_owner_password") {
      const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";
      if (newPassword.length < 8 || newPassword.length > 72) {
        return NextResponse.json(
          { error: "Password Admin Utama wajib 8 sampai 72 karakter." },
          { status: 400 }
        );
      }
      const updated = await withUserDbContext(session.userId, async (client) => {
        await client.query(
          `UPDATE public.app_users
           SET password_hash = crypt($1, gen_salt('bf', 10)),
               must_change_password = FALSE,
               failed_login_attempts = 0,
               locked_until = NULL,
               updated_at = NOW()
           WHERE id = $2`,
          [newPassword, session.userId]
        );
        const res = await client.query(
          `UPDATE public.staff_memberships
           SET pin_hash = crypt($1, gen_salt('bf', 10)),
               pin_failed_attempts = 0,
               pin_locked_until = NULL,
               updated_at = NOW()
           WHERE user_id = $2 AND business_id = $3 AND role = 'owner'
           RETURNING id`,
          [newPassword, session.userId, session.businessId]
        );
        if (res.rows[0]) {
          await client.query(
            `INSERT INTO public.audit_logs
               (business_id, actor_id, actor_role, action, entity_name, entity_id, new_data)
             VALUES ($1, $2, $3, 'OWNER_PASSWORD_UPDATED', 'staff_memberships', $4, '{"password_updated":true}'::jsonb)`,
            [session.businessId, session.userId, session.role, res.rows[0].id]
          );
        }
        return res.rows[0] ?? null;
      });
      if (!updated) {
        return NextResponse.json({ error: "Akun Owner tidak ditemukan." }, { status: 404 });
      }
      return NextResponse.json({ data: { ok: true } });
    }

    if (body.action === "reset_staff_pin") {
      const newPin = strField(body.newPin, 6);
      if (!isUuid(body.membershipId) || !/^\d{6}$/.test(newPin)) {
        return NextResponse.json(
          { error: "membershipId dan PIN baru 6 digit angka wajib diisi." },
          { status: 400 }
        );
      }
      const updated = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query(
          `UPDATE public.staff_memberships
           SET pin_hash = crypt($1, gen_salt('bf', 10)),
               pin_failed_attempts = 0,
               pin_locked_until = NULL,
               updated_at = NOW()
           WHERE id = $2 AND business_id = $3
           RETURNING id, user_id, role`,
          [newPin, body.membershipId, session.businessId]
        );
        if (res.rows[0]) {
          await client.query(
            `INSERT INTO public.audit_logs
               (business_id, actor_id, actor_role, action, entity_name, entity_id, new_data)
             VALUES ($1, $2, $3, 'STAFF_PIN_RESET', 'staff_memberships', $4, '{"pin_reset":true}'::jsonb)`,
            [session.businessId, session.userId, session.role, body.membershipId]
          );
        }
        return res.rows[0] ?? null;
      });
      if (!updated) return NextResponse.json({ error: "Staf tidak ditemukan." }, { status: 404 });
      return NextResponse.json({ data: updated });
    }

    if (body.action === "toggle_staff_active") {
      if (!isUuid(body.membershipId) || typeof body.isActive !== "boolean") {
        return NextResponse.json({ error: "membershipId dan isActive wajib valid." }, { status: 400 });
      }
      const updated = await withUserDbContext(session.userId, async (client) => {
        const check = await client.query<{ user_id: string }>(
          "SELECT user_id FROM public.staff_memberships WHERE id = $1 AND business_id = $2",
          [body.membershipId, session.businessId]
        );
        if (!check.rows[0]) return null;
        if (check.rows[0].user_id === session.userId && !body.isActive) {
          throw { code: "P0001", message: "Owner tidak dapat menonaktifkan akun sendiri." };
        }
        const res = await client.query(
          `UPDATE public.staff_memberships
           SET is_active = $1
           WHERE id = $2 AND business_id = $3
           RETURNING id, user_id, role, is_active`,
          [body.isActive, body.membershipId, session.businessId]
        );
        return res.rows[0];
      });
      if (!updated) return NextResponse.json({ error: "Staf tidak ditemukan." }, { status: 404 });
      return NextResponse.json({ data: updated });
    }

    if (body.action === "update_outlet_profile") {
      if (!isUuid(body.outletId)) {
        return NextResponse.json({ error: "outletId tidak valid." }, { status: 400 });
      }
      const name = strField(body.name, 100);
      const phone = strField(body.phone, 40) || null;
      const address = strField(body.address, 300) || null;
      const receiptFooter = strField(body.receiptFooter, 300) || null;
      const googleReviewUrl = strField(body.googleReviewUrl, 300) || null;
      const qrisImagePath = strField(body.qrisImagePath, 300) || null;
      const receiptLogoPath = strField(body.receiptLogoPath, 300) || null;
      const taxRate = parseDecimal(body.taxRate ?? 0, { max: new Decimal(100) });
      const serviceChargeRate = parseDecimal(body.serviceChargeRate ?? 0, { max: new Decimal(100) });
      const ALLOWED_MODES = new Set(["retail", "fnb", "wholesale", "service"]);
      const enabledModes = Array.isArray(body.enabledModes)
        ? body.enabledModes.filter(
            (m): m is string => typeof m === "string" && ALLOWED_MODES.has(m)
          )
        : [];

      if (!name || !taxRate || !serviceChargeRate || enabledModes.length === 0) {
        return NextResponse.json(
          { error: "Nama cabang, tarif pajak/service, dan minimal 1 mode POS wajib valid." },
          { status: 400 }
        );
      }
      if (googleReviewUrl && !/^https?:\/\//i.test(googleReviewUrl)) {
        return NextResponse.json(
          { error: "Link Google Review harus diawali http:// atau https://." },
          { status: 400 }
        );
      }
      if (qrisImagePath && !qrisImagePath.startsWith(`${session.businessId}/`)) {
        return NextResponse.json(
          { error: "Path gambar QRIS tidak valid untuk bisnis ini." },
          { status: 400 }
        );
      }
      if (receiptLogoPath && !receiptLogoPath.startsWith(`${session.businessId}/`)) {
        return NextResponse.json(
          { error: "Path logo struk tidak valid untuk bisnis ini." },
          { status: 400 }
        );
      }

      const updated = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query(
          `UPDATE public.outlets
           SET name = $1,
               phone = $2,
               address = $3,
               receipt_footer = $4,
               google_review_url = $5,
               qris_image_path = $6,
               receipt_logo_path = $7,
               tax_rate = $8,
               tax_inclusive = $9,
               service_charge_rate = $10,
               enabled_modes = $11::text[],
               updated_at = NOW()
           WHERE id = $12 AND business_id = $13
           RETURNING id, name, code, phone, address, receipt_footer, google_review_url,
                     qris_image_path, receipt_logo_path, tax_rate, tax_inclusive, service_charge_rate, enabled_modes`,
          [
            name,
            phone,
            address,
            receiptFooter,
            googleReviewUrl,
            qrisImagePath,
            receiptLogoPath,
            taxRate.toFixed(2),
            body.taxInclusive === true,
            serviceChargeRate.toFixed(2),
            enabledModes,
            body.outletId,
            session.businessId,
          ]
        );
        if (res.rows[0]) {
          await client.query(
            `INSERT INTO public.audit_logs
               (business_id, actor_id, actor_role, action, entity_name, entity_id, new_data)
             VALUES ($1, $2, $3, 'OUTLET_PROFILE_UPDATED', 'outlets', $4, $5::jsonb)`,
            [
              session.businessId,
              session.userId,
              session.role,
              body.outletId,
              JSON.stringify({ name, enabledModes, hasQris: Boolean(qrisImagePath) }),
            ]
          );
        }
        return res.rows[0] ?? null;
      });
      if (!updated) return NextResponse.json({ error: "Cabang tidak ditemukan." }, { status: 404 });
      return NextResponse.json({ data: updated });
    }

    if (body.action === "update_outlet_geofence") {
      if (!isUuid(body.outletId) || typeof body.geofenceEnabled !== "boolean") {
        return NextResponse.json({ error: "outletId dan geofenceEnabled wajib valid." }, { status: 400 });
      }
      const lat = body.geofenceLat === undefined || body.geofenceLat === null || body.geofenceLat === "" ? null : Number(body.geofenceLat);
      const lng = body.geofenceLng === undefined || body.geofenceLng === null || body.geofenceLng === "" ? null : Number(body.geofenceLng);
      const radiusM = Number(body.geofenceRadiusM ?? 100);
      if (
        !Number.isInteger(radiusM) ||
        radiusM < 20 ||
        (lat !== null && (!Number.isFinite(lat) || lat < -90 || lat > 90)) ||
        (lng !== null && (!Number.isFinite(lng) || lng < -180 || lng > 180))
      ) {
        return NextResponse.json({ error: "Koordinat atau radius geofence (min 20m) tidak valid." }, { status: 400 });
      }

      const updated = await withUserDbContext(session.userId, async (client) => {
        const res = await client.query(
          `UPDATE public.outlets
           SET geofence_enabled = $1,
               geofence_lat = COALESCE($2, geofence_lat),
               geofence_lng = COALESCE($3, geofence_lng),
               geofence_radius_m = $4
           WHERE id = $5 AND business_id = $6
           RETURNING id, code, name, geofence_enabled, geofence_lat, geofence_lng, geofence_radius_m`,
          [body.geofenceEnabled, lat, lng, radiusM, body.outletId, session.businessId]
        );
        return res.rows[0] ?? null;
      });
      if (!updated) return NextResponse.json({ error: "Cabang tidak ditemukan." }, { status: 404 });
      return NextResponse.json({ data: updated });
    }

    return NextResponse.json({ error: "Action tidak dikenali." }, { status: 400 });
  } catch (err) {
    return pgErrorResponse(err, "PATCH /api/owner/staff");
  }
}
