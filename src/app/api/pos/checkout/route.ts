import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { withUserDbContext } from "@/lib/db/pool";

export async function POST(request: Request) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const payload = await request.json();
    const result = await withUserDbContext(session.userId, async (client) => {
      const res = await client.query("SELECT public.process_pos_checkout($1::jsonb) AS result", [
        JSON.stringify(payload),
      ]);
      return res.rows[0]?.result;
    });
    return NextResponse.json({ data: result });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}
