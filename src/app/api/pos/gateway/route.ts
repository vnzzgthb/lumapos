import { NextResponse } from "next/server";
import { gateway, reconcile, startPayment } from "@/lib/pos/gateway";
import { requireRole, isUuid, pgErrorResponse, readJson } from "@/lib/api/routeHelpers";

export async function POST(request: Request) {
  const auth = await requireRole(["owner", "cashier", "outlet_manager"]);
  if ("response" in auth) return auth.response;
  const { session: s } = auth;
  const body = await readJson(request);
  if (!body || !isUuid(body.outletId) || (body.id != null && !isUuid(body.id))) {
    return NextResponse.json({ error: "Cabang atau referensi tidak valid." }, { status: 400 });
  }
  const scope = { userId: s.userId, businessId: s.businessId, outletId: body.outletId };
  if (s.role !== "owner" && s.outletId !== scope.outletId)
    return NextResponse.json({ error: "Cabang berbeda." }, { status: 403 });
  const config = gateway(scope);
  if (!config) return NextResponse.json({ data: { enabled: false } });
  try {
    const payment =
      body.action === "charge" && body.payload && typeof body.payload === "object"
        ? await startPayment(s, scope, body.payload as Record<string, unknown>)
        : await reconcile(scope, body.id as string | undefined);
    return NextResponse.json({
      data: { enabled: true, sandbox: process.env.MIDTRANS_MODE === "sandbox", payment },
    });
  } catch (err) {
    return pgErrorResponse(err, "Gateway QRIS");
  }
}
