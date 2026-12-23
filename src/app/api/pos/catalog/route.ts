import { NextResponse } from "next/server";
import { requireRole } from "@/lib/api/routeHelpers";
import { withUserDbContext } from "@/lib/db/pool";

const POS_ROLES = ["owner", "co_owner_finance", "outlet_manager", "cashier"] as const;

export async function GET(request: Request) {
  const auth = await requireRole(POS_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;
  const canSwitchOutlet = session.role === "owner" || session.role === "co_owner_finance";
  const reqOutlet = new URL(request.url).searchParams.get("outletId");
  const outletId = (canSwitchOutlet && reqOutlet ? reqOutlet : session.outletId) || reqOutlet;
  if (!outletId) {
    return NextResponse.json({ error: "outletId wajib diisi" }, { status: 400 });
  }
  try {
    const data = await withUserDbContext(session.userId, async (client) => {
      const [res, uomRes, allowedRes] = await Promise.all([
        client.query("SELECT public.get_pos_catalog($1, $2) AS catalog", [
          session.businessId,
          outletId,
        ]),
        client.query<{
          product_id: string;
          unit_id: string;
          unit_short: string;
          conversion_factor: string;
          sell_price: string | null;
        }>(
          `SELECT uc.product_id, uc.unit_id, u.short_name AS unit_short,
                  uc.conversion_factor, uc.sell_price
           FROM public.product_uom_conversions uc
           JOIN public.units u ON u.id = uc.unit_id
           WHERE uc.business_id = $1
           ORDER BY uc.conversion_factor ASC`,
          [session.businessId]
        ),
        client.query<{ id: string }>(
          `SELECT id FROM public.products
           WHERE business_id = $1
             AND is_active = TRUE
             AND (
               COALESCE(jsonb_array_length(outlet_overrides->'allowed_outlet_ids'), 0) = 0
               OR (outlet_overrides->'allowed_outlet_ids') ? $2::text
             )`,
          [session.businessId, outletId]
        ),
      ]);

      const allowedIds = new Set(allowedRes.rows.map((r) => r.id));
      const uomByProd = new Map<string, typeof uomRes.rows>();
      for (const row of uomRes.rows) {
        const list = uomByProd.get(row.product_id) ?? [];
        list.push(row);
        uomByProd.set(row.product_id, list);
      }

      const catalog = (res.rows[0]?.catalog ?? []) as Record<string, unknown>[];
      return catalog
        .filter((item) => allowedIds.has(String(item.id)))
        .map((item) => ({
          ...item,
          uom_conversions: uomByProd.get(String(item.id)) ?? [],
        }));
    });
    return NextResponse.json({ data });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
