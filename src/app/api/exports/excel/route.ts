import { NextResponse } from "next/server";
import { readJson, requireRole } from "@/lib/api/routeHelpers";
import { buildExcelXmlString, type ExportTablePayload } from "@/lib/exports/reportExporter";

const EXPORT_ROLES = ["owner", "co_owner_finance", "outlet_manager"] as const;

export async function POST(request: Request) {
  const auth = await requireRole(EXPORT_ROLES);
  if ("response" in auth) return auth.response;

  try {
    const body = (await readJson(request, 16 * 1024 * 1024)) as unknown as ExportTablePayload;
    if (!body?.title || !Array.isArray(body?.headers) || !Array.isArray(body?.rows)) {
      return NextResponse.json({ error: "Payload laporan tidak valid." }, { status: 400 });
    }
    const xml = buildExcelXmlString(body);
    const safeName =
      String(body.title)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "laporan";

    return new NextResponse(xml, {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.ms-excel; charset=utf-8",
        "Content-Disposition": `attachment; filename="lumapos-${safeName}.xls"`,
      },
    });
  } catch {
    return NextResponse.json({ error: "Gagal merender laporan Excel." }, { status: 500 });
  }
}
