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
  netAmount: number;
  paidAmount: number;
  changeAmount: number;
  footer?: string | null;
}

const LINE_WIDTH = 32;

function padRow(left: string, right: string): string {
  const cleanL = left.slice(0, Math.max(1, LINE_WIDTH - right.length - 1));
  const spaces = Math.max(1, LINE_WIDTH - cleanL.length - right.length);
  return `${cleanL}${" ".repeat(spaces)}${right}`;
}

export function buildThermalTextLines(p: ThermalReceiptPayload): string[] {
  const sep = "-".repeat(LINE_WIDTH);
  const lines: string[] = [
    p.outletName.toUpperCase(),
    ...(p.address ? [p.address.slice(0, LINE_WIDTH)] : []),
    ...(p.phone ? [`Telp: ${p.phone}`] : []),
    sep,
    `No   : ${p.invoice}`,
    `Kasir: ${p.cashierName} (${p.orderType.toUpperCase()})`,
    `Waktu: ${new Date().toLocaleString("id-ID")}`,
    sep,
  ];

  for (const it of p.items) {
    const unitWithMod = new Decimal(it.unitPrice).plus(it.modifiersTotal ?? 0);
    const lineNet = unitWithMod
      .times(it.qty)
      .times(new Decimal(1).minus(new Decimal(it.itemDiscountPct).div(100)))
      .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
      .toNumber();
    lines.push(it.name.slice(0, LINE_WIDTH));
    lines.push(
      padRow(
        ` ${it.qty}x ${formatIDR(unitWithMod.toNumber())}${it.itemDiscountPct > 0 ? ` -${it.itemDiscountPct}%` : ""}`,
        formatIDR(lineNet)
      )
    );
    if (it.kitchenNotes?.trim()) {
      lines.push(` * ${it.kitchenNotes.trim().slice(0, LINE_WIDTH - 3)}`);
    }
  }

  lines.push(sep);
  lines.push(padRow("Subtotal", formatIDR(p.grossAmount)));
  if (p.discountAmount > 0) lines.push(padRow("Diskon", `-${formatIDR(p.discountAmount)}`));
  if (p.serviceChargeAmount > 0) lines.push(padRow("Service", formatIDR(p.serviceChargeAmount)));
  if (p.taxAmount > 0) lines.push(padRow("Pajak", formatIDR(p.taxAmount)));
  if (p.roundingAmount !== 0) lines.push(padRow("Pembulatan", formatIDR(p.roundingAmount)));
  lines.push(padRow("TOTAL", formatIDR(p.netAmount)));
  lines.push(padRow(`Bayar (${p.payLabel})`, formatIDR(p.paidAmount)));
  lines.push(padRow("Kembalian", formatIDR(p.changeAmount)));
  lines.push(sep);
  lines.push((p.footer || "Terima kasih telah berbelanja!").slice(0, LINE_WIDTH));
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

  // Kirim per chunk 120 byte agar kompatibel dengan MTU printer thermal BLE 58mm
  const CHUNK_SIZE = 120;
  for (let offset = 0; offset < full.length; offset += CHUNK_SIZE) {
    const slice = full.slice(offset, offset + CHUNK_SIZE);
    if (writableChar.properties.writeWithoutResponse && writableChar.writeValueWithoutResponse) {
      await writableChar.writeValueWithoutResponse(slice);
    } else {
      await writableChar.writeValue(slice);
    }
  }
}
