import { NextResponse } from "next/server";
import { dbQuery } from "@/lib/db/pool";
import { isUuid, readJson, pgErrorResponse } from "@/lib/api/routeHelpers";
import { channels } from "@/lib/commerce";

// Public capability, sent outside the URL. One key per provider, branch and table.
export async function POST(request: Request) {
  const secret = request.headers.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  const body = await readJson(request);
  const bad = () => NextResponse.json({ error: "Permintaan kanal tidak valid." }, { status: 400 });
  if (!body || !secret || !channels.some((c) => c === body.channel)) return bad();
  const ref = body.reference ?? null;
  if (
    ref !== null &&
    (typeof ref !== "string" || !/^[\w.:-]{1,90}$/.test(ref) || (body.channel === "menu" && !isUuid(ref)))
  )
    return bad();
  const items = body.items;
  if (
    items !== undefined &&
    (!ref ||
      !Array.isArray(items) ||
      items.length < 1 ||
      items.length > 40 ||
      !items.every((x) => x && isUuid(x.id) && Number.isInteger(x.qty) && x.qty >= 1 && x.qty <= 999))
  )
    return bad();
  try {
    const lines = Array.isArray(items) ? JSON.stringify(items.map(({ id, qty }) => ({ id, qty }))) : null;
    const { rows } = await dbQuery("SELECT public.channel_exchange($1,$2,$3,$4) AS data", [
      secret,
      body.channel,
      ref,
      lines,
    ]);
    return NextResponse.json(rows[0], { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return pgErrorResponse(err, "channel");
  }
}
