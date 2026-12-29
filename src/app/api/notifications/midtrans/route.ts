import { snapConfig, syncSnap } from "@/lib/platform/snap";
import { NextResponse } from "next/server";
import { platformQuery } from "@/lib/db/pool";
import { createHash, timingSafeEqual } from "node:crypto";
import { readJson, isUuid } from "@/lib/api/routeHelpers";

export async function POST(request: Request) {
  const body = await readJson(request);
  const invalid = () => NextResponse.json({ ok: false }, { status: 403 });
  if (body && typeof body.order_id === "string" && body.order_id.startsWith("LP-")) {
    const id = body.order_id.slice(3);
    const cfg = snapConfig();
    if (!cfg || !isUuid(id) || !signed(body, cfg)) return invalid();
    try {
      await platformQuery(
        "UPDATE public.platform_snap SET notifications=notifications+1,notified_at=now() WHERE id=$1 AND merchant=$2 AND mode=$3",
        [id, cfg.merchant, cfg.mode],
      );
      await syncSnap(id);
      return NextResponse.json({ ok: true });
    } catch {
      return NextResponse.json({ ok: false }, { status: 503 });
    }
  }
  return invalid();
}

function signed(body: Record<string, unknown>, config: { signatureKey: string }) {
  if (typeof body.signature_key !== "string" || !/^[0-9a-f]{128}$/i.test(body.signature_key)) return false;
  const calculated = createHash("sha512")
    .update(`${body.order_id}${body.status_code}${body.gross_amount}${config.signatureKey}`)
    .digest();
  return timingSafeEqual(calculated, Buffer.from(body.signature_key, "hex"));
}
