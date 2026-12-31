import { NextResponse } from "next/server";
import { isUuid, readJson } from "@/lib/api/routeHelpers";
import { platformQuery } from "@/lib/db/pool";

export async function POST(request: Request) {
  const body = await readJson(request, 512);
  if (!isUuid(body?.token) || process.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW === "true")
    return NextResponse.json({ error: "Tautan tidak valid." }, { status: 400 });
  // No account details or validity oracle. A later opt-in has a different token.
  await platformQuery("UPDATE public.platform_promo_preferences SET opted_out_at=now() WHERE token=$1 AND opted_out_at IS NULL", [body.token]);
  return NextResponse.json({ data: true });
}
