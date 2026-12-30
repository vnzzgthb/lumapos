import { NextResponse } from "next/server";
import { readJson, requireRole } from "@/lib/api/routeHelpers";
import { type ExportTablePayload } from "@/lib/exports/reportExporter";

const EXPORT_ROLES = ["owner", "co_owner_finance", "outlet_manager"] as const;

/**
 * Menghasilkan dokumen HTML Printable SAK EMKM bergaya pastel bersih siap Save-as-PDF
 * (siap untuk presentasi internal maupun pengajuan pembiayaan / KUR ke bank).
 */
export async function POST(request: Request) {
  const auth = await requireRole(EXPORT_ROLES);
  if ("response" in auth) return auth.response;

  try {
    const body = (await readJson(request, 16 * 1024 * 1024)) as unknown as ExportTablePayload;
    if (!body?.title || !Array.isArray(body?.headers) || !Array.isArray(body?.rows)) {
      return NextResponse.json({ error: "Payload laporan tidak valid." }, { status: 400 });
    }
    const esc = (v: string | number | null | undefined) =>
      String(v ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");

    const headersHtml = body.headers
      .map((h, idx) => {
        const isNum = body.numericColumns?.includes(idx);
        return `<th style="text-align:${isNum ? "right" : "left"}">${esc(h)}</th>`;
      })
      .join("");
    const rowsHtml = body.rows
      .map(
        (r) =>
          `<tr>${(Array.isArray(r) ? r : [])
            .map((c, idx) => {
              const isNum = typeof c === "number" || body.numericColumns?.includes(idx);
              const val =
                typeof c === "number" && Number.isFinite(c) ? c.toLocaleString("id-ID") : esc(c);
              return `<td style="text-align:${isNum ? "right" : "left"}">${val}</td>`;
            })
            .join("")}</tr>`
      )
      .join("");

    const printedAtWib = new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" });
    const html = `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8" />
<title>${esc(body.title)} — LumaPOS SAK EMKM</title>
<style>
  body { font-family: 'Plus Jakarta Sans', system-ui, sans-serif; color: #1F1D36; padding: 32px; }
  .header { border-bottom: 2px solid #C8A8E9; padding-bottom: 14px; margin-bottom: 20px; }
  h1 { margin: 0; font-size: 20px; color: #1F1D36; }
  p { margin: 4px 0 0; font-size: 12px; color: #6B6885; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; font-variant-numeric: tabular-nums; }
  th { background: #F4E7F8; color: #7C5CBF; padding: 10px; text-align: left; border-bottom: 1px solid #C8A8E9; }
  td { padding: 9px 10px; border-bottom: 1px solid #EFEAF6; }
  .footer { margin-top: 28px; font-size: 10px; color: #9B96B3; display: flex; justify-content: space-between; }
  @media print {
    tr { break-inside: avoid; }
    ${body.headers.length > 8 ? `
    @page { size: A4 landscape; margin: 8mm; }
    body { padding: 0; }
    table { table-layout: fixed; font-size: 8px; }
    td, th { padding: 3px 2px; overflow-wrap: anywhere; }` : ""}
  }
</style>
</head>
<body>
  <div class="header">
    <h1>${esc(body.title)}</h1>
    <p>${esc(body.subtitle)} • Dicetak otomatis oleh LumaPOS (Standar SAK EMKM)</p>
  </div>
  <table>
    <thead><tr>${headersHtml}</tr></thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <div class="footer">
    <span>LumaPOS Universal UMKM ERP</span>
    <span>Tanggal Cetak: ${esc(printedAtWib)} WIB</span>
  </div>
</body>
</html>`;

    return new NextResponse(html, {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  } catch {
    return NextResponse.json({ error: "Gagal merender dokumen PDF." }, { status: 500 });
  }
}
