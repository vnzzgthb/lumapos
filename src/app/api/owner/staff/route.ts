import Decimal from "decimal.js";
import { NextResponse } from "next/server";
import { withUserDbContext } from "@/lib/db/pool";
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
    const data = await withUserDbContext(session.userId, async (client) => {
      const [outlets, memberships, invitations] = await Promise.all([
        client.query(
          `SELECT id, name, code, phone, address, invoice_prefix, tax_rate, tax_inclusive,
                  service_charge_rate, enabled_modes, geofence_enabled, geofence_lat,
                  geofence_lng, geofence_radius_m, is_active, created_at
           FROM public.outlets
           WHERE business_id = $1
           ORDER BY created_at ASC`,
          [session.businessId]
        ),
        // Exclude pin_hash from API output.
        client.query(
          `SELECT sm.id, sm.outlet_id, o.name AS outlet_name, sm.user_id,
                  up.full_name, up.email, up.avatar_url, sm.role,
                  sm.max_discount_pct, sm.base_salary, sm.is_active,
                  sm.pin_locked_until, sm.created_at
           FROM public.staff_memberships sm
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
        outlets: outlets.rows,
        staffMemberships: memberships.rows,
        invitations: invitations.rows,
      };
    });

    return NextResponse.json({ data });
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

      const data = await withUserDbContext(session.userId, async (client) => {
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

      const data = await withUserDbContext(session.userId, async (client) => {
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
