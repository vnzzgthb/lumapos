import Decimal from "decimal.js";
import { formatIDR } from "@/lib/utils";

export interface ThermalReceiptPayload {
  outletName: string;
  address?: string | null;
  phone?: string | null;
  invoice: string;
  cashierName: string;
  orderType: string;
  payLabel: string;
  items: {
    name: string;
    qty: number;
    unitPrice: number;
    modifiersTotal?: number;
    itemDiscountPct: number;
    kitchenNotes?: string;
  }[];
  grossAmount: number;
  discountAmount: number;
  serviceChargeAmount: number;
  taxAmount: number;
  roundingAmount: number;
  paymentSurchargeAmount?: number;
  netAmount: number;
  paidAmount: number;
  changeAmount: number;
  footer?: string | null;
}

const LINE_WIDTH = 32;

/**
 * Konversi teks ke ASCII murni untuk printer thermal ESC/POS (codepage CP437/PC850):
 * mengganti Non-Breaking Space (U+00A0) dari Intl.NumberFormat menjadi spasi biasa
 * agar tidak tercetak sebagai mojibake "Rp┬á25.000".
 */
function sanitizeEscPosText(text: string): string {
  return text
    .replace(/\u00A0/g, " ")
    .replace(/\u2022/g, "-")
    .replace(/[\u2013\u2014]/g, "-")
    .normalize("NFKD")
    .replace(/[^\x20-\x7E]/g, "");
}

function formatAsciiIDR(amount: number): string {
  return sanitizeEscPosText(formatIDR(amount));
}

function padRow(left: string, right: string): string {
  const cleanRight = sanitizeEscPosText(right);
  const cleanL = sanitizeEscPosText(left).slice(0, Math.max(1, LINE_WIDTH - cleanRight.length - 1));
  const spaces = Math.max(1, LINE_WIDTH - cleanL.length - cleanRight.length);
  return `${cleanL}${" ".repeat(spaces)}${cleanRight}`;
}

export function buildThermalTextLines(p: ThermalReceiptPayload): string[] {
  const sep = "-".repeat(LINE_WIDTH);
  const lines: string[] = [
    sanitizeEscPosText(p.outletName.toUpperCase()).slice(0, LINE_WIDTH),
    ...(p.address ? [sanitizeEscPosText(p.address).slice(0, LINE_WIDTH)] : []),
    ...(p.phone ? [sanitizeEscPosText(`Telp: ${p.phone}`).slice(0, LINE_WIDTH)] : []),
    sep,
    sanitizeEscPosText(`No   : ${p.invoice}`).slice(0, LINE_WIDTH),
    sanitizeEscPosText(`Kasir: ${p.cashierName} (${p.orderType.toUpperCase()})`).slice(0, LINE_WIDTH),
    sanitizeEscPosText(`Waktu: ${new Date().toLocaleString("id-ID")}`).slice(0, LINE_WIDTH),
    sep,
  ];

  for (const it of p.items) {
    const unitWithMod = new Decimal(it.unitPrice).plus(it.modifiersTotal ?? 0);
    const lineNet = unitWithMod
      .times(it.qty)
      .times(new Decimal(1).minus(new Decimal(it.itemDiscountPct).div(100)))
      .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
      .toNumber();
    lines.push(sanitizeEscPosText(it.name).slice(0, LINE_WIDTH));
    lines.push(
      padRow(
        ` ${it.qty}x ${formatAsciiIDR(unitWithMod.toNumber())}${it.itemDiscountPct > 0 ? ` -${it.itemDiscountPct}%` : ""}`,
        formatAsciiIDR(lineNet)
      )
    );
    if (it.kitchenNotes?.trim()) {
      lines.push(` * ${sanitizeEscPosText(it.kitchenNotes.trim()).slice(0, LINE_WIDTH - 3)}`);
    }
  }

  lines.push(sep);
  lines.push(padRow("Subtotal", formatAsciiIDR(p.grossAmount)));
  if (p.discountAmount > 0) lines.push(padRow("Diskon", `-${formatAsciiIDR(p.discountAmount)}`));
  if (p.serviceChargeAmount > 0) lines.push(padRow("Service", formatAsciiIDR(p.serviceChargeAmount)));
  if (p.taxAmount > 0) lines.push(padRow("Pajak", formatAsciiIDR(p.taxAmount)));
  if (p.roundingAmount !== 0) lines.push(padRow("Pembulatan", formatAsciiIDR(p.roundingAmount)));
  if ((p.paymentSurchargeAmount ?? 0) > 0) {
    lines.push(padRow("Admin QRIS/EDC", formatAsciiIDR(p.paymentSurchargeAmount ?? 0)));
  }
  lines.push(padRow("TOTAL", formatAsciiIDR(p.netAmount)));
  lines.push(padRow(`Bayar (${p.payLabel})`, formatAsciiIDR(p.paidAmount)));
  lines.push(padRow("Kembalian", formatAsciiIDR(p.changeAmount)));
  lines.push(sep);
  lines.push(sanitizeEscPosText(p.footer || "Terima kasih telah berbelanja!").slice(0, LINE_WIDTH));
  lines.push("", "", "");
  return lines;
}

export function buildWhatsappReceiptMessage(
  p: ThermalReceiptPayload,
  receiptUrl?: string
): string {
  const rows = p.items.map((it) => {
    const unitWithMod = new Decimal(it.unitPrice).plus(it.modifiersTotal ?? 0);
    const lineNet = unitWithMod
      .times(it.qty)
      .times(new Decimal(1).minus(new Decimal(it.itemDiscountPct).div(100)))
      .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
      .toNumber();
    const note = it.kitchenNotes?.trim() ? ` (${it.kitchenNotes.trim()})` : "";
    return `- ${it.name} x${it.qty}${note}: ${formatIDR(lineNet)}`;
  });

  return [
    `*Struk Digital — ${p.outletName}*`,
    `No: ${p.invoice}`,
    `Waktu: ${new Date().toLocaleString("id-ID")}`,
    "",
    ...rows,
    "",
    `Subtotal: ${formatIDR(p.grossAmount)}`,
    ...(p.discountAmount > 0 ? [`Diskon: -${formatIDR(p.discountAmount)}`] : []),
    ...(p.serviceChargeAmount > 0 ? [`Service: ${formatIDR(p.serviceChargeAmount)}`] : []),
    ...(p.taxAmount > 0 ? [`Pajak: ${formatIDR(p.taxAmount)}`] : []),
    ...(p.roundingAmount !== 0 ? [`Pembulatan: ${formatIDR(p.roundingAmount)}`] : []),
    ...((p.paymentSurchargeAmount ?? 0) > 0
      ? [`Biaya Admin QRIS / EDC: ${formatIDR(p.paymentSurchargeAmount ?? 0)}`]
      : []),
    `*TOTAL: ${formatIDR(p.netAmount)}*`,
    `Bayar (${p.payLabel}): ${formatIDR(p.paidAmount)}`,
    `Kembalian: ${formatIDR(p.changeAmount)}`,
    ...(receiptUrl ? ["", `Link Struk: ${receiptUrl}`] : []),
    "",
    p.footer || "Terima kasih telah berbelanja!",
  ].join("\n");
}

export async function printViaWebBluetoothEscPos(p: ThermalReceiptPayload): Promise<void> {
  const nav = navigator as Navigator & {
    bluetooth?: {
      requestDevice: (opts: Record<string, unknown>) => Promise<{
        gatt?: {
          connected?: boolean;
          disconnect?: () => void;
          connect: () => Promise<{
            getPrimaryServices: () => Promise<
              {
                getCharacteristics: () => Promise<
                  {
                    properties: { write?: boolean; writeWithoutResponse?: boolean };
                    writeValue: (data: BufferSource) => Promise<void>;
                    writeValueWithoutResponse?: (data: BufferSource) => Promise<void>;
                  }[]
                >;
              }[]
            >;
          }>;
        };
      }>;
    };
  };

  if (!nav.bluetooth) {
    throw new Error(
      "Browser ini belum mendukung Web Bluetooth (gunakan Chrome/Edge di Android/Desktop lewat HTTPS atau localhost)."
    );
  }

  const device = await nav.bluetooth.requestDevice({
    acceptAllDevices: true,
    optionalServices: [
      "000018f0-0000-1000-8000-00805f9b34fb",
      "e7810a71-73ae-499d-8c15-faa9aef0c3f2",
      "49535343-fe7d-4ae5-8fa9-9fafd205e455",
    ],
  });

  const server = await device.gatt?.connect();
  if (!server) throw new Error("Gagal terhubung ke printer Bluetooth.");

  try {
    const services = await server.getPrimaryServices();
    let writableChar: {
      properties: { write?: boolean; writeWithoutResponse?: boolean };
      writeValue: (data: BufferSource) => Promise<void>;
      writeValueWithoutResponse?: (data: BufferSource) => Promise<void>;
    } | null = null;

    for (const svc of services) {
      const chars = await svc.getCharacteristics();
      for (const ch of chars) {
        if (ch.properties.write || ch.properties.writeWithoutResponse) {
          writableChar = ch;
          break;
        }
      }
      if (writableChar) break;
    }

    if (!writableChar) {
      throw new Error("Karakteristik cetak ESC/POS tidak ditemukan pada perangkat Bluetooth ini.");
    }

    const encoder = new TextEncoder();
    const initCmd = new Uint8Array([0x1b, 0x40]); // ESC @ (Initialize)
    const bodyBytes = encoder.encode(buildThermalTextLines(p).join("\n"));
    const cutCmd = new Uint8Array([0x1d, 0x56, 0x41, 0x03]); // GS V A 3 (Partial cut)

    const full = new Uint8Array(initCmd.length + bodyBytes.length + cutCmd.length);
    full.set(initCmd, 0);
    full.set(bodyBytes, initCmd.length);
    full.set(cutCmd, initCmd.length + bodyBytes.length);

    // Kirim per chunk 20 byte + jeda singkat agar aman terhadap batas ATT MTU BLE 4.0/4.2
    const CHUNK_SIZE = 20;
    for (let offset = 0; offset < full.length; offset += CHUNK_SIZE) {
      const slice = full.slice(offset, offset + CHUNK_SIZE);
      if (writableChar.properties.writeWithoutResponse && writableChar.writeValueWithoutResponse) {
        await writableChar.writeValueWithoutResponse(slice);
      } else {
        await writableChar.writeValue(slice);
      }
      if (offset + CHUNK_SIZE < full.length) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    }
  } finally {
    try {
      if (device.gatt?.connected && device.gatt.disconnect) {
        device.gatt.disconnect();
      }
    } catch {
      // Abaikan error saat memutus koneksi GATT
    }
  }
}
