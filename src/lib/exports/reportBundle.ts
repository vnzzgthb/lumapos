import { strToU8, zip } from "fflate";
import { buildCsvString, buildExcelXmlString, type ExportTablePayload } from "./reportExporter";

export async function downloadReportBundle(reports: ExportTablePayload[], scope: string) {
  const files: Record<string, Uint8Array> = {};
  let size = 0;
  for (const [i, report] of reports.entries()) {
    const name = `laporan-${String(i + 1).padStart(2, "0")}`;
    const csv = strToU8(buildCsvString(report));
    const xls = strToU8(buildExcelXmlString(report));
    size += csv.length + xls.length;
    if (size > 32 * 1024 * 1024) throw new Error("Data melebihi 32 MiB. Pilih periode lebih pendek atau ekspor satu per satu.");
    files[name + ".csv"] = csv;
    files[name + ".xls"] = xls;
  }
  const bytes = await new Promise<Uint8Array>((resolve, reject) => {
    zip(files, { level: 3 }, (err, data) => err ? reject(err) : resolve(data));
  });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/zip" }));
  link.download = `lumapos-${scope}.zip`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
