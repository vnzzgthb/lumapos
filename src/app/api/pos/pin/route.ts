import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { withUserDbContext } from "@/lib/db/pool";

export async function POST(request: Request) {
  const session = await getServerSession();
  if (!session?.businessId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const { pin, action } = (await request.json()) as {
      pin: string;
      action?: "verify" | "set";
    };
    if (action === "set") {
      await withUserDbContext(session.userId, async (client) => {
        await client.query("SELECT public.set_staff_shift_pin($1, $2)", [
          session.businessId,
          pin,
        ]);
      });
      return NextResponse.json({ ok: true });
    }
    const result = await withUserDbContext(session.userId, async (client) => {
      const res = await client.query("SELECT public.verify_shift_pin($1, $2) AS result", [
        session.businessId,
        pin,
      ]);
      return res.rows[0]?.result;
    });
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error).message }, { status: 400 });
  }
}
