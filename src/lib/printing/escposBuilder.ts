export interface ThermalReceiptData {
  outletName: string;
  outletAddress: string;
  invoiceNumber: string;
  cashierName: string;
  createdAt: string;
  items: { name: string; qty: number; lineTotal: number }[];
  subtotal: number;
  discount: number;
  tax: number;
  netTotal: number;
  paidAmount: number;
  changeAmount: number;
  reprintCount?: number;
  footer?: string;
}

function sanitizeAscii(text: string): string {
  return text
    .replace(/\u00A0/g, " ")
    .normalize("NFKD")
    .replace(/[^\x20-\x7E\n\r]/g, "");
}

/**
 * Menghasilkan byte command ESC/POS untuk printer thermal 58mm/80mm
 * termasuk perintah buka laci kasir (cash drawer kick) dalam raw bytes (anti UTF-8 corruption).
 */
export function buildEscPosReceiptBytes(data: ThermalReceiptData, kickDrawer = false): Uint8Array {
  const encoder = new TextEncoder();
  const lines: string[] = [];

  const ESC = "\x1B";
  const GS = "\x1D";
  const INIT = `${ESC}@`;
  const ALIGN_CENTER = `${ESC}a\x01`;
  const ALIGN_LEFT = `${ESC}a\x00`;
  const BOLD_ON = `${ESC}E\x01`;
  const BOLD_OFF = `${ESC}E\x00`;
  const CUT = `${GS}V\x41\x03`;

  lines.push(INIT, ALIGN_CENTER, BOLD_ON, sanitizeAscii(data.outletName) + "\n", BOLD_OFF);
  lines.push(sanitizeAscii(data.outletAddress) + "\n");
  if (data.reprintCount && data.reprintCount > 0) {
    lines.push(`*** COPY CETAK ULANG KE-${data.reprintCount} ***\n`);
  }
  lines.push("--------------------------------\n");
  lines.push(ALIGN_LEFT);
  lines.push(`No   : ${sanitizeAscii(data.invoiceNumber)}\n`);
  lines.push(`Tgl  : ${sanitizeAscii(data.createdAt)}\n`);
  lines.push(`Kasir: ${sanitizeAscii(data.cashierName)}\n`);
  lines.push("--------------------------------\n");

  for (const item of data.items) {
    lines.push(`${sanitizeAscii(item.name)}\n`);
    lines.push(`  ${item.qty}x    Rp ${sanitizeAscii(item.lineTotal.toLocaleString("id-ID"))}\n`);
  }

  lines.push("--------------------------------\n");
  lines.push(`Subtotal : Rp ${sanitizeAscii(data.subtotal.toLocaleString("id-ID"))}\n`);
  if (data.discount > 0) lines.push(`Diskon   : -Rp ${sanitizeAscii(data.discount.toLocaleString("id-ID"))}\n`);
  if (data.tax > 0) lines.push(`Pajak    : Rp ${sanitizeAscii(data.tax.toLocaleString("id-ID"))}\n`);
  lines.push(BOLD_ON, `TOTAL    : Rp ${sanitizeAscii(data.netTotal.toLocaleString("id-ID"))}\n`, BOLD_OFF);
  lines.push(`Bayar    : Rp ${sanitizeAscii(data.paidAmount.toLocaleString("id-ID"))}\n`);
  lines.push(`Kembali  : Rp ${sanitizeAscii(data.changeAmount.toLocaleString("id-ID"))}\n`);
  lines.push("--------------------------------\n");
  lines.push(ALIGN_CENTER, sanitizeAscii(data.footer ?? "Terima kasih telah berbelanja!") + "\n\n\n", CUT);

  const bodyBytes = encoder.encode(lines.join(""));
  if (!kickDrawer) return bodyBytes;

  // ESC p 0 25 250 dalam raw bytes murni (bukan UTF-8 string agar 0xFA tidak berubah menjadi 0xC3 0xBA)
  const drawerKickBytes = new Uint8Array([0x1b, 0x70, 0x00, 0x19, 0xfa]);
  const out = new Uint8Array(bodyBytes.length + drawerKickBytes.length);
  out.set(bodyBytes, 0);
  out.set(drawerKickBytes, bodyBytes.length);
  return out;
}
