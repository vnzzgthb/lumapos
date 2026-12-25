import Decimal from "decimal.js";
import type { ExportTablePayload } from "./reportExporter";

type Amount = string | number;
export interface ReportShift {
  id: string;
  status: "open" | "closed";
  opened_at: string;
  closed_at: string | null;
  cashier_name: string;
  outlet_name: string;
  orders: number;
  opening_cash: Amount;
  cash: Amount;
  non_cash: Amount;
  kasbon: Amount;
  refund: Amount;
  cash_in: Amount;
  petty: Amount;
  cash_drop: Amount;
  expected_cash: Amount | null;
  actual_cash: Amount | null;
  cash_variance: Amount | null;
}

type ReportJournal = {
  entry_number: string;
  entry_date: string;
  description: string;
  lines: { accountCode: string; debit: Amount; credit: Amount }[];
};

function withTotals(payload: ExportTablePayload): ExportTablePayload {
  if (!payload.rows.length) return payload;
  const totals = payload.headers.map((_, i) => {
    if (!payload.numericColumns?.includes(i)) return i === 0 ? "TOTAL" : "";
    let total: Decimal | undefined;
    for (const row of payload.rows) {
      if (typeof row[i] === "number") total = (total ?? new Decimal(0)).plus(row[i]);
    }
    return total?.toNumber() ?? "-";
  });
  return { ...payload, rows: [...payload.rows, totals], skipAutoTotal: true };
}

export function shiftReport(title: string, period: string, shifts: ReportShift[], formatTime: (value: string | null) => string) {
  const headers = ["Buka WIB", "Tutup WIB", "Kasir", "Cabang", "Status", "Jumlah nota", "Modal awal",
    "Tunai bruto", "Nontunai bruto", "Kasbon bruto", "Retur tunai", "Kas masuk", "Kas kecil keluar",
    "Setor laci", "Ekspektasi", "Kas fisik", "Selisih"];
  const amount = (value: Amount | null) => value == null ? "-" : Number(value);
  return withTotals({
    title,
    subtitle: `${period} • ${shifts.length} shift • Tanggal tutup WIB, shift aktif mengikuti tanggal buka. Nilai dalam Rp.`,
    headers,
    numericColumns: headers.map((_, i) => i).slice(5),
    rows: shifts.map((s) => [
      formatTime(s.opened_at), formatTime(s.closed_at), s.cashier_name, s.outlet_name,
      s.status === "closed" ? "Tutup" : "Aktif", s.orders, amount(s.opening_cash),
      amount(s.cash), amount(s.non_cash), amount(s.kasbon), amount(s.refund), amount(s.cash_in),
      amount(s.petty), amount(s.cash_drop), amount(s.expected_cash), amount(s.actual_cash), amount(s.cash_variance),
    ]),
  });
}

export function journalReport(title: string, period: string, journals: ReportJournal[]) {
  return withTotals({
    title,
    subtitle: `${period} • ${journals.length} jurnal`,
    headers: ["Tanggal", "No Jurnal", "Keterangan", "CoA", "Debit (Rp)", "Kredit (Rp)"],
    numericColumns: [4, 5],
    rows: journals.flatMap((j) => j.lines.map((line) => [
      j.entry_date.slice(0, 10), j.entry_number, j.description, line.accountCode, Number(line.debit), Number(line.credit),
    ])),
  });
}
