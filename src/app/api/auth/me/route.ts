import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";

export async function GET() {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  return NextResponse.json({
    data: {
      userId: session.userId,
      email: session.email,
      fullName: session.fullName,
      role: session.role,
      businessId: session.businessId ?? null,
      outletId: session.outletId ?? null,
    },
  });
}
