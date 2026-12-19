import { NextResponse } from "next/server";
import { dbQuery } from "@/lib/db/pool";

export async function GET(
  _request: Request,
  context: { params: Promise<{ publicToken: string }> }
) {
  const { publicToken } = await context.params;
  try {
    const res = await dbQuery<{ receipt: unknown }>(
      "SELECT public.get_public_receipt($1) AS receipt",
      [publicToken]
    );
    const receipt = res.rows[0]?.receipt;
    if (!receipt) {
      return NextResponse.json({ error: "Struk tidak ditemukan" }, { status: 404 });
    }
    return NextResponse.json({ data: receipt });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
