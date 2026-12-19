import { NextResponse } from "next/server";
import { dbQuery } from "@/lib/db/pool";

export async function GET() {
  let dbStatus = "not_configured";
  if (process.env.DATABASE_URL) {
    try {
      await dbQuery("SELECT 1");
      dbStatus = "connected";
    } catch {
      dbStatus = "error";
    }
  }

  return NextResponse.json(
    {
      status: dbStatus === "error" ? "degraded" : "ok",
      service: "lumapos-postgres-web",
      database: dbStatus,
      timestamp: new Date().toISOString(),
    },
    { status: dbStatus === "error" ? 503 : 200 }
  );
}
