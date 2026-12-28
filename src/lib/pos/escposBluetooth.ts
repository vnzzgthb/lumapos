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

export type PaperWidth = 58 | 80;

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

export function buildThermalTextLines(p: ThermalReceiptPayload, paper: PaperWidth = 58): string[] {
  const LINE_WIDTH = paper === 80 ? 48 : 32;
  function padRow(left: string, right: string): string {
    const cleanRight = sanitizeEscPosText(right);
    const cleanL = sanitizeEscPosText(left).slice(0, Math.max(1, LINE_WIDTH - cleanRight.length - 1));
    const spaces = Math.max(1, LINE_WIDTH - cleanL.length - cleanRight.length);
    return `${cleanL}${" ".repeat(spaces)}${cleanRight}`;
  }
  const sep = "-".repeat(LINE_WIDTH);
  const lines: string[] = [
    sanitizeEscPosText(p.outletName.toUpperCase()).slice(0, LINE_WIDTH),
    ...(p.address ? [sanitizeEscPosText(p.address).slice(0, LINE_WIDTH)] : []),
    ...(p.phone ? [sanitizeEscPosText(`Telp: ${p.phone}`).slice(0, LINE_WIDTH)] : []),
    sep,
    ...(sanitizeEscPosText(`No   : ${p.invoice}`).match(new RegExp(`.{1,${LINE_WIDTH}}`, "g")) ?? []),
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

export function receiptBytes(p: ThermalReceiptPayload, width: PaperWidth) {
  const body = new TextEncoder().encode(buildThermalTextLines(p, width).join("\n"));
  return new Uint8Array([27, 64, ...body, 29, 86, 65, 3]);
}

// Drawer is an explicit separate operation. Neither printing nor reprinting pulses it.
export function drawerBytes() {
  return new Uint8Array([27, 112, 0, 25, 250]);
}

export async function sendBluetooth(full: Uint8Array): Promise<void> {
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

interface PrinterDevice {
  configurations: {
    configurationValue: number;
    interfaces: {
      interfaceNumber: number;
      alternates: {
        interfaceClass: number;
        alternateSetting: number;
        endpoints: { direction: string; type: string; endpointNumber: number }[];
      }[];
    }[];
  }[];
  configuration?: { configurationValue: number };
  open(): Promise<void>;
  close(): Promise<void>;
  selectConfiguration(n: number): Promise<void>;
  claimInterface(n: number): Promise<void>;
  selectAlternateInterface(n: number, setting: number): Promise<void>;
  transferOut(endpoint: number, bytes: Uint8Array): Promise<{ status: string; bytesWritten: number }>;
  releaseInterface(n: number): Promise<void>;
}

export async function sendUsb(bytes: Uint8Array) {
  const usb = (navigator as Navigator & {
    usb?: { requestDevice(options: { filters: { classCode: number }[] }): Promise<PrinterDevice> };
  }).usb;
  if (!usb) throw new Error("WebUSB tidak tersedia. Gunakan cetak browser atau Bluetooth.");
  const device = await usb.requestDevice({ filters: [{ classCode: 7 }] });
  await device.open();
  let claimed: number | undefined;
  try {
    for (const config of device.configurations) {
      for (const port of config.interfaces) {
        for (const alt of port.alternates) {
          if (alt.interfaceClass !== 7) continue;
          const out = alt.endpoints.find(e => e.direction === "out" && e.type === "bulk");
          if (!out) continue;
          if (device.configuration?.configurationValue !== config.configurationValue) {
            await device.selectConfiguration(config.configurationValue);
          }
          await device.claimInterface(port.interfaceNumber);
          claimed = port.interfaceNumber;
          if (alt.alternateSetting) await device.selectAlternateInterface(claimed, alt.alternateSetting);
          for (let i = 0; i < bytes.length; i += 1024) {
            const block = bytes.slice(i, i + 1024);
            const result = await device.transferOut(out.endpointNumber, block);
            if (result.status !== "ok" || result.bytesWritten !== block.length) {
              throw new Error("Pengiriman tidak lengkap. Periksa perangkat sebelum mencoba lagi.");
            }
          }
          return;
        }
      }
    }
    throw new Error("Kanal cetak USB tidak ditemukan. Gunakan cetak browser.");
  } finally {
    if (claimed !== undefined) await device.releaseInterface(claimed).catch(() => {});
    await device.close().catch(() => {});
  }
}
