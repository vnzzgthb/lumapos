import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { withUserDbContext } from "@/lib/db/pool";

export async function GET(request: Request) {
  const session = await getServerSession();
  if (!session?.businessId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const outletId = new URL(request.url).searchParams.get("outletId") || session.outletId;
  if (!outletId) {
    return NextResponse.json({ error: "outletId wajib diisi" }, { status: 400 });
  }
  try {
    const data = await withUserDbContext(session.userId, async (client) => {
      const [res, uomRes] = await Promise.all([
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
      ]);

      const uomByProd = new Map<string, typeof uomRes.rows>();
      for (const row of uomRes.rows) {
        const list = uomByProd.get(row.product_id) ?? [];
        list.push(row);
        uomByProd.set(row.product_id, list);
      }

      const catalog = (res.rows[0]?.catalog ?? []) as Record<string, unknown>[];
      return catalog.map((item) => ({
        ...item,
        uom_conversions: uomByProd.get(String(item.id)) ?? [],
      }));
    });
    return NextResponse.json({ data });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
