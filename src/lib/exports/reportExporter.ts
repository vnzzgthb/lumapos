export interface ExportTablePayload {
  title: string;
  subtitle: string;
  headers: string[];
  rows: (string | number)[][];
  numericColumns?: number[];
}

export function buildCsvString(payload: ExportTablePayload): string {
  const esc = (val: string | number) => {
    const str = String(val ?? "");
    if (str.includes(",") || str.includes('"') || str.includes("\n")) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const lines = [
    payload.headers.map(esc).join(","),
    ...payload.rows.map((r) => r.map(esc).join(",")),
  ];
  return "\uFEFF" + lines.join("\n"); // UTF-8 BOM agar Excel membaca karakter Indonesia dengan benar
}

/**
 * Menghasilkan file Excel SpreadsheetML (.xls) asli lengkap dengan header rapi & rumus =SUM()
 * sehingga langsung terbuka di Microsoft Excel / LibreOffice / Google Sheets tanpa library berat.
 */
export function buildExcelXmlString(payload: ExportTablePayload): string {
  const xmlEsc = (v: string | number) =>
    String(v ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const numCols = new Set(payload.numericColumns ?? []);

  const headerCells = payload.headers
    .map((h) => `<Cell ss:StyleID="Header"><Data ss:Type="String">${xmlEsc(h)}</Data></Cell>`)
    .join("");

  const dataRows = payload.rows
    .map((row) => {
      const cells = row
        .map((val, idx) => {
          const isNum = typeof val === "number" || numCols.has(idx);
          const type = isNum && !Number.isNaN(Number(val)) ? "Number" : "String";
          return `<Cell ss:StyleID="${type === "Number" ? "Num" : "Text"}"><Data ss:Type="${type}">${xmlEsc(val)}</Data></Cell>`;
        })
        .join("");
      return `<Row>${cells}</Row>`;
    })
    .join("\n");

  // Tambahkan baris total otomatis dengan rumus =SUM() untuk kolom numerik
  const totalCells = payload.headers
    .map((_, idx) => {
      if (idx === 0) {
        return `<Cell ss:StyleID="Total"><Data ss:Type="String">TOTAL</Data></Cell>`;
      }
      if (numCols.has(idx) && payload.rows.length > 0) {
        return `<Cell ss:StyleID="TotalNum" ss:Formula="=SUM(R[-${payload.rows.length}]C:R[-1]C)"><Data ss:Type="Number">0</Data></Cell>`;
      }
      return `<Cell ss:StyleID="Total"><Data ss:Type="String"></Data></Cell>`;
    })
    .join("");

  return `<?xml version="1.0"?>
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
   ${dataRows}
   <Row>${totalCells}</Row>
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
