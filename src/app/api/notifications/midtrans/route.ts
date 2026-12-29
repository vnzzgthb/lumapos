import {snapConfig,syncSnap} from "@/lib/platform/snap";
import { NextResponse } from "next/server";
import { dbQuery,platformQuery } from "@/lib/db/pool";
import { checkTenantAccessByBusinessId } from "@/lib/auth/platformAdmin";
import { gateway, reconcile, signed } from "@/lib/pos/gateway";
import { readJson, isUuid } from "@/lib/api/routeHelpers";

export async function POST(request: Request) {
  const body = await readJson(request);
  const invalid = () => NextResponse.json({ ok: false }, { status: 403 });
  if(body && typeof body.order_id==="string" && body.order_id.startsWith("LP-")){
    const id=body.order_id.slice(3);
    const cfg=snapConfig();
    if(!cfg||!isUuid(id)||!signed(body,cfg))return invalid();
    try{
      await platformQuery("UPDATE public.platform_snap SET notifications=notifications+1,notified_at=now() WHERE id=$1 AND merchant=$2 AND mode=$3",[id,cfg.merchant,cfg.mode]);
      await syncSnap(id);return NextResponse.json({ok:true}); }
    catch{return NextResponse.json({ok:false},{status:503});}
  }
  if (!body || !isUuid(body.order_id)) return invalid();
  const config = gateway({
    businessId: process.env.MIDTRANS_BUSINESS_ID ?? "",
    outletId: process.env.MIDTRANS_OUTLET_ID ?? "",
    userId: "",
  });
  if (!config || !signed(body, config)) return invalid();
  try {
    const {
      rows: [saved],
    } = await dbQuery("SELECT * FROM public.payment_scope($1)", [body.order_id]);
    if (
      !saved ||
      saved.business_id !== process.env.MIDTRANS_BUSINESS_ID ||
      saved.outlet_id !== process.env.MIDTRANS_OUTLET_ID ||
      !(await checkTenantAccessByBusinessId(saved.business_id)).ok
    )
      return invalid();
    const result = await reconcile(
      { businessId: saved.business_id, outletId: saved.outlet_id, userId: saved.cashier_id },
      body.order_id,
    );
    if (result && !("delayed" in result)) return NextResponse.json({ ok: true });
  } catch {
    /* Let the provider retry independently of the cashier's browser. */
  }
  return NextResponse.json({ ok: false }, { status: 503 });
}
