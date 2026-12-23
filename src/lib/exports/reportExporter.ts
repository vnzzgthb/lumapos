export interface ExportTablePayload {
  title: string;
  subtitle: string;
  headers: string[];
  rows: (string | number)[][];
  numericColumns?: number[];
  /** Jika true, jangan tambahkan baris =SUM() otomatis (cocok untuk laporan bertingkat/subtotal seperti Laba Rugi & Neraca). */
  skipAutoTotal?: boolean;
}

/**
 * Netralisasi CSV Formula Injection (OWASP):
 * Sel bertipe string yang diawali =, +, -, @, tab, atau CR diberi prefiks apostrof
 * agar tidak dieksekusi sebagai rumus oleh Excel/LibreOffice.
 * Angka negatif bertipe `number` dan placeholder tunggal "-" tetap aman tanpa prefiks.
 */
export function sanitizeCsvCell(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return "";
  if (typeof val === "number") {
    return Number.isFinite(val) ? String(val) : "";
  }
  const str = String(val);
  if (str !== "-" && /^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

export function buildCsvString(payload: ExportTablePayload): string {
  const esc = (val: string | number | null | undefined) => {
    const str = sanitizeCsvCell(val);
    if (str.includes(",") || str.includes('"') || str.includes("\n") || str.includes("\r")) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const headers = Array.isArray(payload.headers) ? payload.headers : [];
  const rows = Array.isArray(payload.rows) ? payload.rows : [];
  const lines = [
    headers.map(esc).join(","),
    ...rows.map((r) => (Array.isArray(r) ? r.map(esc).join(",") : "")),
  ];
  return "\uFEFF" + lines.join("\n"); // UTF-8 BOM agar Excel membaca karakter Indonesia dengan benar
}

/**
 * Menghasilkan file Excel SpreadsheetML (.xls) asli lengkap dengan header rapi & rumus =SUM()
 * untuk tabel datar, tanpa menggandakan subtotal pada laporan keuangan bertingkat.
 */
export function buildExcelXmlString(payload: ExportTablePayload): string {
  const xmlEsc = (v: string | number | null | undefined) =>
    String(v ?? "")
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");

  const headers = Array.isArray(payload.headers) ? payload.headers : [];
  const rows = Array.isArray(payload.rows) ? payload.rows : [];
  const numCols = new Set(payload.numericColumns ?? []);

  const headerCells = headers
    .map((h) => `<Cell ss:StyleID="Header"><Data ss:Type="String">${xmlEsc(h)}</Data></Cell>`)
    .join("");

  const dataRows = rows
    .map((row) => {
      const cells = (Array.isArray(row) ? row : [])
        .map((val, idx) => {
          const rawStr = val === null || val === undefined ? "" : String(val).trim();
          const parsedNum =
            typeof val === "number" ? val : rawStr !== "" ? Number(rawStr) : Number.NaN;
          const isValidNumber =
            (typeof val === "number" || numCols.has(idx)) &&
            rawStr !== "" &&
            Number.isFinite(parsedNum);
          if (isValidNumber) {
            return `<Cell ss:StyleID="Num"><Data ss:Type="Number">${parsedNum}</Data></Cell>`;
          }
          return `<Cell ss:StyleID="Text"><Data ss:Type="String">${xmlEsc(val)}</Data></Cell>`;
        })
        .join("");
      return `<Row>${cells}</Row>`;
    })
    .join("\n");

  const alreadyHasSummaryRow = rows.some((row) => {
    const first = String(row?.[0] ?? "").trim().toUpperCase();
    return (
      first === "TOTAL" ||
      first.startsWith("TOTAL ") ||
      first.startsWith("(=)") ||
      first.startsWith("LABA BERSIH")
    );
  });

  const shouldAddAutoTotal =
    !payload.skipAutoTotal &&
    !alreadyHasSummaryRow &&
    rows.length > 0 &&
    numCols.size > 0 &&
    headers.length > 0;

  const totalRowXml = shouldAddAutoTotal
    ? `\n   <Row>${headers
        .map((_, idx) => {
          if (idx === 0) {
            return `<Cell ss:StyleID="Total"><Data ss:Type="String">TOTAL</Data></Cell>`;
          }
          if (numCols.has(idx)) {
            return `<Cell ss:StyleID="TotalNum" ss:Formula="=SUM(R[-${rows.length}]C:R[-1]C)"><Data ss:Type="Number">0</Data></Cell>`;
          }
          return `<Cell ss:StyleID="Total"><Data ss:Type="String"></Data></Cell>`;
        })
        .join("")}</Row>`
    : "";

  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="Title"><Font ss:Bold="1" ss:Size="14" ss:Color="#1F1D36"/></Style>
  <Style ss:ID="Sub"><Font ss:Size="10" ss:Color="#6B6885"/></Style>
  <Style ss:ID="Header"><Font ss:Bold="1" ss:Color="#7C5CBF"/><Interior ss:Color="#F4E7F8" ss:Pattern="Solid"/></Style>
  <Style ss:ID="Text"><Font ss:Color="#1F1D36"/></Style>
  <Style ss:ID="Num"><NumberFormat ss:Format="#,##0"/></Style>
  <Style ss:ID="Total"><Font ss:Bold="1" ss:Color="#1F1D36"/><Interior ss:Color="#F2DDDC" ss:Pattern="Solid"/></Style>
  <Style ss:ID="TotalNum"><Font ss:Bold="1" ss:Color="#1F1D36"/><Interior ss:Color="#F2DDDC" ss:Pattern="Solid"/><NumberFormat ss:Format="#,##0"/></Style>
 </Styles>
 <Worksheet ss:Name="Laporan_LumaPOS">
  <Table>
   <Row><Cell ss:StyleID="Title"><Data ss:Type="String">${xmlEsc(payload.title)}</Data></Cell></Row>
   <Row><Cell ss:StyleID="Sub"><Data ss:Type="String">${xmlEsc(payload.subtitle)}</Data></Cell></Row>
   <Row/>
   <Row>${headerCells}</Row>
   ${dataRows}${totalRowXml}
  </Table>
 </Worksheet>
</Workbook>`;
}

export function triggerBrowserDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
