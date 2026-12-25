import type { PoolClient } from "pg";
import type { AuthedSession } from "./routeHelpers";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(raw: unknown): raw is string {
  return typeof raw === "string" && UUID_RE.test(raw);
}

type Scope = Pick<AuthedSession, "businessId" | "outletId" | "role" | "userId">;
export const canSelectOutlet = (s: Scope) => s.role === "owner" || s.role === "co_owner_finance";

export async function hasCurrentAssignment(client: PoolClient, s: Scope) {
  const result = await client.query(
    `SELECT 1 FROM public.staff_memberships sm
       WHERE sm.business_id = $1 AND sm.user_id = $2 AND sm.is_active AND sm.role = $3
         AND (sm.role IN ('owner', 'co_owner_finance') OR
           (sm.outlet_id = $4::uuid AND EXISTS (
             SELECT 1 FROM public.outlets o WHERE o.id = sm.outlet_id
               AND o.business_id = sm.business_id AND o.is_active
           )))`,
    [s.businessId, s.userId, s.role, s.outletId ?? null]
  );
  return result.rowCount === 1;
}

// A missing destination is unambiguous only for one active outlet.
export async function writeOutlet(client: PoolClient, s: Scope, requested: unknown) {
  if (requested != null && requested !== "" &&
      !isUuid(requested)) {
    throw { code: "P0001", message: "Cabang tidak valid." };
  }
  if (!canSelectOutlet(s) && (!s.outletId || (requested && requested !== s.outletId))) {
    throw { code: "42501" };
  }
  const id = canSelectOutlet(s) ? requested || null : s.outletId;
  const result = await client.query<{ id: string }>(
    `SELECT id FROM public.outlets WHERE business_id = $1 AND is_active
       AND ($2::uuid IS NULL OR id = $2) LIMIT 2`, [s.businessId, id]
  );
  if (result.rows.length !== 1) {
    throw { code: "P0001", message: "Pilih satu cabang aktif melalui filter cabang terlebih dahulu." };
  }
  return result.rows[0].id;
}

export async function productScope(
  client: PoolClient,
  session: Scope,
  body: Record<string, unknown>,
  productId?: string
) {
  const overrides = body.outletOverrides as { allowed_outlet_ids?: unknown } | undefined;
  const selected = overrides?.allowed_outlet_ids ?? [];
  if (!Array.isArray(selected) || !selected.every(isUuid)) {
    throw { code: "P0001", message: "Daftar cabang produk tidak valid." };
  }
  if (!canSelectOutlet(session)) {
    const outlet = await writeOutlet(client, session, body.outletId);
    if (selected.some((id) => id !== outlet)) throw { code: "42501" };
    if (productId) {
      const current = await client.query(
        `SELECT 1 FROM public.products WHERE id=$1 AND business_id=$2
           AND outlet_overrides->'allowed_outlet_ids'=jsonb_build_array($3::uuid) FOR UPDATE`,
        [productId, session.businessId, outlet]
      );
      if (!current.rowCount) throw { code: "P0001", message: "Produk bersama dikelola pemilik." };
    }
    if (!productId || overrides) body.outletOverrides = { ...overrides, allowed_outlet_ids: [outlet] };
    body.outletId = outlet;
    return;
  }
  if (selected.length) {
    const result = await client.query(
      "SELECT id FROM public.outlets WHERE business_id=$1 AND is_active AND id=ANY($2::uuid[])",
      [session.businessId, selected]
    );
    if (result.rowCount !== selected.length) throw { code: "P0001", message: "Periksa cabang produk." };
    // A form selection takes precedence over a different dashboard filter.
    if (selected.length === 1) body.outletId = selected[0];
    else if (isUuid(body.outletId) && !selected.includes(body.outletId)) body.outletId = undefined;
  }
  if (body.outletId) await writeOutlet(client, session, body.outletId);
}
