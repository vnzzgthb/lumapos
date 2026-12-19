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

/**
 * Menghasilkan byte command ESC/POS untuk printer thermal 58mm/80mm
 * termasuk perintah buka laci kasir (cash drawer kick).
 */
export function buildEscPosReceiptBytes(data: ThermalReceiptData, kickDrawer = true): Uint8Array {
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
  const DRAWER_KICK = `${ESC}p\x00\x19\xFA`;

  lines.push(INIT, ALIGN_CENTER, BOLD_ON, data.outletName + "\n", BOLD_OFF);
  lines.push(data.outletAddress + "\n");
  if (data.reprintCount && data.reprintCount > 0) {
    lines.push(`*** COPY CETAK ULANG KE-${data.reprintCount} ***\n`);
  }
  lines.push("--------------------------------\n");
  lines.push(ALIGN_LEFT);
  lines.push(`No   : ${data.invoiceNumber}\n`);
  lines.push(`Tgl  : ${data.createdAt}\n`);
  lines.push(`Kasir: ${data.cashierName}\n`);
  lines.push("--------------------------------\n");

  for (const item of data.items) {
    lines.push(`${item.name}\n`);
    lines.push(`  ${item.qty}x    Rp ${item.lineTotal.toLocaleString("id-ID")}\n`);
  }

  lines.push("--------------------------------\n");
  lines.push(`Subtotal : Rp ${data.subtotal.toLocaleString("id-ID")}\n`);
  if (data.discount > 0) lines.push(`Diskon   : -Rp ${data.discount.toLocaleString("id-ID")}\n`);
  if (data.tax > 0) lines.push(`Pajak    : Rp ${data.tax.toLocaleString("id-ID")}\n`);
  lines.push(BOLD_ON, `TOTAL    : Rp ${data.netTotal.toLocaleString("id-ID")}\n`, BOLD_OFF);
  lines.push(`Bayar    : Rp ${data.paidAmount.toLocaleString("id-ID")}\n`);
  lines.push(`Kembali  : Rp ${data.changeAmount.toLocaleString("id-ID")}\n`);
  lines.push("--------------------------------\n");
  lines.push(ALIGN_CENTER, (data.footer ?? "Terima kasih telah berbelanja!") + "\n\n\n", CUT);
  if (kickDrawer) lines.push(DRAWER_KICK);

  return encoder.encode(lines.join(""));
}
