import { NextResponse } from "next/server";
import { buildExcelXmlString, type ExportTablePayload } from "@/lib/exports/reportExporter";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as ExportTablePayload;
    if (!body?.title || !Array.isArray(body?.headers)) {
      return NextResponse.json({ error: "Payload laporan tidak valid." }, { status: 400 });
    }
    const xml = buildExcelXmlString(body);
    const safeName = body.title.toLowerCase().replace(/[^a-z0-9]+/g, "-");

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
